/**
 * A Durable Object's `ctx.storage` (the parts this starter uses) over Node's built-in SQLite, so WorkspaceStore runs
 * unchanged in one file on disk.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  // WAL: readers don't wait for a writer, and a crash can't leave a half-written page.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  return db;
}

const value = (v: unknown): SQLInputValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" || typeof v === "string" || typeof v === "bigint" || v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  throw new TypeError(`SQLite can't store a ${typeof v}.`);
};

/** Returns rows. Anything else with nothing bound goes through exec(), which also runs a schema of several statements. */
const readsRows = (query: string) => /^\s*(SELECT|WITH|PRAGMA|VALUES)\b/i.test(query) || /\bRETURNING\b/i.test(query);

class Cursor<T> {
  constructor(private readonly rows: T[]) {}
  toArray(): T[] {
    return this.rows;
  }
  one(): T {
    if (this.rows.length !== 1) throw new Error(`Expected exactly one row, got ${this.rows.length}.`);
    return this.rows[0] as T;
  }
  [Symbol.iterator]() {
    return this.rows[Symbol.iterator]();
  }
}

export function durableStorage(db: DatabaseSync): DurableObjectState {
  let depth = 0;
  const sql = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      if (!bindings.length && !readsRows(query)) {
        db.exec(query);
        return new Cursor<T>([]);
      }
      return new Cursor<T>(db.prepare(query).all(...bindings.map(value)) as T[]);
    },
  };
  const transactionSync = <T>(fn: () => T): T => {
    // Nested calls join the outer transaction, as they do in a Durable Object.
    if (depth > 0) return fn();
    db.exec("BEGIN IMMEDIATE");
    depth += 1;
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    } finally {
      depth -= 1;
    }
  };
  return { storage: { sql, transactionSync } } as unknown as DurableObjectState;
}

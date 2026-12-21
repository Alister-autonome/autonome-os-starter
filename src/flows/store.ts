/**
 * Where workflows, their runs and the engine's bookkeeping are kept: one small table of JSON documents, so the SQLite
 * store and the in-memory test store share all of the logic here and only differ in how a row is kept.
 */
export interface DocTable {
  read(kind: string, id: string): string[];
  /** Replaces every part of one document. */
  write(kind: string, id: string, parts: string[]): void;
  remove(kind: string, id: string): void;
  /** Ids of one kind, newest first. */
  ids(kind: string): string[];
}

export type DocKind = "flow" | "run" | "run-data" | "dedupe" | "spill" | "flow-versions" | "schedule" | "webhook";

export type DocOp =
  | { op: "get"; kind: DocKind; id: string }
  | { op: "put"; kind: DocKind; id: string; doc: unknown }
  | { op: "list"; kind: DocKind }
  /** Lists document ids (optionally filtered by prefix), newest first, without loading document bodies. */
  | { op: "ids"; kind: DocKind; prefix?: string }
  /** Merges `patch` in, but only while `status` is still one of `when`. Answers null when it no longer is. */
  | { op: "update"; kind: DocKind; id: string; when: string[]; patch: Record<string, unknown> }
  /** Keeps `doc` only when nothing has this id yet. Answers {seen}. */
  | { op: "claim"; kind: DocKind; id: string; doc: unknown }
  /** Removes a document, or every one whose id starts with `prefix`, optionally only those whose `run` matches. */
  | { op: "remove"; kind: DocKind; id?: string; prefix?: string; run?: string };

// A SQLite row in a Durable Object holds 2 MB. A character is at most 3 bytes of UTF-8 here (a pair is 4 for 2).
const PART_CHARS = 600_000;

function split(text: string): string[] {
  const parts: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + PART_CHARS);
    // Never between the two halves of an emoji: each half alone isn't text SQLite can keep.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] as string)) end -= 1;
    parts.push(text.slice(at, end));
    at = end;
  }
  return parts;
}

export function runDocOp(table: DocTable, op: DocOp): unknown {
  const get = (id: string): unknown => {
    const parts = table.read(op.kind, id);
    return parts.length ? JSON.parse(parts.join("")) : null;
  };
  const put = (id: string, doc: unknown) => table.write(op.kind, id, split(JSON.stringify(doc ?? null)));
  switch (op.op) {
    case "get":
      return get(op.id);
    case "put":
      put(op.id, op.doc);
      return op.doc;
    case "list":
      return table.ids(op.kind).map(get);
    case "ids": {
      const ids = table.ids(op.kind);
      return op.prefix ? ids.filter((id) => id.startsWith(op.prefix as string)) : ids;
    }
    case "update": {
      const current = get(op.id) as Record<string, unknown> | null;
      if (!current || !op.when.includes(String(current.status))) return null;
      const next = { ...current, ...op.patch };
      put(op.id, next);
      return next;
    }
    case "claim": {
      const seen = table.read(op.kind, op.id).length > 0;
      if (!seen) put(op.id, op.doc);
      return { seen };
    }
    case "remove": {
      const ids = op.id !== undefined ? [op.id] : op.prefix ? table.ids(op.kind).filter((id) => id.startsWith(op.prefix as string)) : [];
      let removed = 0;
      for (const id of ids) {
        if (op.run !== undefined && (get(id) as { run?: string } | null)?.run !== op.run) continue;
        table.remove(op.kind, id);
        removed += 1;
      }
      return { removed };
    }
  }
}

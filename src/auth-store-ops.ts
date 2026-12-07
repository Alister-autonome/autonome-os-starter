export interface AuthWhereClause {
  field: string;
  operator?:
    | "eq"
    | "ne"
    | "in"
    | "not_in"
    | "contains"
    | "starts_with"
    | "ends_with"
    | "gt"
    | "gte"
    | "lt"
    | "lte";
  value: unknown;
  connector?: "AND" | "OR";
}

export interface AuthOpPayload {
  op: "create" | "findOne" | "findMany" | "update" | "updateMany" | "delete" | "deleteMany" | "count";
  model: string;
  data?: Record<string, unknown>;
  update?: Record<string, unknown>;
  where?: AuthWhereClause[];
  limit?: number;
  offset?: number;
  sortBy?: { field: string; direction: "asc" | "desc" };
}

function comparableValue(v: unknown): number | string | boolean | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
    const ms = Date.parse(v);
    if (!Number.isNaN(ms)) return ms;
  }
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  return JSON.stringify(v);
}

function matchClause(row: Record<string, unknown>, clause: AuthWhereClause): boolean {
  const op = clause.operator ?? "eq";
  const actual = row[clause.field];
  const expected = clause.value;

  if (op === "eq") {
    if (actual === expected) return true;
    return comparableValue(actual) === comparableValue(expected);
  }
  if (op === "ne") return comparableValue(actual) !== comparableValue(expected);
  if (op === "in" && Array.isArray(expected)) {
    return expected.some((x) => comparableValue(actual) === comparableValue(x));
  }
  if (op === "not_in" && Array.isArray(expected)) {
    return !expected.some((x) => comparableValue(actual) === comparableValue(x));
  }
  if (op === "contains") return String(actual ?? "").includes(String(expected ?? ""));
  if (op === "starts_with") return String(actual ?? "").startsWith(String(expected ?? ""));
  if (op === "ends_with") return String(actual ?? "").endsWith(String(expected ?? ""));

  const a = comparableValue(actual);
  const b = comparableValue(expected);
  if (a === null || b === null) return false;
  if (op === "gt") return a > b;
  if (op === "gte") return a >= b;
  if (op === "lt") return a < b;
  if (op === "lte") return a <= b;
  return false;
}

export function matchesWhere(
  row: Record<string, unknown>,
  where?: AuthWhereClause[],
): boolean {
  if (!where || where.length === 0) return true;
  let result = matchClause(row, where[0]!);
  for (let i = 1; i < where.length; i++) {
    const clause = where[i]!;
    const hit = matchClause(row, clause);
    if (clause.connector === "OR") result = result || hit;
    else result = result && hit;
  }
  return result;
}

export function sortAuthRows(
  rows: Record<string, unknown>[],
  sortBy?: { field: string; direction: "asc" | "desc" },
): Record<string, unknown>[] {
  if (!sortBy?.field) return rows;
  const dir = sortBy.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = comparableValue(a[sortBy.field]);
    const vb = comparableValue(b[sortBy.field]);
    if (va === vb) return 0;
    if (va === null) return -dir;
    if (vb === null) return dir;
    return va < vb ? -dir : dir;
  });
}

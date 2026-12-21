/**
 * Conditions: a step's `condition`, a filter's, a route rule's `when`, a
 * digest's `where`. workflow_interpreter.py: compare_value, coerce_number,
 * evaluate_condition, item_value, has_path, tidy_number.
 */
import { AttributeError, PyTypeError, ValueError, hasKey, isDict, parsePyFloat, pyCompare, pyEq, pyGet, pyLstrip, pyRepr, pyStrip, pyTypeName, isPy } from "./py";
import { TEST_PLACEHOLDER, readsSimulatedOutput, resolvePath, walkReference, type RefScope } from "./templates";

/** A number written down as text is still a number. */
export function coerceNumber(value: unknown): number | null {
  if (typeof value === "boolean") return null;
  if (typeof value === "number") return value;
  if (typeof value === "string") return parsePyFloat(pyStrip(value).replace(/,/g, ""));
  return null;
}

/** "74", not "74.0": whole results come back whole. (In JS every number already prints that way; kept for the reading.) */
export function tidyNumber(value: number): number {
  return value;
}

/** `value in actual`, where Python would raise TypeError the answer is False. */
function contains(actual: unknown, value: unknown): boolean {
  if (typeof actual === "string") {
    if (typeof value !== "string") return false; // TypeError: 'in <string>' requires string as left operand
    return actual.includes(value);
  }
  if (Array.isArray(actual)) return actual.some((item) => pyEq(item, value));
  if (isDict(actual)) {
    if (Array.isArray(value) || isDict(value)) return false; // unhashable
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(actual, value);
  }
  return false; // argument of type 'int' is not iterable
}

/**
 * The comparison half of a condition. `actual` is assumed already resolved;
 * callers handle "the field doesn't exist", since that means something
 * different at each call site.
 *
 * "worst_days is more than 30" arrives as the integer 193 against the STRING
 * "30" -- because that is what a text box produces, and what a model writes
 * into JSON. Refusing to compare the two once sent "No overdue invoices"
 * over 283 real overdue invoices totalling $1.4 million. If both sides read
 * as numbers, they are compared as numbers.
 */
export function compareValue(actual: unknown, operator: unknown, value: unknown): boolean {
  if (operator === "exists") return true;
  const a = coerceNumber(actual);
  const v = coerceNumber(value);
  const bothNumeric = a !== null && v !== null;
  if (operator === "eq") return bothNumeric ? a === v : pyEq(actual, value);
  if (operator === "ne") return bothNumeric ? a !== v : !pyEq(actual, value);
  if (operator === "contains") return contains(actual, value);
  if (operator === "starts_with") {
    // The verdict a model leads with: "contains ALERT" also matches "CLEAR --
    // no ALERT needed". Leading whitespace on the actual value is ignored,
    // case is not; text against text only.
    return typeof actual === "string" && typeof value === "string" && pyLstrip(actual).startsWith(value);
  }
  if (operator === "gt" || operator === "lt") {
    if (bothNumeric) return operator === "gt" ? a > v : a < v;
    try {
      // Not numbers -- dates as ISO strings compare correctly this way, and
      // anything genuinely incomparable still says so (False).
      const order = pyCompare(actual, value);
      return operator === "gt" ? order > 0 : order < 0;
    } catch (err) {
      if (isPy(err, "TypeError")) return false;
      throw err;
    }
  }
  throw new ValueError(`Unknown condition operator: ${typeof operator === "string" ? operator : pyRepr(operator)}`);
}

/**
 * A step with no condition always runs. A missing field (an earlier step was
 * skipped, the payload doesn't have that key) makes every operator except
 * "ne" false rather than raising -- "not equal to X" is trivially true when
 * the field is absent.
 */
export function evaluateCondition(condition: unknown, context: unknown, scope: Pick<RefScope, "dryRun" | "fills"> = { dryRun: false, fills: [] }): boolean {
  if (condition === null || condition === undefined || condition === false || condition === "" || condition === 0) return true;
  if (isDict(condition) && Object.keys(condition).length === 0) return true;
  if (Array.isArray(condition) && condition.length === 0) return true;
  if (!isDict(condition)) {
    if (typeof condition === "string" && condition.includes("and")) {
      throw new PyTypeError("string indices must be integers, not 'str'");
    }
    throw new AttributeError(`'${pyTypeName(condition)}' object has no attribute 'get'`);
  }
  if (hasKey(condition, "and") && Array.isArray(condition.and)) {
    return condition.and.every((sub) => evaluateCondition(sub, context, scope));
  }
  const operator = pyGet(condition, "operator");
  if (!operator || operator === "always") return true;
  if (!hasKey(condition, "field")) return operator === "ne";
  let actual: unknown;
  try {
    actual = resolvePath(context, condition.field);
  } catch (err) {
    if (!isPy(err, "KeyError", "IndexError", "ValueError")) throw err;
    const field = condition.field;
    const [found, , failedAt] = typeof field === "string" ? walkReference(context, field) : [false, null, 0];
    if (found || typeof field !== "string" || !readsSimulatedOutput(context, field, failedAt, scope.dryRun)) return operator === "ne";
    // Past what a test's held-back write holds: the placeholder, compared as
    // the text it is -- so "the draft's id exists" holds in a test as it would
    // for real, and the steps after it show what they'd do.
    actual = TEST_PLACEHOLDER;
    scope.fills.push(field);
  }
  return compareValue(actual, operator, pyGet(condition, "value"));
}

/** A dotted path into ONE list item, not into the workflow context. Missing is null. */
export function itemValue(item: unknown, path: unknown): unknown {
  if (path === null || path === undefined || path === "" || path === false || path === 0) return item;
  try {
    return resolvePath(item, path);
  } catch (err) {
    if (isPy(err, "KeyError", "IndexError", "TypeError", "ValueError")) return null;
    throw err;
  }
}

/**
 * Whether a record HAS this field, regardless of what it holds. item_value
 * returns null both for "no such field" and for "that field is null", and
 * those mean opposite things: a digest column null on every row is a quiet
 * day; one no row has at all is a typo.
 */
export function hasPath(item: unknown, path: string): boolean {
  try {
    resolvePath(item, path);
    return true;
  } catch (err) {
    if (isPy(err, "KeyError", "IndexError", "TypeError", "ValueError")) return false;
    throw err;
  }
}

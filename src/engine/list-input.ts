/**
 * A list step's or a loop's list that isn't a list, in words: which step by
 * its canvas name, which setting and the reference it holds, what it got
 * instead ("got nothing", "got text", "got an object with a "result" field
 * inside") and what to do next -- never a resolved value. Before this the
 * sentence was "for_each: config.input must resolve to a list", which a
 * person couldn't act on and an AI fix couldn't either (it added conditions
 * that couldn't help). New in the TypeScript engine (2026.10.05.6); the
 * frozen Python's goldens never recorded the old words, and the app turns
 * the old words from an earlier run into a sentence too
 * (src/lib/reference-errors.ts listErrorWords).
 */
import { isDict, pyStr, pyStrip } from "./py";
import { TEMPLATE_RE_SOURCE, redactUrls } from "./templates";

const WHOLE_REFERENCE = new RegExp(`^${TEMPLATE_RE_SOURCE}$`, "u");

/**
 * A key a sentence may name: shaped like a field name ("result", "files").
 * Keys can be DATA (group_by's groups are keyed by an email or an address),
 * and a sentence about a step's settings never carries data, so any other
 * key is only counted.
 */
const NAMEABLE_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
export function isNameableKey(key: string): boolean {
  return NAMEABLE_KEY.test(key);
}

/** "got nothing", "got text", "got an object with a "result" field inside", ... */
export function whatItGot(value: unknown): string {
  if (value === null || value === undefined) return "got nothing";
  if (typeof value === "string") return pyStrip(value) ? "got text" : "got empty text";
  if (typeof value === "number") return "got a number";
  if (typeof value === "boolean") return "got a yes-or-no value";
  if (isDict(value)) {
    const keys = Object.keys(value);
    if (!keys.length) return "got an empty object";
    // A key that looks like data (an address, an email) is never named: just how many there are.
    if (!keys.every(isNameableKey)) return `got an object with ${keys.length} field${keys.length === 1 ? "" : "s"}`;
    const quoted = keys.slice(0, 3).map((k) => `"${k}"`);
    if (keys.length === 1) return `got an object with a ${quoted[0]} field inside`;
    if (keys.length <= 3) return `got an object with the fields ${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
    return `got an object with ${keys.length} fields (${quoted.join(", ")}, ...)`;
  }
  return "got something that isn't a list";
}

/** The dotted path a setting holds when it is exactly one `{{ }}` reference, else null. */
function wholeReference(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = WHOLE_REFERENCE.exec(pyStrip(raw));
  return m ? m[1] : null;
}

/**
 * The sentence. `stepName` is the step's canvas name (else its id), `field`
 * the setting ("input", "from"), `raw` the setting as written, `value` what
 * it filled in as. `groupsToo`: count, which also takes group_by's groups.
 */
export function listInputSentence(stepName: string, field: string, raw: unknown, value: unknown, groupsToo = false): string {
  const path = wholeReference(raw);
  const where = path ? `its "${field}" ({{ ${path} }})` : `its "${field}"`;
  const wants = groupsToo ? "a list (or group_by's groups)" : "a list";
  const head = `Step "${stepName}" needs ${wants} in ${where}, but ${whatItGot(value)}.`;
  let next: string;
  // Only a field-name-shaped key goes into the hint: a group keyed by an email is data.
  const listKeys = isDict(value) ? Object.keys(value).filter((k) => isNameableKey(k) && Array.isArray((value as Record<string, unknown>)[k])) : [];
  if (listKeys.length && path) next = `The list is inside it: point "${field}" at {{ ${path}.${listKeys[0]} }}.`;
  else if (listKeys.length) next = `The list is inside it, under "${listKeys[0]}": point "${field}" there.`;
  else if (value === null || value === undefined) next = `The step it reads may have found nothing, or the reference may name the wrong field: check what that step returned in the test view.`;
  else next = `Point "${field}" at a step's list of records, usually {{ steps.<id>.output.items }}.`;
  return redactUrls(`${head} ${next}`);
}

/** Whether a value can be gone through: a list (count also takes a dict of lists). */
export function isListFor(value: unknown, groupsToo: boolean): boolean {
  return Array.isArray(value) || (groupsToo && isDict(value));
}

/** The settings a list step goes through, by type: every one has "input"; lookup has "from" too. */
export function listFieldsOf(stepType: string): string[] {
  return stepType === "lookup" ? ["input", "from"] : ["input"];
}

export function stepNameFor(label: string | null, stepId: unknown): string {
  return label ?? pyStr(stepId);
}

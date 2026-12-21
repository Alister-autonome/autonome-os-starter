/**
 * A map step's "keep" (TypeScript engine only, with "flatten": true): the
 * fields of each PARENT item copied onto every row flattened out of it --
 * `{ "input": "{{ steps.<loop>.output.items }}", "field": "rows",
 * "flatten": true, "keep": { "file_name": "file_name" } }` gives every
 * card's rows the name of the file they came from. Each key is the field
 * written on the row; its value is a dotted path into the parent item. One
 * level only, at most MAX_MAP_KEEP_FIELDS, plain names, no `{{ }}`. A row
 * that isn't a record (plain text, a number) is kept as it is, since it has
 * nowhere to carry a field; a row's own field of the same name is
 * overwritten by the parent's.
 *
 * ONE set of rules for the validator, the engine (runMap) and the drawer,
 * so a plan refused at save is refused with the same words at run time.
 * Before this the drafter reached for custom code to add a file name to each
 * row, which is how a real plan ended up with a script whose result was
 * nested one level too deep.
 */
export const MAX_MAP_KEEP_FIELDS = 10;
const FIELD_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const PARENT_PATH_RE = /^[A-Za-z0-9_]{1,64}(?:\.[A-Za-z0-9_]{1,64}){0,7}$/;
/** Names that reach an object's machinery rather than a field: never a row's name or a step in a path. */
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);

/** Why a map's "keep" can't be used, as the rest of a sentence after `<path>.keep`, or null. */
export function mapKeepProblem(config: Record<string, unknown>): string | null {
  const keep = config.keep;
  if (keep === undefined || keep === null) return null;
  if (config.flatten !== true) return 'works only with "flatten": true -- it copies a field of each item onto every row flattened out of it.';
  if (typeof keep !== "object" || Array.isArray(keep)) return 'is a set of fields to copy, like { "file_name": "file_name" }: the name written on each row, then the field of the item it came from.';
  const entries = Object.entries(keep as Record<string, unknown>);
  if (!entries.length) return 'names no field: leave it out, or add one like { "file_name": "file_name" }.';
  if (entries.length > MAX_MAP_KEEP_FIELDS) return `copies ${entries.length} fields; it copies at most ${MAX_MAP_KEEP_FIELDS}.`;
  for (const [name, from] of entries) {
    if (RESERVED_NAMES.has(name)) return `can't write a field called "${name}" on a row: pick another name.`;
    if (typeof from === "string" && from.split(".").some((part) => RESERVED_NAMES.has(part))) return `can't copy "${name}" from "${from.slice(0, 60)}": "__proto__", "constructor" and "prototype" aren't fields of an item.`;
    if (!FIELD_NAME_RE.test(name)) return `has a field name "${name.slice(0, 40)}" that isn't a plain name (letters, digits and underscores, not starting with a digit).`;
    if (typeof from !== "string" || !PARENT_PATH_RE.test(from)) return `says to copy "${name}" from ${typeof from === "string" ? `"${from.slice(0, 60)}"` : "something that isn't a field"}: give the field of each item it comes from, like "file_name" or "card.owner", with no {{ }}.`;
  }
  return null;
}

/** The fields to copy, [row field, parent path], when "keep" is usable; else []. */
export function mapKeepFields(config: Record<string, unknown>): [string, string][] {
  if (mapKeepProblem(config) !== null || !config.keep || typeof config.keep !== "object") return [];
  return Object.entries(config.keep as Record<string, string>);
}

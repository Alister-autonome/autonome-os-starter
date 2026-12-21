/**
 * Pointing an email's summary at the field it obviously meant.
 *
 * A digest over customer GROUPS asked for a column called "amount". There is
 * no "amount" on a group -- that is a field on the invoices inside it -- so
 * every cell came out blank. Same shape as the filter before it, which asked
 * for "days_overdue" and dropped all 283 records.
 *
 * Both had the same right answer sitting one line up in the same blueprint.
 * The aggregate step that built those groups says, in its own config:
 *
 *     { "name": "total_owed", "sum": "amount" }
 *     { "name": "worst_days", "max": "days_overdue" }
 *
 * "The group's figure for amount" IS "total_owed". The workflow already said
 * so. Nothing needed inferring, guessing or asking a model -- it needed
 * reading. So this reads it, and repairs what it can prove.
 *
 * Only two rules, both certain:
 *
 *   1. The path is exactly what one measure aggregates -> use that measure's
 *      name. Skipped when two measures aggregate the same path, because then
 *      the blueprint genuinely does not say which was meant.
 *   2. The path matches an available field once case and punctuation are
 *      ignored ("Customer" -> "customer", "totalOwed" -> "total_owed").
 *
 * Anything else is left alone for the validator to reject and a person or a
 * model to answer. A repair that might be wrong is worse than an error: an
 * error stops, and a wrong repair sends.
 *
 * Every repair is reported. Quietly rewriting somebody's blueprint -- even
 * correctly -- is the kind of helpfulness nobody asked for and nobody can
 * audit afterwards.
 */

import { looksLikePlaceholderDomain } from "./email-senders";

export interface DigestRepair {
  stepId: string;
  /** "the Amount column" / "the filter" -- what a person would call it. */
  what: string;
  from: string;
  to: string;
  why: string;
}

/** Case and punctuation removed, for matching a name a person typed by hand. */
function normalise(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const MEASURE_OPS = ["sum", "max", "min", "avg"] as const;

interface SourceShape {
  /** Field names a row of this list actually has. */
  fields: string[];
  /** Aggregated path -> the measure's name, for paths exactly one measure covers. */
  measureFor: Map<string, string>;
  /** Which operation that measure used, so the repair can say why. */
  measureOp: Map<string, string>;
}

/**
 * What a digest's rows look like, when the blueprint makes that knowable.
 *
 * Null for an API response or a custom script: guessing at a shape nobody
 * declared is how a check starts accusing correct workflows.
 */
function sourceShape(listRef: unknown, stepsById: Map<string, Record<string, unknown>>): SourceShape | null {
  if (typeof listRef !== "string") return null;
  const match = /^\s*\{\{\s*steps\.([A-Za-z0-9_]+)\.output\.([A-Za-z0-9_]+)\s*\}\}\s*$/.exec(listRef);
  if (!match) return null;
  const step = stepsById.get(match[1]);
  if (!step || step.type !== "aggregate" || match[2] !== "groups") return null;

  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  const measures = Array.isArray(config.measures) ? config.measures : [];

  const names: string[] = [];
  const measureFor = new Map<string, string>();
  const measureOp = new Map<string, string>();
  const ambiguous = new Set<string>();

  for (const entry of measures) {
    if (!entry || typeof entry !== "object") continue;
    const measure = entry as Record<string, unknown>;
    const name = typeof measure.name === "string" ? measure.name.trim() : "";
    if (!name) continue;
    names.push(name);
    for (const op of MEASURE_OPS) {
      const source = measure[op];
      if (typeof source !== "string" || !source.trim()) continue;
      const path = source.trim();
      if (measureFor.has(path)) {
        // Two measures over the same field ("biggest" and "total" of amount).
        // The blueprint does not say which the column wanted, so neither do we.
        ambiguous.add(path);
      } else {
        measureFor.set(path, name);
        measureOp.set(path, op);
      }
    }
  }
  for (const path of ambiguous) {
    measureFor.delete(path);
    measureOp.delete(path);
  }

  const groupBy = typeof config.group_by === "string" ? config.group_by.trim() : "";
  const groupedBy = groupBy && !groupBy.includes(".") ? [groupBy] : [];
  return { fields: ["key", "count", "items", ...groupedBy, ...names], measureFor, measureOp };
}

const OP_WORDS: Record<string, string> = { sum: "adds up", max: "takes the highest", min: "takes the lowest", avg: "averages" };

/** The field this path obviously meant, or null when the blueprint doesn't say. */
function betterName(path: string, shape: SourceShape): { to: string; why: string } | null {
  if (shape.fields.includes(path.split(".")[0])) return null;

  const measure = shape.measureFor.get(path);
  if (measure) {
    const op = shape.measureOp.get(path) ?? "sum";
    return { to: measure, why: `"${measure}" is the measure that ${OP_WORDS[op] ?? "aggregates"} "${path}" for each group` };
  }

  const target = normalise(path);
  const match = shape.fields.find((field) => normalise(field) === target);
  if (match) {
    return { to: match, why: `the field is spelled "${match}" on these rows` };
  }
  return null;
}


/**
 * What a column's "format" obviously meant.
 *
 * Asked for money, a model writes "money", or "dollars", or "AUD", or a
 * spreadsheet format string like "$#,##0.00" -- all of which mean currency and
 * none of which the engine has a name for. Left alone, the column renders raw
 * and the email arrives with "1403899.05" in it, which is the nearly-correct
 * that ships. There is exactly one thing any of those could have meant, so
 * they are read as that.
 *
 * The list is closed on purpose. A word that is NOT obviously one of the four
 * formats is left for the validator to refuse by name, because a column
 * rendered a way nobody asked for is worse than one that would not save.
 */
const FORMAT_ALIASES: Record<string, string> = {
  money: "currency", dollars: "currency", dollar: "currency", amount: "currency", cash: "currency",
  aud: "currency", usd: "currency", gbp: "currency", eur: "currency", price: "currency", cost: "currency",
  integer: "number", int: "number", numeric: "number", decimal: "number", float: "number", count: "number",
  percentage: "percent", pct: "percent", "%": "percent",
  day: "date", "short date": "date",
  timestamp: "datetime", "date and time": "datetime", time: "datetime",
  string: "text", plain: "text", none: "text",
};

/** A spreadsheet format string means whoever wrote it wanted money. */
const CURRENCY_PATTERN = /^[^a-z0-9]*[$£€¥][^a-z]*$|^[$£€¥]?[#0][#0,]*\.?0*$/i;

function repairFormats(digest: Record<string, unknown>, stepId: string, repairs: DigestRepair[]): void {
  const fields = Array.isArray(digest.fields) ? digest.fields : [];
  for (const entry of fields) {
    if (!entry || typeof entry !== "object") continue;
    const field = entry as Record<string, unknown>;
    const format = field.format;
    if (typeof format !== "string" || !format.trim()) continue;
    const given = format.trim();
    if ((FORMATS as readonly string[]).includes(given)) continue;

    const better = FORMAT_ALIASES[given.toLowerCase()] ?? (CURRENCY_PATTERN.test(given) ? "currency" : null);
    if (!better) continue;

    const label = typeof field.label === "string" && field.label.trim() ? `the "${field.label}" column` : "a column";
    repairs.push({
      stepId,
      what: `how ${label} is written`,
      from: given,
      to: better,
      why: `"${better}" is the engine's name for that (it knows ${FORMATS.join(", ")})`,
    });
    field.format = better;
  }
}

/** Mirrors CELL_FORMATS in the engine and DIGEST_FORMATS in the validator. */
const FORMATS = ["currency", "number", "percent", "date", "datetime", "text"] as const;


/**
 * Strips a made-up sending domain off an email step.
 *
 * A blueprint drafted before senders existed carries four provider details
 * the model had to invent, and inventing a domain is how
 * "your-verified-mailgun-domain.com" reached Mailgun and came back as "401
 * Forbidden". Removing it is not a loss of information: there was never any
 * information there. With the field gone, the step resolves to a real sender
 * on its way to the engine, which is where that answer always lived.
 *
 * Only a domain that is obviously a placeholder. A real one somebody typed is
 * theirs, right or wrong, and not ours to delete.
 */
function repairSendEmail(step: Record<string, unknown>, repairs: DigestRepair[]): void {
  if (step.type !== "send_email") return;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : null;
  if (!config) return;
  const stepId = typeof step.id === "string" ? step.id : "this email";

  const domain = typeof config.domain === "string" ? config.domain.trim() : "";
  if (!domain || !looksLikePlaceholderDomain(domain)) return;

  repairs.push({
    stepId,
    what: "the sending domain",
    from: domain,
    to: "your sender",
    why: "that was a placeholder, not a domain any provider would accept; the real one comes from the sender set up under Templates",
  });
  delete config.domain;
  // A from-address on the invented domain is invented too, and would then be
  // checked against the real sender's domain and rejected.
  const from = typeof config.from === "string" ? config.from : "";
  if (from.toLowerCase().includes(`@${domain.toLowerCase()}`)) {
    delete config.from;
  }
}

/** Every step in a definition, including the ones nested inside route rules and for_each. */
function collectSteps(steps: unknown, into: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!Array.isArray(steps)) return into;
  for (const entry of steps) {
    if (!entry || typeof entry !== "object") continue;
    const step = entry as Record<string, unknown>;
    into.push(step);
    const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
    collectSteps(config.steps, into);
    if (config.step) collectSteps([config.step], into);
    const rules = Array.isArray(config.rules) ? config.rules : [];
    for (const rule of rules) {
      if (rule && typeof rule === "object" && (rule as Record<string, unknown>).step) {
        collectSteps([(rule as Record<string, unknown>).step], into);
      }
    }
  }
  return into;
}

/**
 * Repairs every digest field the blueprint itself can settle, in place.
 *
 * Takes the definition it is given and edits it -- callers hand it a copy
 * when they need the original kept.
 */
export function repairDigests(definition: unknown): DigestRepair[] {
  if (!definition || typeof definition !== "object") return [];
  const steps = collectSteps((definition as Record<string, unknown>).steps);
  const stepsById = new Map<string, Record<string, unknown>>();
  for (const step of steps) {
    if (typeof step.id === "string") stepsById.set(step.id, step);
  }

  const repairs: DigestRepair[] = [];
  for (const step of steps) {
    if (step.type !== "send_email") continue;
    repairSendEmail(step, repairs);
    const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
    const digest = config.digest;
    if (!digest || typeof digest !== "object" || Array.isArray(digest)) continue;

    const d = digest as Record<string, unknown>;
    const stepId = typeof step.id === "string" ? step.id : "this email";

    // A format name needs no knowledge of the rows, so it is repaired for
    // every digest, not only the ones whose source shape we can work out.
    repairFormats(d, stepId, repairs);

    const shape = sourceShape(d.input ?? d.items, stepsById);
    if (!shape) continue;

    const where = d.where;
    if (where && typeof where === "object" && !Array.isArray(where)) {
      const w = where as Record<string, unknown>;
      if (typeof w.field === "string" && w.field && w.operator !== "always") {
        const better = betterName(w.field, shape);
        if (better) {
          repairs.push({ stepId, what: "the filter on this email's summary", from: w.field, to: better.to, why: better.why });
          w.field = better.to;
        }
      }
    }

    const fields = Array.isArray(d.fields) ? d.fields : [];
    for (const entry of fields) {
      if (!entry || typeof entry !== "object") continue;
      const field = entry as Record<string, unknown>;
      if (typeof field.path !== "string" || !field.path) continue;
      const better = betterName(field.path, shape);
      if (better) {
        const label = typeof field.label === "string" && field.label.trim() ? `the "${field.label}" column` : `the "${field.path}" column`;
        repairs.push({ stepId, what: label, from: field.path, to: better.to, why: better.why });
        field.path = better.to;
      }
    }
  }
  return repairs;
}

/** One repair as a sentence, for telling somebody what was changed on their behalf. */
export function describeRepair(repair: DigestRepair): string {
  return `In "${repair.stepId}", pointed ${repair.what} at "${repair.to}" instead of "${repair.from}". ${repair.why}.`;
}

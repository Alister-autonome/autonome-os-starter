/**
 * A run or test result, small enough to hand to an AI agent.
 * Ported from autonome_ai_project/src/lib/run-summary.ts: collapses every list at every depth to a few examples
 * plus a total count, and cuts long strings, so an agent debugging a big CSV sees the exact shape without blowing
 * its context window.
 */

/** Roughly four characters per token. */
export function approximateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const MAX_STRING = 160;
const MAX_DEPTH = 8;

export const DEFAULT_EXAMPLES_PER_LIST = 1;

/** One example (or `examples`) per list, at every depth, with a count of what was left out. */
export function condense(value: unknown, depth = 0, examples = DEFAULT_EXAMPLES_PER_LIST): unknown {
  if (typeof value === "string") {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (+${value.length - MAX_STRING} more characters)` : value;
  }
  if (depth >= MAX_DEPTH) {
    return Array.isArray(value) ? `[${value.length} items, too deeply nested to show]` : value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const keep = Math.max(1, examples);
    const shown = value.slice(0, keep).map((entry) => condense(entry, depth + 1, examples));
    if (value.length <= keep) return shown;
    return [...shown, `… and ${value.length - shown.length} more (${value.length} in total)`];
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, condense(v, depth + 1, examples)]),
    );
  }
  return value;
}

export interface RunStep {
  status?: string;
  output?: unknown;
  error?: string;
  reason?: string;
}

export interface SummaryOptions {
  /** Which steps to include. Null or undefined includes all of them. */
  stepIds?: readonly string[] | null;
  examplesPerList?: number;
}

/** Human- and agent-readable summary of a run/test result with lists condensed. */
export function summariseRunForAi(result: unknown, options: SummaryOptions = {}): string {
  const examples = Math.max(1, options.examplesPerList ?? DEFAULT_EXAMPLES_PER_LIST);
  const chosen = options.stepIds ? new Set(options.stepIds) : null;

  if (!result || typeof result !== "object") {
    return String(result ?? "nothing");
  }
  const steps = (result as { steps?: unknown }).steps;
  if (!steps || typeof steps !== "object") {
    return JSON.stringify(condense(result, 0, examples), null, 2);
  }

  const lines: string[] = [];
  for (const [stepId, raw] of Object.entries(steps as Record<string, RunStep>)) {
    const step = raw ?? {};
    if (chosen && !chosen.has(stepId)) {
      lines.push(`Step "${stepId}" ran, but its data was not included in this summary.`);
      continue;
    }
    if (step.status === "error" || step.error) {
      lines.push(`Step "${stepId}" FAILED: ${step.error ?? "no message"}`);
      continue;
    }
    if (step.status === "skipped") {
      const reason = step.reason;
      lines.push(
        reason === "waiting_until_clear"
          ? `Step "${stepId}" was skipped — it already ran and waits until its condition clears ("repeat": "until_clear").`
          : reason === "waiting_until_tomorrow"
            ? `Step "${stepId}" was skipped — it already ran today ("repeat": "once_a_day").`
            : `Step "${stepId}" was skipped — its condition did not match.`,
      );
      continue;
    }
    lines.push(`Step "${stepId}" produced:\n${JSON.stringify(condense(step.output, 0, examples), null, 2)}`);
  }

  return lines.length ? lines.join("\n\n") : "No steps ran.";
}

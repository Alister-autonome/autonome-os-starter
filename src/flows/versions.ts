/**
 * Workflow version history and plain-English step diffs.
 * Ported from autonome_os plan-diff.ts and plan-versions.ts: every distinct save is kept (up to 30 per workflow)
 * using a SHA-256 hash so unchanged saves don't duplicate entries, making agent edits easy to review and undo.
 */
import { stepPlaces } from "../lib/step-ids.js";
import type { WorkflowDefinition } from "../lib/workflow-schema.js";
import type { StoreFetcher } from "../types.js";
import { docOp } from "./host.js";

export const VERSIONS_KEPT = 30;

export interface FlowVersion {
  id: string;
  hash: string;
  definition: WorkflowDefinition;
  sample: Record<string, unknown>;
  savedBy: string;
  savedAt: string;
  summary: string;
}

/** JSON with every object's keys sorted so equivalent definitions hash and compare identically. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function definitionHash(definition: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(definition)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Plain-English step-by-step diff between two workflow definitions (at most six steps named). */
export function planChangeSummary(before: unknown, after: unknown): string {
  const index = (definition: unknown) => {
    const map = new Map<string, { name: string; print: string }>();
    const steps = definition && typeof definition === "object" ? (definition as { steps?: unknown }).steps : undefined;
    for (const place of stepPlaces(steps)) {
      const step = place.step as Record<string, unknown>;
      const id = place.id;
      if (!id) continue;
      const where = place.where;
      const key = map.has(id) ? `${id}@${where}` : id;
      const label = typeof step.name === "string" && step.name.trim() ? step.name.trim() : id;
      map.set(key, { name: label, print: `${where}|${canonicalJson(step)}` });
    }
    return map;
  };
  const a = index(before);
  const b = index(after);
  const parts: string[] = [];
  for (const [id, step] of b) {
    const old = a.get(id);
    if (!old) parts.push(`added "${step.name}"`);
    else if (old.print !== step.print) parts.push(`changed "${step.name}"`);
  }
  for (const [id, step] of a) {
    if (!b.has(id)) parts.push(`removed "${step.name}"`);
  }
  const top = (definition: unknown) => {
    const d = definition && typeof definition === "object" ? (definition as Record<string, unknown>) : {};
    return canonicalJson({ ...d, steps: undefined, id: undefined });
  };
  if (parts.length === 0) {
    return top(before) === top(after) ? "nothing" : "the workflow's name, inputs or outputs";
  }
  return parts.length > 6 ? `${parts.slice(0, 6).join("; ")} and ${parts.length - 6} more` : parts.join("; ");
}

export async function listFlowVersions(store: StoreFetcher, flowId: string): Promise<FlowVersion[]> {
  return (await docOp<FlowVersion[] | null>(store, { op: "get", kind: "flow-versions", id: flowId })) ?? [];
}

export async function getFlowVersion(store: StoreFetcher, flowId: string, versionId: string): Promise<FlowVersion | null> {
  const versions = await listFlowVersions(store, flowId);
  return versions.find((v) => v.id === versionId) ?? null;
}

/**
 * Records a new version unless the latest stored version has the exact same canonical hash.
 * Returns the new FlowVersion, or null when nothing changed.
 */
export async function recordFlowVersion(
  store: StoreFetcher,
  flowId: string,
  definition: WorkflowDefinition,
  sample: Record<string, unknown>,
  savedBy: string,
): Promise<FlowVersion | null> {
  const versions = await listFlowVersions(store, flowId);
  const hash = await definitionHash(definition);
  const latest = versions[0];
  if (latest && latest.hash === hash) return null;
  const version: FlowVersion = {
    id: `ver_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    hash,
    definition,
    sample,
    savedBy,
    savedAt: new Date().toISOString(),
    summary: latest ? planChangeSummary(latest.definition, definition) : "initial version",
  };
  const next = [version, ...versions].slice(0, VERSIONS_KEPT);
  await docOp(store, { op: "put", kind: "flow-versions", id: flowId, doc: next });
  return version;
}

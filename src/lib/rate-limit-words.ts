/**
 * A connected app's or a website's 429 ("too many requests"), in words a
 * person can act on. The TypeScript engine (src/engine/run.ts) puts this in
 * front of the app's own answer when a step's last try was a 429, so the
 * test view, a run's detail, the run history and the failure email all say
 * what happened and what to change; the app's own words follow, as they did
 * before, for whoever may read a run's errors. The platform owner's notice
 * for a company they aren't a member of carries only the kind of error
 * ("rate_limit", failure-notice.ts), never this text.
 *
 * Before this, a plan that appended a Google Sheet's rows one at a time
 * stopped at row 66 with "429 error calling POST /proxy/v4/spreadsheets/...:
 * Quota exceeded for quota metric 'Write requests' ...", which says nothing
 * a person can do.
 *
 * The app is named from the call's own shape first (a Sheets path is Google
 * Sheets whatever the integration is called), then the integration's key;
 * anything else is "The app". No imports: the engine runs in a Worker.
 */

/** "At most, per second": the loop setting's label in the drawer (step-config-forms.tsx). */
export const PER_SECOND_LABEL = "“At most, per second”";

const BY_PATH: [RegExp, string][] = [
  [/^\/v4\/spreadsheets\//, "Google Sheets"],
  [/^\/gmail\//, "Gmail"],
  [/^\/calendar\//, "Google Calendar"],
  [/^\/(?:upload\/)?drive\//, "Google Drive"],
  [/^\/crm\/|^\/marketing\/|^\/automation\//, "HubSpot"],
  [/^\/api\.xro\//, "Xero"],
  [/^\/(?:v1\.0|beta)\//, "Microsoft 365"],
];

const BY_KEY: [RegExp, string][] = [
  [/sheet/i, "Google Sheets"],
  [/gmail|google[-_]?mail/i, "Gmail"],
  [/google[-_]?calendar/i, "Google Calendar"],
  [/google[-_]?drive/i, "Google Drive"],
  [/hubspot/i, "HubSpot"],
  [/xero/i, "Xero"],
  [/myob/i, "MYOB"],
  [/outlook/i, "Outlook"],
  [/one[-_]?drive/i, "OneDrive"],
  [/sharepoint/i, "SharePoint"],
  [/teams/i, "Microsoft Teams"],
  [/microsoft/i, "Microsoft 365"],
];

/** The app a call went to, as a person names it. */
export function appNameForCall(stepType: string, path: unknown, integrationId: unknown): string {
  if (stepType === "http_request") return "The website";
  const p = typeof path === "string" ? path.trim() : "";
  for (const [re, name] of BY_PATH) if (re.test(p)) return name;
  const key = typeof integrationId === "string" ? integrationId : "";
  for (const [re, name] of BY_KEY) if (re.test(key)) return name;
  return "The app";
}

/** Which window the app's own answer names, as words in brackets, or "". */
function windowWords(said: string): string {
  if (/per[\s_-]?minute|perminute|a minute/i.test(said)) return " (its limit is per minute)";
  if (/per[\s_-]?second|persecond|a second/i.test(said)) return " (its limit is per second)";
  if (/per[\s_-]?day|perday|daily/i.test(said)) return " (its limit is per day)";
  return "";
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The sentence for a step whose last try was a 429. `said` is the app's own
 * answer (already redacted); it is read only for which window the limit
 * counts, and is not part of what this returns.
 */
export function rateLimitSentence(input: { stepType: string; method: unknown; path: unknown; integrationId: unknown; said: string; batched?: boolean }): string {
  const app = appNameForCall(input.stepType, input.path, input.integrationId);
  const method = typeof input.method === "string" ? input.method.toUpperCase() : "GET";
  const write = WRITE_METHODS.has(method);
  const window = windowWords(input.said);
  // A loop's rows already sent together as one call (batch-writes.ts): "add them in one go" is what happened.
  if (write && input.batched) {
    return `${app} said too many changes too quickly${window}, even with the rows sent together. Try again in a minute, or run the plan less often.`;
  }
  if (write && app === "Google Sheets") {
    return `Google Sheets said too many changes too quickly${window || " (its limit is per minute)"}. Add the rows in one go, or slow the loop down with ${PER_SECOND_LABEL}.`;
  }
  if (write && app === "MYOB") {
    return `MYOB said too many changes too quickly${window || " (its limit is about 8 requests per second)"}. Slow the loop down with ${PER_SECOND_LABEL}, or space out batch operations.`;
  }
  if (write) {
    return `${app} said too many changes too quickly${window}. Make the changes in one call where ${app === "The app" ? "it" : app} takes several at once, or slow the loop down with ${PER_SECOND_LABEL}.`;
  }
  return `${app} said too many requests too quickly${window}. Slow the loop down with ${PER_SECOND_LABEL}, or run the plan less often.`;
}

/**
 * Apps that count WRITES per minute per person and turn a fast loop of them
 * away, with the "At most, per second" a loop writing to them one record at
 * a time should carry: Google Sheets (about 60 writes a minute), Gmail
 * sending, Microsoft Graph and HubSpot (about 100 requests every 10
 * seconds). Judged by the call's own shape, like appNameForCall. The
 * drafter is told the same numbers in words (schema-doc.ts), and the plan
 * suggestions offer them (plan-suggestions.ts).
 */
const WRITE_PACE: { path: RegExp; perSecond: number; app: string }[] = [
  { path: /^\/v4\/spreadsheets\//, perSecond: 1, app: "Google Sheets" },
  { path: /^\/gmail\/v1\/users\/[^/]+\/(?:messages|drafts)\/send$/, perSecond: 2, app: "Gmail" },
  { path: /^\/(?:v1\.0|beta)\//, perSecond: 4, app: "Microsoft 365" },
  { path: /^\/crm\//, perSecond: 8, app: "HubSpot" },
  { path: /^\/(?:Sale|Contact|Purchase|GeneralLedger|Inventory)\//, perSecond: 8, app: "MYOB" },
];

/** The pace for a write to an app with a per-minute write limit, or null (a read, or an app not on the list). */
export function writePaceFor(method: unknown, path: unknown): { perSecond: number; app: string } | null {
  const m = typeof method === "string" ? method.toUpperCase() : "GET";
  if (!WRITE_METHODS.has(m) || typeof path !== "string") return null;
  const found = WRITE_PACE.find((p) => p.path.test(path.trim()));
  return found ? { perSecond: found.perSecond, app: found.app } : null;
}

/** A Google Sheets values:append ("/v4/spreadsheets/<id>/values/<range>:append"), templated parts allowed. */
export function isSheetsAppend(method: unknown, path: unknown): boolean {
  return typeof method === "string" && method.toUpperCase() === "POST" && typeof path === "string" && /^\/v4\/spreadsheets\/[^/]+\/values\/[^/]+:append$/.test(path.trim());
}

/**
 * The retry a write to such an app carries: a 429 (or a 503 with a
 * Retry-After) is waited out rather than ending the run -- 10s, 20s, then
 * 30s for a 429 (no backoff_ms of its own, so the engine's busy waits are
 * exactly those), a 503's own Retry-After up to 30s --
 * and NOTHING else is retried ("only_when_busy"): a 500 or a timeout may
 * mean the write landed, and sending it again is a duplicate.
 */
export const RATE_LIMITED_WRITE_RETRY = { max_attempts: 4, only_when_busy: true } as const;

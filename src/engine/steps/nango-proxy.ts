/**
 * nango_proxy: a connected app's own API through Nango's proxy. Nango
 * injects the right credential server-side and forwards the request, so the
 * credential never leaves Nango or appears in this step's output -- and in
 * this engine the Nango secret key never reaches the engine either: the host
 * holds it (host.ts).
 *
 * config: {integration_id, connection_id, method, path, query?, body?, form?, headers?, timeout_s?}
 */
import { encodeMimeValues } from "../mime";
import { PyTypeError, ValueError, isDict, pyStr, pyStrip, pyTruthy, pyTypeName } from "../py";
import { forwardHeaders, safeProxyPath } from "../safety";
import { NOT_READ_IN_TEST_NOTE, PLACEHOLDER_ADDRESS, PLACEHOLDER_SEGMENT, containsPlaceholder, standIn } from "../templates";
import { get, raiseForStatus, responseBody, upper, type DriverContext } from "./common";

/**
 * The catalog's own names for its apps (operations/*.json), so a sentence
 * says "MYOB" and "Google Sheets", not "Myob" and "Google Sheet".
 */
export const APP_DISPLAY_NAMES: Record<string, string> = {
  "google-calendar": "Google Calendar",
  "google-drive": "Google Drive",
  "google-mail": "Gmail",
  "google-sheet": "Google Sheets",
  hubspot: "HubSpot",
  microsoft: "Microsoft 365",
  "microsoft-teams": "Microsoft Teams",
  myob: "MYOB",
  "one-drive": "OneDrive for Business",
  outlook: "Outlook",
  sendgrid: "SendGrid",
  "sharepoint-online": "SharePoint Online (v2)",
  xero: "Xero",
};

const PY_WS_CLASS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

/** A connected app's key ("google-mail", "myob_acmefleet") the way a person would say it. Only for sentences. */
export function appDisplayName(integrationId: unknown): string {
  const raw = pyStrip(pyStr(pyTruthy(integrationId) ? integrationId : ""));
  const key = raw.toLowerCase().replace(new RegExp(`[${PY_WS_CLASS}_]+`, "g"), "-");
  if (!key) return "this app";
  let family: string | null = null;
  for (const k of Object.keys(APP_DISPLAY_NAMES)) {
    if (key === k || key === `${k}s` || key.startsWith(`${k}-`)) {
      if (family === null || k.length > family.length) family = k;
    }
  }
  if (family) return APP_DISPLAY_NAMES[family];
  const words = raw.split(new RegExp(`[-_${PY_WS_CLASS}]+`));
  return words.filter((w) => w).map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(" ") || "this app";
}

export async function runNangoProxy(config: unknown, ctx: DriverContext): Promise<unknown> {
  if (!pyTruthy(get(config, "integration_id"))) {
    throw new ValueError("This step doesn't say which connected app it uses. Open the step and pick the app, then run this again.");
  }
  const cfg = config as Record<string, unknown>;
  const integrationId = cfg.integration_id;
  const connectionId = get(cfg, "connection_id");
  // The app hands the engine a definition whose connection ids it has
  // swapped for the company's own, and takes the id away when the company
  // has no connection to that app -- so a blueprint pasted from somewhere
  // else can never borrow a connection. A missing id is "not connected here".
  if (typeof connectionId !== "string" || !pyStrip(connectionId)) {
    throw new ValueError(
      `This company hasn't connected ${appDisplayName(integrationId)} yet, so this step has nothing to read or write through. Connect it under Integrations, then run this again.`,
    );
  }
  const method = upper(get(cfg, "method", "GET"));

  // A test, and this call needs a value from a step the test held back (the
  // id of the draft it "created", in this call's path, query or body). Its
  // settings are checked by the real rules with the placeholder swapped for a
  // safe stand-in, and then it is held back too: a write as a simulated write
  // (what it would have sent keeps the real text), a READ not made at all.
  // Either way its output is a stand-in, so what reads it reads the
  // placeholder in turn. workflow_interpreter.py run_nango_proxy.
  if (ctx.dryRun && containsPlaceholder([get(cfg, "path"), get(cfg, "query"), get(cfg, "body"), get(cfg, "form"), get(cfg, "headers")])) {
    safeProxyPath(standIn(get(cfg, "path"), PLACEHOLDER_SEGMENT));
    encodeMimeValues(standIn(get(cfg, "body"), PLACEHOLDER_ADDRESS));
    const shownPath = get(cfg, "path");
    if (method === "GET" || method === "HEAD") return { status: 200, body: null, simulated: true, method, path: shownPath, dry_run: true, note: NOT_READ_IN_TEST_NOTE };
    return {
      status: 200,
      body: null,
      simulated: true,
      method,
      path: shownPath,
      dry_run: true,
      would_send: { method, path: shownPath, query: get(cfg, "query"), body: get(cfg, "body"), form: get(cfg, "form") },
    };
  }

  const path = safeProxyPath(get(cfg, "path"));
  // An email inside the body is checked and encoded here, on the resolved
  // values, before anything is sent OR shown.
  const body = encodeMimeValues(get(cfg, "body"));

  // GET/HEAD change nothing, so they run for real even in a test; only a
  // write is simulated. "simulated" is what the test view reads.
  if (ctx.dryRun && method !== "GET" && method !== "HEAD") {
    return {
      status: 200,
      body: null,
      simulated: true,
      method,
      path,
      dry_run: true,
      would_send: { method, path, query: get(cfg, "query"), body: get(cfg, "body"), form: get(cfg, "form") },
    };
  }

  const typed = typeof integrationId === "string" ? ctx.providerHeaders[integrationId] : undefined;
  const connectionHeaders = typed === undefined || typed === null ? {} : typed;
  const stepHeaders = pyTruthy(get(cfg, "headers")) ? cfg.headers : {};
  if (!isDict(connectionHeaders) || !isDict(stepHeaders)) {
    throw new PyTypeError(`'${pyTypeName(!isDict(connectionHeaders) ? connectionHeaders : stepHeaders)}' object is not a mapping`);
  }
  const headers = forwardHeaders({
    // THE CONTENT TYPE IS A HEADER, AND HEADERS GET DROPPED: Nango strips an
    // unprefixed Content-Type, and Mailgun then finds no fields in a form
    // body ("from parameter is missing"). Prefixed here, it survives the hop.
    ...(pyTruthy(get(cfg, "form")) ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    // Hand-set connection headers first, so a step that sets one still wins.
    ...connectionHeaders,
    ...stepHeaders,
  });
  const res = await ctx.host.nangoProxy(
    {
      integrationId: integrationId as string,
      connectionId,
      method,
      path,
      query: get(cfg, "query"),
      body,
      form: get(cfg, "form"),
      headers,
      timeoutS: get(cfg, "timeout_s", 30),
    },
    ctx.site,
  );
  raiseForStatus(res);
  return { status: res.status, body: responseBody(res) };
}

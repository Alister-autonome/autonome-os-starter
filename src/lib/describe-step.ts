// FLOW: ported from the Beta (autonome_ai_project src/lib/describe-step.ts). Pure, no imports beyond this package.
/**
 * A step, in the words a person reads on its card.
 *
 * "Read from Gmail" is true of a step that searches last week's inbox and of
 * one that creates a draft, and a person looking at the canvas cannot tell
 * which. So this file says the SPECIFIC thing: which search, which sheet,
 * which folder, which channel -- read out of the step's own config, so it
 * is always true of the step as saved rather than of what somebody meant.
 *
 * One copy, used by the canvas, the editor page, the test-run view and the
 * checks. The provider-aware part (`describeProxyTarget`) recognises the
 * paths the drafter is taught (Google Sheets, Gmail, Drive, Calendar,
 * Microsoft Graph, MYOB); anything else gets a sentence built from the
 * path's resource and the query's filter, which still beats "Read from X".
 */
import { DOCUMENT_KIND, DOCUMENT_PLACE, draftTemplateKey } from "./document-step";
import { READ_FILE_PLACE } from "./read-file-step";
import { retriesOnlyWhenBusy } from "./retry-defaults";
import { findMime, matchOperation, renderSentence, type Operation } from "./provider-operations";
import { isReadMethod } from "./gadget-protocol";

export { findMime };

/**
 * FLOW (ported from the Beta's src/lib/describe-step.ts, the one copy the canvas, the page and the test view shared). The OS
 * has no bundled Nango operations: a Flow's app steps are Gatekeeper actions (`app_call`), worded below from the action
 * itself (APP_CALL_SENTENCES) and the Gatekeeper's kind. A legacy `nango_proxy` step (a migrated plan) still gets the
 * resource / filter / limit sentence.
 */
export const BUNDLED_OPERATIONS_AS_ENABLED: readonly Operation[] = [];

/** The Beta's humaniseReferencePath (placeholders.ts): "steps.x.output.body.Items.0.DueDate" -> "Items #1 Due date". */
export function humaniseReferencePath(path: string): string {
  const parts = path.split(".");
  let start = 0;
  if (parts[0] === "steps") start = 3;
  else if (parts[0] === "inputs") start = 1;
  const meaningful = parts.slice(start).filter((part) => part !== "output" && part !== "body");
  const words: string[] = [];
  for (const part of meaningful) {
    if (/^\d+$/.test(part)) {
      words.push(`#${Number(part) + 1}`);
      continue;
    }
    words.push(part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim());
  }
  if (words.length === 0) return path;
  const readable = words.join(" ").replace(/\s+/g, " ");
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

export const OPERATOR_LABELS: Record<string, string> = {
  eq: "is",
  ne: "is not",
  contains: "contains",
  starts_with: "starts with",
  gt: "is more than",
  lt: "is less than",
  exists: "is present",
};

export type AppNameFor = (integrationId: string) => string;

type Config = Record<string, unknown>;

function asConfig(value: unknown): Config {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Config) : {};
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function clip(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** A field name as a person would say it: "days_overdue" -> "days overdue", "modifiedTime" -> "modified time". */
export function fieldWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
}

const TIME_TOKEN_RE = /^(now|today_start|today_end)(_date|_naive)?([+-]\d+)?$/;

/** "{{ today_start-1 }}" -> "the start of yesterday"; "{{ now-7 }}" -> "7 days ago". */
function timeTokenWords(token: string): string | null {
  const match = TIME_TOKEN_RE.exec(token);
  if (!match) return null;
  const base = match[1];
  const offset = match[3] ? Number(match[3]) : 0;
  if (base === "now") {
    if (offset === 0) return "now";
    return offset < 0 ? `${-offset} day${offset === -1 ? "" : "s"} ago` : `${offset} day${offset === 1 ? "" : "s"} from now`;
  }
  const edge = base === "today_start" ? "the start of" : "the end of";
  if (offset === 0) return `${edge} today`;
  if (offset === -1) return `${edge} yesterday`;
  if (offset === 1) return `${edge} tomorrow`;
  return offset < 0 ? `${edge} the day ${-offset} days ago` : `${edge} the day ${offset} days from now`;
}

/**
 * A "{{ }}" reference, in words: "{{ steps.find_sheet.output.body.files.0.id }}"
 * -> `the result of "find sheet"`, "{{ inputs.spreadsheet_name }}" -> `the
 * "spreadsheet name" you supply`, "{{ loop.item.id }}" -> `each item's id`.
 */
export function referenceWords(reference: string): string {
  const token = reference.replace(/^\{\{\s*|\s*\}\}$/g, "").trim();
  const time = timeTokenWords(token);
  if (time) return time;
  const parts = token.split(".");
  if (parts[0] === "steps" && parts[1]) {
    const rest = parts.slice(2).filter((p) => p !== "output" && p !== "body");
    const tail = rest.length ? ` (${fieldWords(rest.filter((p) => !/^\d+$/.test(p)).join(" "))})` : "";
    return `the result of "${fieldWords(parts[1])}"${tail}`;
  }
  if (parts[0] === "inputs" && parts[1]) return `the "${fieldWords(parts[1])}" you supply`;
  if (parts[0] === "loop" && parts[1] === "item") {
    const field = parts.slice(2).join(".");
    return field ? `each item's ${fieldWords(field)}` : "each item";
  }
  if (parts[0] === "connection") return `a setting on the connection`;
  return humaniseReferencePath(token).toLowerCase();
}

/** Replaces every "{{ }}" inside a sentence with words. */
export function wordsFor(value: unknown, max = 120): string {
  if (typeof value !== "string") return value === undefined || value === null ? "" : clip(JSON.stringify(value), max);
  const worded = value.replace(/\{\{[^}]*\}\}/g, (m) => referenceWords(m));
  return clip(worded.trim(), max);
}

/**
 * FLOW: the step names of the Flow being described (Inspect draws `the items from “Keep only the photos”`, the Beta canvas's
 * listFrom). Set for one synchronous description by withStepNames; empty otherwise.
 */
let STEP_NAMES: ReadonlyMap<string, string> = new Map();

export function withStepNames<T>(names: ReadonlyMap<string, string>, work: () => T): T {
  const previous = STEP_NAMES;
  STEP_NAMES = names;
  try {
    return work();
  } finally {
    STEP_NAMES = previous;
  }
}

/** The list a step works on, in words: "{{ steps.find_emails.output.body.messages }}" -> `the messages from "find emails"`. */
export function listWords(input: unknown): string {
  if (typeof input !== "string") return "the list";
  const token = input.replace(/^\{\{\s*|\s*\}\}$/g, "").trim();
  const parts = token.split(".");
  if (parts[0] === "steps" && parts[1]) {
    const rest = parts.slice(2).filter((p) => p !== "output" && p !== "body" && p !== "result" && !/^\d+$/.test(p));
    const what = rest.length ? fieldWords(rest[rest.length - 1]) : "results";
    const named = STEP_NAMES.get(parts[1]);
    return named ? `the ${what} from “${named}”` : `the ${what} from "${fieldWords(parts[1])}"`;
  }
  return referenceWords(input);
}

// -- connected-app steps -------------------------------------------------------

/**
 * What the describer needs beyond the step: the operations catalog (bundled
 * rows by default; the page passes the merged list with the owner's edits)
 * and, when known, which Nango provider an integration id belongs to.
 */
export interface DescribeContext {
  operations?: readonly Operation[];
  providerFor?: (integrationId: string) => string | null | undefined;
  /** FLOW: which Gatekeeper kind a binding is ("gmail", "google_sheets", "xero"), when known. */
  kindFor?: (binding: string) => string | null | undefined;
  /** FLOW: a write through a Gatekeeper waits for an owner's or admin's yes; say so on the card. */
  writesWait?: boolean;
}

/**
 * FLOW: what a Gatekeeper action does, in words, by kind and method (the OS's catalog rows: one per action). A method no row
 * knows is worded from its own name ("listBoardLists" -> "list board lists").
 */
export const APP_CALL_SENTENCES: Readonly<Record<string, string>> = {
  "gmail.listMessages": "List emails in {app}",
  "gmail.searchMessages": "Search emails in {app}",
  "gmail.searchThreads": "Search email threads in {app}",
  "gmail.listThreads": "List email threads in {app}",
  "gmail.readMessage": "Read one email in {app}",
  "gmail.readAttachmentText": "Read the words in an attachment in {app}",
  "gmail.createDraft": "Write a draft email in {app}",
  "gmail.send": "Send an email from {app}",
  "google_calendar.listEvents": "List events in {app}",
  "google_calendar.checkAvailability": "Check free time in {app}",
  "google_calendar.createEvent": "Add an event to {app}",
  "google_calendar.updateEvent": "Change an event in {app}",
  "google_sheets.readRange": "Read rows from {app}",
  "google_sheets.readRanges": "Read ranges from {app}",
  "google_sheets.getSpreadsheet": "Read the spreadsheet's details in {app}",
  "google_sheets.updateSpreadsheet": "Add or change rows in {app}",
  "google_drive.list": "List the files in {app}",
  "google_drive.search": "Search files in {app}",
  "google_drive.getEntry": "Read one file's details in {app}",
  "google_drive.readFileText": "Read the words in a file in {app} (a photo is read by AI)",
  "google_docs.getContent": "Read the document in {app}",
  "google_docs.appendText": "Add text to the document in {app}",
  "google_docs.replaceText": "Replace text in the document in {app}",
  "microsoft365.listMessages": "List emails in {app}",
  "microsoft365.searchMessages": "Search emails in {app}",
  "microsoft365.listFiles": "List files in {app}",
  "microsoft365.readFileText": "Read the words in a file in {app}",
  "microsoft365.saveFile": "Save a file to {app}",
  "microsoft365.createDraft": "Write a draft email in {app}",
  "microsoft365.send": "Send an email from {app}",
  "xero.read": "Read records from {app}",
  "xero.createDraftBill": "Draft a supplier bill in {app}",
  "xero.createDraftInvoice": "Draft a sales invoice in {app}",
  "myob.read": "Read records from {app}",
  "myob.createDraftBill": "Draft a supplier bill in {app}",
  "myob.createDraftInvoice": "Draft a sale order in {app}",
  "hubspot.search": "Search records in {app}",
  "hubspot.read": "Read records from {app}",
  "hubspot.createNote": "Add a note in {app}",
  "abn.lookupByAbn": "Look up an ABN on the Australian Business Register",
  "abn.searchByName": "Search the Australian Business Register by name",
  "abn.verifySupplier": "Check a supplier's ABN on the Australian Business Register",
  "board.listCards": "List the cards on the board",
  "board.createCard": "Add a card to the board",
  "board.moveCard": "Move a card on the board",
  "trello.createJobCard": "Make a job card in {app}",
  "trello.moveCardToList": "Move a card in {app}",
  "browser.browse": "Read a web page",
  "browser.extract": "Read a web page and pull out what's asked",
  "browser.scrape": "Read parts of a web page",
  "browser.screenshot": "Take a picture of a web page",
};

/** "GOOGLE_SHEET" -> "Google Sheet", "XERO" -> "Xero", "GMAIL_INBOX" -> "Gmail inbox". */
export function bindingWords(binding: string): string {
  const KNOWN: Record<string, string> = { XERO: "Xero", MYOB: "MYOB", HUBSPOT: "HubSpot", GMAIL: "Gmail", GMAIL_INBOX: "Gmail", TRELLO: "Trello", BOARD: "the board", ABR: "ABN Lookup", GATEKEEPER_ABN: "ABN Lookup", BROWSER: "the web", MICROSOFT365: "Microsoft 365", GOOGLE_CALENDAR: "Google Calendar", GOOGLE_SHEET: "Google Sheets", GOOGLE_DRIVE: "Google Drive", GOOGLE_DRIVE_FOLDER: "the Google Drive folder", GOOGLE_DOC: "Google Docs" };
  const upper = binding.trim().replace(/^env\./i, "").toUpperCase();
  if (KNOWN[upper]) return KNOWN[upper];
  const words = upper.toLowerCase().split(/_+/).filter(Boolean);
  if (!words.length) return "a connected app";
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

/** One Gatekeeper action as a sentence: "List the files in the Google Drive folder", "Add or change rows in Google Sheets (waits for approval)". */
export function describeAppCall(config: Config, ctx: DescribeContext = {}): string {
  const binding = str(config.binding)?.replace(/^env\./i, "") ?? "";
  const method = str(config.method) ?? "";
  const app = binding ? bindingWords(binding) : "a connected app";
  const kind = binding && ctx.kindFor ? ctx.kindFor(binding) ?? null : null;
  const pattern = kind ? APP_CALL_SENTENCES[`${kind}.${method}`] : undefined;
  const write = method ? !isReadMethod(method) : false;
  let sentence = pattern ? pattern.replace("{app}", app) : method ? `${fieldWords(method).replace(/^./, (c) => c.toUpperCase())} in ${app}` : `Use ${app}`;
  // read(path): the path's own resource says which records.
  if (method === "read" && Array.isArray(config.args) && typeof config.args[0] === "string" && !config.args[0].includes("{{")) {
    sentence = `Read ${resourceWords(config.args[0], false)} from ${app}`;
  }
  return write && ctx.writesWait ? `${sentence} (waits for approval)` : sentence;
}

function verbFor(method: string, path: string): string {
  if (method === "GET" || method === "HEAD") return "Read";
  if (method === "DELETE") return "Delete";
  if (method === "PUT" || method === "PATCH") return "Update";
  if (/\/(search|query|filter)$/i.test(path)) return "Search";
  if (/send|message|notify|post/i.test(path)) return "Send";
  return "Create";
}

const NOISE_SEGMENTS = new Set(["api", "me", "users", "objects", "crm", "search", "query", "filter", "batch"]);

/** The last path segment that is a resource, not an id or a template, as words; plural unless `one`. */
function resourceWords(path: string, one: boolean): string {
  const segments = path
    .split("/")
    .filter(Boolean)
    .filter((s) => !/^v\d+(\.\d+)?$/i.test(s) && !/^\{\{/.test(s) && !/^[0-9a-f-]{16,}$/i.test(s) && !/^\d+$/.test(s) && !NOISE_SEGMENTS.has(s.toLowerCase()));
  const last = segments[segments.length - 1] ?? "records";
  const words = fieldWords(last.replace(/[:(].*$/, ""));
  if (one) return /ies$/.test(words) ? words.replace(/ies$/, "y") : words.replace(/s$/, "");
  return /s$/.test(words) ? words : `${words}s`;
}

const FILTER_KEYS = ["q", "$filter", "$search", "filter", "search", "query", "where"];
const LIMIT_KEYS = ["maxResults", "$top", "pageSize", "limit", "top", "per_page", "count"];

function filterWords(query: Config): string {
  for (const key of FILTER_KEYS) {
    const value = str(query[key]);
    if (value) return ` matching "${wordsFor(value, 90)}"`;
  }
  return "";
}

function limitWords(query: Config): string {
  for (const key of LIMIT_KEYS) {
    const value = query[key];
    if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) return `, up to ${value}`;
  }
  return "";
}

/**
 * The specific thing a connected-app step reads or changes, as a sentence.
 *
 * First the catalog: a row whose method and path pattern fit renders its
 * own sentence ("Find contacts in HubSpot where lifecycle stage is lead").
 * Anything the catalog does not know still gets a sentence built from the
 * path's resource, the query's filter and its limit -- and a POST to a
 * ".../search" reads as a search, a path ending in an id as one record.
 */
export function describeProxyTarget(config: Config, app: string, ctx: DescribeContext = {}, provider?: string | null): string {
  const operations = ctx.operations ?? BUNDLED_OPERATIONS_AS_ENABLED;
  const match = matchOperation(config, operations, provider ?? null);
  if (match) return renderSentence(match, config, app, (value) => wordsFor(value, 90));

  const method = (str(config.method) ?? "GET").toUpperCase();
  const path = str(config.path) ?? "";
  const query = asConfig(config.query);
  const verb = verbFor(method, path);
  const isRead = verb === "Read";
  if (!path) return isRead ? `Read from ${app}` : `${verb} something in ${app}`;
  const lastSegment = path.split("/").filter(Boolean).pop() ?? "";
  const targetsOne = /^\{\{/.test(lastSegment) || /^[0-9a-f-]{16,}$/i.test(lastSegment) || /^\d+$/.test(lastSegment);
  const mime = findMime(config.body);
  const subject = mime && typeof mime.subject === "string" ? `: "${wordsFor(mime.subject, 70)}"` : "";
  if (verb === "Search") return `Search ${resourceWords(path, false)} in ${app}${limitWords({ ...query, ...asConfig(config.body) })}`;
  if (targetsOne) return `${verb} one ${resourceWords(path, true)} ${isRead ? "from" : "in"} ${app}${subject}`;
  return `${verb} ${resourceWords(path, false)} ${isRead ? "from" : "in"} ${app}${filterWords(query)}${limitWords(query)}${subject}`;
}

/**
 * An app's name as a person writes it. A connection's display name is
 * already right ("HubSpot", "MYOB"); a raw integration id that stands in
 * for one ("hubspot", "google-mail") is proper-cased so a card never says
 * "Write to hubspot".
 */
export function properAppName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || /[A-Z]/.test(trimmed)) return trimmed;
  const KNOWN: Record<string, string> = { hubspot: "HubSpot", myob: "MYOB", xero: "Xero", gmail: "Gmail", "google-mail": "Gmail", "microsoft-teams": "Microsoft Teams", microsoft: "Microsoft 365", "google-sheet": "Google Sheets", "google-drive": "Google Drive", "google-calendar": "Google Calendar" };
  const known = KNOWN[trimmed.toLowerCase()];
  if (known) return known;
  return trimmed
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** The short label on a connected-app step's badge: "Read from Gmail", "Write to MYOB". */
export function connectedAppLabel(step: unknown, appNameFor: AppNameFor): string {
  const config = asConfig(asConfig(step).config);
  const app = typeof config.integration_id === "string" ? properAppName(appNameFor(config.integration_id)) : "a connected app";
  const method = (str(config.method) ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return `Read from ${app}`;
  if (method === "DELETE") return `Delete in ${app}`;
  return `Write to ${app}`;
}

const INTENT_VERB: Record<string, string> = {
  search: "Find in",
  list: "Read from",
  get: "Read from",
  download: "Download from",
  create: "Create in",
  update: "Update in",
  delete: "Delete in",
  send: "Send with",
  upload: "Upload to",
};

/** "one contact" / "a draft" / "contacts" -> the object on its own, when it is short and has no placeholder. */
function plainObject(object: string): string | null {
  const text = object.trim();
  if (!text || /[{}]/.test(text) || text.length > 24) return null;
  return text;
}

/**
 * The verb on a step's eyebrow: what KIND of thing this step is, in the
 * family's own words. A connected-app call says what it does to which app,
 * from the catalog row it matches ("Find in HubSpot", "Create a draft in
 * Gmail", "Read from MYOB") -- never "Write to hubspot" for a search that
 * happens to be a POST. Every other step is its palette label ("Keep only
 * some", "Send an email"), which the caller passes as `typeLabel` so the
 * palette, the card and the drawer say one thing.
 */
export function stepVerb(step: unknown, appNameFor: AppNameFor, ctx: DescribeContext = {}, typeLabel?: (type: string) => string): string {
  const s = asConfig(step);
  const type = typeof s.type === "string" ? s.type : "";
  const config = asConfig(s.config);
  if (type === "nango_proxy") {
    const integrationId = typeof config.integration_id === "string" ? config.integration_id : null;
    const app = integrationId ? properAppName(appNameFor(integrationId)) : "a connected app";
    const provider = integrationId && ctx.providerFor ? ctx.providerFor(integrationId) : null;
    const match = matchOperation(config, ctx.operations ?? BUNDLED_OPERATIONS_AS_ENABLED, provider ?? null);
    if (match) {
      const intent = match.operation.intent;
      const object = plainObject(match.operation.object);
      if ((intent === "create" || intent === "send" || intent === "upload") && object) {
        const verb = intent === "create" ? "Create" : intent === "send" ? "Send" : "Upload";
        return `${verb} ${object} ${intent === "upload" ? "to" : "in"} ${app}`;
      }
      return `${INTENT_VERB[intent] ?? "Use"} ${app}`;
    }
    const method = (str(config.method) ?? "GET").toUpperCase();
    const path = str(config.path) ?? "";
    if (method === "GET" || method === "HEAD") return `Read from ${app}`;
    if (method === "POST" && /\/(search|query)$/i.test(path.replace(/\/+$/, ""))) return `Find in ${app}`;
    if (method === "DELETE") return `Delete in ${app}`;
    if (method === "PUT" || method === "PATCH") return `Update in ${app}`;
    return `Write to ${app}`;
  }
  if (type === "http_request") {
    const method = (str(config.method) ?? "GET").toUpperCase();
    return method === "GET" || method === "HEAD" ? "Read a web address" : "Send to a web address";
  }
  if (typeLabel) return typeLabel(type);
  const words = fieldWords(type || "step");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function singular(plural: string): string {
  if (/ies$/.test(plural)) return plural.replace(/ies$/, "y");
  if (/(ss|sh|ch|x)es$/.test(plural)) return plural.replace(/es$/, "");
  if (/s$/.test(plural) && !/ss$/.test(plural)) return plural.replace(/s$/, "");
  return plural;
}

/**
 * What one record from this step is called, for a result line: "13
 * invoices", not "200 -- 13 records back". The noun comes from the catalog
 * row the step matches ("invoices", "contacts", "messages"); a step no row
 * knows reads its path's resource; anything else is ["record", "records"].
 */
export function resultNoun(step: unknown, ctx: DescribeContext = {}): [singular: string, plural: string] {
  const fallback: [string, string] = ["record", "records"];
  const s = asConfig(step);
  const config = asConfig(s.config);
  if (s.type === "for_each") return resultNoun(config.step, ctx);
  if (s.type !== "nango_proxy") return fallback;
  const integrationId = typeof config.integration_id === "string" ? config.integration_id : null;
  const provider = integrationId && ctx.providerFor ? ctx.providerFor(integrationId) : null;
  const match = matchOperation(config, ctx.operations ?? BUNDLED_OPERATIONS_AS_ENABLED, provider ?? null);
  let words = match ? match.operation.object.replace(/\{[^}]*\}/g, "").replace(/^(one|a|an|the|every|all)\s+/i, "").trim().toLowerCase() : "";
  if (!words) {
    const path = str(config.path);
    words = path ? resourceWords(path, false) : "";
  }
  // One or two plain words; anything longer ("the From, Subject and preview") is not a noun a count can take.
  if (!words || words.split(/\s+/).length > 2 || !/^[a-z][a-z\s-]*$/.test(words)) return fallback;
  const plural = /s$/.test(words) ? words : `${words}s`;
  return [singular(plural), plural];
}

// -- conditions and digests ----------------------------------------------------

export function describeCondition(condition: unknown): string | null {
  if (!condition || typeof condition !== "object") {
    return null;
  }
  const c = condition as { field?: unknown; operator?: unknown; value?: unknown };
  const field = typeof c.field === "string" ? c.field : "";
  const operator = typeof c.operator === "string" ? c.operator : "";
  if (!field || !operator || operator === "always") {
    return null;
  }
  const label = OPERATOR_LABELS[operator] ?? operator;
  // The readable name, not the raw path. "If
  // steps.aggregate_by_customer.output.groups is present" is not a sentence
  // anybody wants to read on a phone, and the whole promise of the plan is
  // that it makes sense in English.
  let readable = humaniseReferencePath(field);
  // FLOW: a step's output named by the step ("the count from “Turn the receipts into sheet rows”").
  const parts = field.split(".");
  if (parts[0] === "steps" && parts[1] && STEP_NAMES.has(parts[1])) {
    const rest = parts.slice(2).filter((p) => p !== "output" && p !== "body" && p !== "result" && !/^\d+$/.test(p));
    readable = `the ${rest.length ? fieldWords(rest.join(" ")) : "result"} from “${STEP_NAMES.get(parts[1])}”`;
  }
  return operator === "exists" ? `If ${readable} is present` : `If ${readable} ${label} ${JSON.stringify(c.value)}`;
}

/**
 * The summary table inside an email, in words.
 *
 * "Send an email to cameron@workshop.example" is true of three different
 * steps that send three different things. What separates them is the digest:
 * which list it summarises, which of those records it keeps, and which
 * columns it shows. That is exactly what somebody means when they ask how to
 * "put only the records matching X into one email", so it belongs on the
 * card rather than three clicks away.
 */
export function describeDigest(digest: unknown): string {
  if (!digest || typeof digest !== "object" || Array.isArray(digest)) {
    return "";
  }
  const d = digest as { input?: unknown; items?: unknown; where?: unknown; fields?: unknown };

  // "input" is the key; "items" is the legacy spelling still sitting in
  // already-saved drafts. Reading only "items" is why this card used to say
  // the vague "a summary of the records" for every digest ever drafted.
  const listRef = d.input ?? d.items;
  const source = typeof listRef === "string" ? listRef.replace(/[{}]/g, "").trim() : "";
  const from = source.replace(/^steps\./, "").replace(/\.output\./, " -> ");

  const parts: string[] = [];
  const filter = describeCondition(d.where);
  parts.push(filter ? `a summary of ${from || "the records"} ${filter.replace(/^If /, "where ")}` : `a summary of ${from || "the records"}`);

  const fields = Array.isArray(d.fields) ? d.fields : [];
  const labels = fields
    .map((f) => (f && typeof f === "object" ? (f as Record<string, unknown>).label : null))
    .filter((l): l is string => typeof l === "string" && l.trim().length > 0);
  if (labels.length > 0) {
    parts.push(`showing ${labels.join(", ")}`);
  }

  return `, with ${parts.join(", ")}`;
}

/**
 * "Send again?" in words, for a step whose condition is edge-triggered
 * ("repeat"), or null for one that runs every time its condition holds.
 */
export function describeRepeat(step: unknown): string | null {
  if (!step || typeof step !== "object") return null;
  const s = step as { repeat?: unknown };
  if (s.repeat === "until_clear") return "once, then waits until it clears";
  if (s.repeat === "once_a_day") return "at most once a day";
  return null;
}

/**
 * Whether a step SENDS something a person receives -- an email, a chat
 * message, a write to a connected app or a web address -- so "repeat" is
 * worded "Send again?" / "Already sent". Anything else reads "Run again?" /
 * "Already done".
 */
export function stepSends(step: unknown): boolean {
  if (!step || typeof step !== "object") return false;
  const s = step as { type?: unknown; config?: unknown };
  if (s.type === "send_email" || s.type === "send_message" || s.type === "create_document") return true;
  if (s.type === "nango_proxy" || s.type === "http_request") {
    const method = String(asConfig(s.config).method ?? "GET").toUpperCase();
    return method !== "GET" && method !== "HEAD";
  }
  if (s.type === "app_call") {
    const method = asConfig(s.config).method;
    return typeof method === "string" && !isReadMethod(method);
  }
  return false;
}

/**
 * What a skipped step's record says, in words: a condition that didn't fit,
 * or a step waiting because of its "repeat" (the engine's skip reasons and
 * its "hold" word). `dryRun`: a test, which records and releases nothing, so
 * it says what a real run would do. `step` decides "sent" or "done".
 */
export function skippedStepWords(record: { reason?: unknown; hold?: unknown } | null | undefined, dryRun = false, step?: unknown): string {
  const reason = record && typeof record === "object" ? record.reason : undefined;
  const hold = record && typeof record === "object" ? record.hold : undefined;
  const sends = stepSends(step);
  const done = sends ? "sent" : "done";
  const act = sends ? "sending" : "running";
  if (reason === "waiting_until_clear") {
    return dryRun ? `A real run would skip this: it was already ${done}, and waits until its condition clears before ${act} again.` : `Already ${done}; waiting until this clears before ${act} again.`;
  }
  if (reason === "waiting_until_tomorrow") {
    return dryRun ? `A real run would skip this: it was already ${done} today, and ${sends ? "sends" : "runs"} at most once a day.` : `Already ${done} today; it ${sends ? "sends" : "runs"} at most once a day.`;
  }
  if (hold === "cleared") return `Skipped: its condition didn't fit. It has cleared, so it ${sends ? "sends" : "runs"} again the next time it holds.`;
  if (hold === "would_clear") return `Skipped: its condition didn't fit. A real run would count that as cleared and ${sends ? "send" : "run"} again the next time it holds.`;
  return "Skipped: its condition didn't fit.";
}

/** What a step that ran did to its "repeat", in a sentence, or null: "It now waits until this clears before sending again." */
export function heldStepWords(step: unknown, record: { hold?: unknown } | null | undefined): string | null {
  const hold = record && typeof record === "object" ? record.hold : undefined;
  const daily = Boolean(step && typeof step === "object" && (step as { repeat?: unknown }).repeat === "once_a_day");
  const verb = stepSends(step) ? "send" : "run";
  if (hold === "set") return daily ? `It won't ${verb} again today.` : `It now waits until this clears before ${verb === "send" ? "sending" : "running"} again.`;
  if (hold === "would_set") return daily ? `A real run would then not ${verb} again today.` : `A real run would then wait until this clears before ${verb === "send" ? "sending" : "running"} again.`;
  if (hold === "released") return "It failed, so the next run will try again.";
  return null;
}

/**
 * Whether this step runs every time, said on the card.
 *
 * Three emails in a row that all read "Send an email to..." look like three
 * bands of a rule and are in fact three unconditional sends -- which is what
 * a real workflow turned out to be doing, to three different addresses, for
 * every customer. "Always run" was true and correct and hidden behind an
 * expand, which is the same as not being there.
 */
export function stepAlwaysRuns(step: unknown): boolean {
  if (!step || typeof step !== "object") return true;
  const condition = (step as { condition?: unknown }).condition;
  return describeCondition(condition) === null;
}

// -- the step itself -----------------------------------------------------------

/** `condition: false` leaves out the "If ..." lead, for a card that shows its condition as a chip of its own. */
export interface DescribeOptions {
  condition?: boolean;
}

export function describeStep(step: unknown, appNameFor: AppNameFor, ctx: DescribeContext = {}, options: DescribeOptions = {}): string {
  if (!step || typeof step !== "object") {
    return "Do something";
  }
  const s = step as { type?: unknown; config?: unknown; condition?: unknown };
  const type = typeof s.type === "string" ? s.type : "unknown";
  const config = asConfig(s.config);

  let action: string;
  switch (type) {
    case "app_call": {
      action = describeAppCall(config, ctx);
      break;
    }
    case "nango_proxy": {
      const app = typeof config.integration_id === "string" ? appNameFor(config.integration_id) : "a connected app";
      const provider = typeof config.integration_id === "string" && ctx.providerFor ? ctx.providerFor(config.integration_id) : null;
      action = describeProxyTarget(config, app, ctx, provider);
      break;
    }
    case "nango_sync": {
      const app = typeof config.integration_id === "string" ? appNameFor(config.integration_id) : "a connected app";
      action = `Read data from ${app}`;
      break;
    }
    case "llm_generate": {
      // The first sentence of the prompt is the instruction; the data it
      // pastes in comes after. "Ask AI to write something" said neither.
      const prompt = str(config.prompt);
      let firstLine = prompt ? prompt.split(/\n|(?<=[.!?])\s/)[0].trim() : "";
      // FLOW: a prompt that opens with its data fence ("=== RECEIPT START ===") or a reference says nothing; the
      // instruction is then the system prompt's first sentence ("You read the words on one receipt photo.").
      if (!firstLine || /^(=+|\{\{|-{3,}|START\b)/.test(firstLine)) {
        const system = str(config.system_prompt);
        firstLine = system ? system.split(/\n|(?<=[.!?])\s/)[0].trim().replace(/^You\s+/i, "") : "";
      }
      action = firstLine ? `Ask AI: ${wordsFor(firstLine, 100)}` : "Ask AI to write something";
      break;
    }
    case "http_request": {
      const url = typeof config.url === "string" ? config.url : "a web address";
      action = `Send a request to ${url}`;
      break;
    }
    case "browser_render": {
      const url = typeof config.url === "string" && config.url.trim() ? config.url : "a website";
      const selectors = Array.isArray(config.selectors) ? config.selectors.filter((x): x is string => typeof x === "string") : [];
      if (config.action === "scrape") action = `Read ${selectors.length ? selectors.slice(0, 3).join(", ") : "parts of the page"} on ${url}`;
      else if (config.action === "links") action = `List the links on ${url}${config.internal_only === true ? " (this site only)" : ""}`;
      else if (config.action === "screenshot") action = `Take a picture of ${url}`;
      else if (typeof config.extract === "string" && config.extract.trim()) action = `Read ${url} and pull out: ${config.extract.trim().slice(0, 120)}`;
      else action = `Read ${url}`;
      break;
    }
    case "web_find": {
      const text = typeof config.text === "string" && config.text.trim() ? config.text.trim() : "";
      const topics = Array.isArray(config.topics) ? config.topics.filter((t): t is string => typeof t === "string") : [];
      const days = typeof config.since_days === "number" ? config.since_days : 7;
      const where = topics.length ? ` in ${topics.map((t) => t.replace(/_/g, " ")).join(", ")}` : "";
      const when = days === 1 ? "from the last day" : `from the last ${days} days`;
      action = text ? `Find "${wordsFor(text, 80)}" on the web${where}, ${when}` : `Find the newest and most popular on the web${where}, ${when}`;
      break;
    }
    case "read_file": {
      // What it reads and what comes out (read-file-step.ts holds the words for each app).
      const app = config.app === "microsoft" ? "microsoft" : "google";
      const file = str(config.file);
      const which = !file ? "a file" : /\{\{\s*loop\.item/.test(file) ? "each file" : file.includes("{{") ? "the file from an earlier step" : "a chosen file";
      const columns = Array.isArray(config.columns) ? config.columns.filter((c): c is string => typeof c === "string") : [];
      const shown = columns.slice(0, 4).map((c) => fieldWords(c));
      const list = shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}${columns.length > shown.length ? ` and ${columns.length - shown.length} more` : ""}`;
      const what = config.output === "rows" ? (list ? `, as rows of ${list}` : ", as rows") : ", as text";
      action = `Read ${which} in ${READ_FILE_PLACE[app]}${what}`;
      break;
    }
    case "create_document": {
      // One sentence for what it makes, where (document-step.ts holds the words for each app).
      const app = config.app === "microsoft" ? "microsoft" : "google";
      const rawTitle = str(config.title);
      const title = rawTitle ? `"${wordsFor(rawTitle, 70)}"` : "";
      const folder = str(config.folder);
      const where = folder && folder.startsWith("/") ? ` in ${DOCUMENT_PLACE[app]}'s ${wordsFor(folder, 40)} folder` : folder ? ` in a chosen ${DOCUMENT_PLACE[app]} folder` : ` in ${DOCUMENT_PLACE[app]}`;
      if (config.format === "csv" && config.mode === "append") {
        // Which file, in words: a path's own name, else "a chosen CSV file".
        const target = str(config.target) ?? "";
        const file = target.startsWith("/") ? `"${wordsFor(target.split("/").filter(Boolean).pop() ?? target, 60)}"` : target.includes("{{") ? "the CSV file from an earlier step" : target ? "a chosen CSV file" : "a CSV file (still to be picked)";
        const dedupe = str(config.dedupe_column) ?? "";
        action = `Add the rows${typeof config.rows === "string" ? ` from ${listWords(config.rows)}` : ""} to ${file} in ${DOCUMENT_PLACE[app]}${dedupe ? `, skipping any whose ${fieldWords(dedupe)} is already there` : ""}`.replace(/\s+/g, " ");
        break;
      }
      if (config.format === "csv") {
        action = `Save a CSV file ${title}${where}${typeof config.rows === "string" ? ` from ${listWords(config.rows)}` : ""}`.replace(/\s+/g, " ");
        break;
      }
      const pdf = config.also_pdf === true ? ", with a PDF of it" : "";
      const names = (list: string[]) => {
        const shown = list.slice(0, 4).map((n) => fieldWords(n));
        const rest = list.length - shown.length;
        return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}${rest > 0 ? ` and ${rest} more` : ""}`;
      };
      if (str(config.template)) {
        const keys = config.replacements && typeof config.replacements === "object" && !Array.isArray(config.replacements) ? Object.keys(config.replacements as object).map((k) => k.replace(/^\W+|\W+$/g, "")) : [];
        const draft = draftTemplateKey(config.template) !== null;
        action = `Make a Google Doc ${title}${where} from ${draft ? "a template still to be created" : "a template"}${keys.length ? `, filling in ${names(keys)}` : ""}${pdf}`.replace(/\s+/g, " ");
      } else {
        action = `Create a ${DOCUMENT_KIND[app]} ${title}${where}${pdf}`.replace(/\s+/g, " ");
      }
      break;
    }
    case "windmill_flow":
      action = "Run another automation";
      break;
    case "send_email": {
      const to = typeof config.to === "string" ? config.to : "someone";
      // What the email will CONTAIN, not just who it goes to. Three steps
      // reading "Send an email to cameron@..." are indistinguishable on the
      // page and do completely different things -- and the summary inside
      // is where "only the customers over 30 days" actually lives, so
      // hiding it is hiding the answer to the question people ask.
      // Through the Mail block, the sender says whose name it goes out under (never an address the step chose).
      const from = config.sender === "owner" ? " from the plan owner's own mailbox" : config.sender === "company" ? " from the company's email address" : "";
      action = `Send an email to ${to}${from}${describeDigest(config.digest)}`;
      break;
    }
    case "custom_script":
      action = typeof config.description === "string" && config.description.trim() ? config.description.trim() : "Run a custom action";
      break;
    case "filter": {
      const cond = (config.condition && typeof config.condition === "object" ? config.condition : {}) as {
        field?: unknown;
        operator?: unknown;
        value?: unknown;
      };
      const field = typeof cond.field === "string" ? cond.field : "";
      const operator = typeof cond.operator === "string" ? cond.operator : "";
      if (field && operator) {
        const label = OPERATOR_LABELS[operator] ?? operator;
        action = operator === "exists" ? `Keep only items where ${field} ${label}` : `Keep only items where ${field} ${label} ${JSON.stringify(cond.value)}`;
      } else {
        action = "Keep only some of the data, based on a condition";
      }
      break;
    }
    case "map": {
      const field = str(config.field);
      // "as_rows": every record as one spreadsheet row, its columns in order.
      const columns = Array.isArray(config.as_rows) ? config.as_rows.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim()) : [];
      const rowWords = columns.length ? `spreadsheet rows (${columns.slice(0, 4).map((c) => fieldWords(c)).join(", ")}${columns.length > 4 ? ` and ${columns.length - 4} more` : ""})` : "";
      if (config.flatten === true) {
        action = field ? `Put every ${fieldWords(field)} from ${listWords(config.input)} into one list` : `Make ${listWords(config.input)} into one list`;
        // "keep": each row carries a field of the item it came from.
        const kept = config.keep && typeof config.keep === "object" && !Array.isArray(config.keep) ? Object.keys(config.keep as Record<string, unknown>).filter(Boolean) : [];
        if (kept.length) action += `, each with its ${kept.slice(0, 3).map((k) => fieldWords(k)).join(", ")}${kept.length > 3 ? ` and ${kept.length - 3} more` : ""}`;
        if (rowWords) action += `, as ${rowWords}`;
        break;
      }
      if (rowWords) {
        action = `Turn ${listWords(config.input)} into ${rowWords}`;
        break;
      }
      action = field ? `Pull out ${fieldWords(field)} from each of ${listWords(config.input)}` : "Reshape the data";
      break;
    }
    case "sort": {
      const by = typeof config.by === "string" ? config.by.replace(/_/g, " ") : "a field";
      const desc = config.order === "desc";
      const limit = typeof config.limit === "number" ? config.limit : null;
      action = limit ? `Keep the ${limit} ${desc ? "highest" : "lowest"} by ${by}` : `Sort by ${by}, ${desc ? "highest" : "lowest"} first`;
      break;
    }
    case "lookup": {
      const as = typeof config.as === "string" ? config.as.replace(/_/g, " ") : "the matching record";
      action = `Put each item's ${as} on it from another list`;
      break;
    }
    case "send_message": {
      const title = str(config.title);
      const text = str(config.text);
      const gist = title ?? (text ? wordsFor(text, 60) : null);
      action = gist ? `Post in the connected Teams chat: "${gist}"` : "Post a message in the connected Teams chat";
      break;
    }
    case "ask_assistant": {
      const instruction = str(config.instruction);
      const firstLine = instruction ? instruction.split(/\n|(?<=[.!?])\s/)[0].trim() : "";
      const fields = Array.isArray(config.fields)
        ? config.fields.map((f) => (f && typeof f === "object" ? (f as { name?: unknown }).name : null)).filter((n): n is string => typeof n === "string")
        : [];
      const filling = fields.length > 0 ? ` and fill in ${fields.slice(0, 4).join(", ")}${fields.length > 4 ? ` and ${fields.length - 4} more` : ""}` : "";
      action = firstLine ? `Ask the assistant: ${wordsFor(firstLine, 90)}${filling}` : `Ask the assistant${filling}`;
      break;
    }
    case "await_approval": {
      const prompt = typeof config.prompt === "string" && config.prompt.trim() ? config.prompt.trim() : null;
      action = prompt ? `Wait for someone to approve: "${prompt.length > 80 ? `${prompt.slice(0, 77)}...` : prompt}"` : "Wait for someone to approve before carrying on";
      break;
    }
    case "group_by": {
      const field = str(config.field);
      action = field ? `Group ${listWords(config.input)} by ${fieldWords(field)}` : "Group the data together";
      break;
    }
    case "count":
      action = config.input ? `Count ${listWords(config.input)}` : "Count the items";
      break;
    case "for_each":
      action = `For each of ${listWords(config.input)}: ${describeStep(config.step, appNameFor, ctx)}`;
      break;
    case "derive": {
      // Says WHAT each computed field means, not that a "derive step" ran.
      // "Work out days overdue" is the sentence someone can agree or
      // disagree with; "derive: 3 fields" is not.
      const fields = Array.isArray(config.fields) ? config.fields : [];
      const parts = fields.map((raw) => {
        const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const name = typeof f.name === "string" ? f.name.replace(/_/g, " ") : "a value";
        if (typeof f.days_since === "string") return `${name} (days since ${f.days_since})`;
        if (typeof f.days_until === "string") return `${name} (days until ${f.days_until})`;
        if (Array.isArray(f.sum_of)) return `${name} (${f.sum_of.join(" + ")})`;
        if (Array.isArray(f.subtract)) return `${name} (${f.subtract.join(" minus ")})`;
        return name;
      });
      action = parts.length > 0 ? `Work out ${parts.join(", ")} for each record` : "Work out some values for each record";
      break;
    }
    case "aggregate": {
      const measures = Array.isArray(config.measures) ? config.measures : [];
      const parts = measures.map((raw) => {
        const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const name = typeof m.name === "string" ? m.name.replace(/_/g, " ") : "a total";
        if (m.count) return `${name} (how many)`;
        for (const [op, word] of [["sum", "total"], ["max", "highest"], ["min", "lowest"], ["avg", "average"]] as const) {
          if (typeof m[op] === "string") return `${name} (${word} ${String(m[op])})`;
        }
        return name;
      });
      const grouped = typeof config.group_by === "string" ? ` for each ${config.group_by.replace(/_/g, " ")}` : " across everything";
      action = parts.length > 0 ? `Add up ${parts.join(", ")}${grouped}` : `Add up the numbers${grouped}`;
      break;
    }
    case "route": {
      const rules = Array.isArray(config.rules) ? config.rules : [];
      const parts = rules.map((raw, i) => {
        const r = (raw && typeof raw === "object" ? raw : {}) as { label?: unknown; when?: unknown; step?: unknown };
        const label = typeof r.label === "string" && r.label.trim() ? r.label.trim() : describeCondition(r.when) || `Rule ${i + 1}`;
        return `${label}: ${describeStep(r.step, appNameFor, ctx)}`;
      });
      action = parts.length > 0 ? `For each record, the first rule that fits. ${parts.join("; ")}` : "Apply rules to each record (not set up yet)";
      break;
    }
    case "branch": {
      const branches = Array.isArray(config.branches) ? config.branches : [];
      const defaultSteps = Array.isArray(config.default_steps) ? config.default_steps : [];
      const parts = branches.map((branch, i) => {
        const b = (branch && typeof branch === "object" ? branch : {}) as { label?: unknown; condition?: unknown; steps?: unknown };
        const label = typeof b.label === "string" && b.label.trim() ? b.label.trim() : describeCondition(b.condition) || `Branch ${i + 1}`;
        const stepCount = Array.isArray(b.steps) ? b.steps.length : 0;
        return `${label} (${stepCount} action${stepCount === 1 ? "" : "s"})`;
      });
      if (defaultSteps.length > 0) {
        parts.push(`otherwise (${defaultSteps.length} action${defaultSteps.length === 1 ? "" : "s"})`);
      }
      action = parts.length > 0 ? `Branch: ${parts.join(" / ")}` : "Branch (not configured yet)";
      break;
    }
    default:
      action = `Run "${type}"`;
  }

  const conditionLabel = options.condition === false ? null : describeCondition(s.condition);
  // "If Verdict starts with "ALERT": Post a message to Teams; once, then waits until it clears".
  const repeatLabel = conditionLabel ? describeRepeat(step) : null;
  // "Only retry when the app says it's busy" is part of what the step does: it never sends twice.
  const busy = retriesOnlyWhenBusy(s as { retry_policy?: unknown }) ? `; ${BUSY_RETRY_WORDS}` : "";
  return conditionLabel ? `${conditionLabel}: ${action}${repeatLabel ? `; ${repeatLabel}` : ""}${busy}` : `${action}${busy}`;
}

/** What a step with "only_when_busy" adds to its card. */
export const BUSY_RETRY_WORDS = "tried again only when the app says it's busy";

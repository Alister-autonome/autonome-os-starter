/**
 * "Make a document" (`create_document`): the step's closed lists, limits and
 * rules, in ONE module with no imports, so the validator
 * (workflow-schema.ts), the engine (src/engine/steps/documents.ts), the app
 * that makes the document (document-create.ts), the drawer and the checks
 * read the same thing (CLAUDE.md "one helper, not a copy").
 *
 * The step makes a REAL document in the company's own connected app -- a
 * Google Doc in Drive, or a Word document in OneDrive or SharePoint -- where
 * people edit and share it. It never renders a file of its own anywhere
 * else.
 *
 * Config:
 *   {
 *     "app": "google" | "microsoft",
 *     "integration_id": "...", "connection_id": "...",   // the company's connection, resolved like any connected-app step
 *     "title": "Weekly update {{ today_start_date }}",    // one line
 *     "content": "{{ steps.write.output.text }}",         // the body, in Markdown
 *     -- or, Google only --
 *     "template": "<a Google Docs file id or link>",
 *     "replacements": { "client_name": "{{ inputs.client }}" },   // fills [[client_name]]
 *     "folder": "<Drive folder id or link>" | "/Reports/2026" | "<OneDrive folder item id>",
 *     "drive_id": "<a SharePoint or OneDrive drive id>",   // Microsoft only, optional
 *     "also_pdf": true
 *   }
 *   -- or a CSV file (format "csv") --
 *   {
 *     "app": ..., "integration_id": ..., "connection_id": ..., "title": "Contacts {{ today_start_date }}",
 *     "format": "csv",
 *     "rows": "{{ steps.collect.output.items }}" | [ { "name": "...", ... } ],
 *     "columns": ["name", "company", "email", "phone"],   // optional; else every key, first seen first
 *     "folder": ..., "drive_id": ...
 *   }
 *   -- or rows ADDED to a CSV file that exists (format "csv", mode "append") --
 *   {
 *     "app": ..., "integration_id": ..., "connection_id": ...,
 *     "format": "csv", "mode": "append",
 *     "target": "<a Drive file's id or link>" | "/Contacts/contacts.csv" | "<a OneDrive item id>",
 *     "drive_id": ...,                                   // Microsoft only, optional
 *     "rows": "{{ steps.flat.output.items }}",
 *     "columns": [...],                                  // optional
 *     "dedupe_column": "email"                           // optional: skip a row whose email is already there
 *   }
 *
 * Output: { document_id, url, title, app, pdf_url?, pdf_note? } (and
 * format, rows -- a count -- for a CSV; and mode "append", appended,
 * skipped_duplicates, rows_total, written, columns_added?, note? for an
 * append).
 *
 * A CSV is saved AS a CSV ("text/csv", never converted to a Google Sheet;
 * "<title>.csv" in OneDrive), built by csv.ts: RFC 4180 quoting, a UTF-8
 * byte-order mark for Excel, and a cell that starts like a formula
 * (= + - @, a tab or a CR) prefixed with ' so no spreadsheet runs it.
 *
 * The step only FILLS templates or makes plain documents. A template a plan
 * needs and the person doesn't have is written by the DRAFTER (or the
 * single-step editor) as a draft: `document_templates` in its answer, and
 * the reserved token "draft-template:<key>" in the step's "template". The
 * token runs nowhere: the drafter's own checks accept it, every save refuses
 * it with DRAFT_TEMPLATE_SENTENCE, the engine refuses it too, and the page's
 * Template card creates the real file (workflows/templates/create) and puts
 * its id in the token's place (replaceDraftTemplate) before saving.
 *
 * PLACEHOLDERS ARE [[name]], never {{ name }}. Every `{{ }}` in a
 * templatable field (content, title, an Ask AI step's prompt) is a reference
 * the engine fills in, and one it can't find fails the step -- so a template
 * written as "Dear {{client_name}}" could never be made by a plan, and a
 * prompt asking for "{{client_name}}" placeholders would fail before the
 * model saw it. "[[client_name]]" means nothing to the engine, survives the
 * Markdown reader as text, and is what the drafter, the drawer, describeStep
 * and the fill all use (one pattern, PLACEHOLDER_RE, below). A replacement's
 * key is a placeholder's name ("client_name", meaning [[client_name]]) or,
 * for a template somebody wrote by hand in another style, the exact text to
 * replace ("{{client_name}}", "<<Client>>"): keys are never filled in by the
 * engine, so either is safe there.
 */

export const DOCUMENT_APPS = ["google", "microsoft"] as const;
export type DocumentApp = (typeof DOCUMENT_APPS)[number];

/** What each app's document is called, for a person. */
export const DOCUMENT_KIND: Record<DocumentApp, string> = { google: "Google Doc", microsoft: "Word document" };

/** What a step makes: a document (the default) or a CSV file. */
export const DOCUMENT_FORMATS = ["document", "csv"] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];
/** The most rows and columns a CSV takes from a plan (csv.ts holds the same numbers for the writer). */
export const MAX_CSV_STEP_ROWS = 10_000;
export const MAX_CSV_STEP_COLUMNS = 50;
export const MAX_CSV_COLUMN_NAME_CHARS = 100;

/** Whether a config asks for a CSV. */
export function isCsvConfig(config: unknown): boolean {
  return isRecord(config) && config.format === "csv";
}

/** What a CSV step does: make a new file (the default) or add rows to one that exists. */
export const CSV_MODES = ["create", "append"] as const;
export type CsvMode = (typeof CSV_MODES)[number];

/** Whether a config ADDS rows to a CSV that exists (format "csv", mode "append"). */
export function isCsvAppendConfig(config: unknown): boolean {
  return isRecord(config) && config.format === "csv" && config.mode === "append";
}

/**
 * The biggest CSV a plan adds rows to, by the size its app declares (checked
 * before a byte is downloaded) and again as it arrives: 5 MB is tens of
 * thousands of contact rows, past the row cap anyway.
 */
export const MAX_CSV_APPEND_BYTES = 5 * 1024 * 1024;
/** The longest path to a OneDrive CSV a plan names ("/Contacts/contacts.csv"). */
export const MAX_CSV_TARGET_PATH_CHARS = 300;

/**
 * Where a CSV to add to is, from what the step says: a Google Drive file id
 * (a link read down to its id), or on Microsoft a path from the drive's top
 * ending in ".csv" ("/Contacts/contacts.csv", the same rules as a folder
 * path) or an item id. Null when it is neither.
 */
export function csvTargetFrom(app: unknown, value: unknown): { kind: "google"; id: string } | { kind: "path"; path: string } | { kind: "item"; id: string } | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (app === "google") {
    const id = googleFileIdFrom(text);
    return id ? { kind: "google", id } : null;
  }
  if (app !== "microsoft") return null;
  if (text.startsWith("/")) {
    if (text.length > MAX_CSV_TARGET_PATH_CHARS) return null;
    const path = microsoftFolderPath(text);
    if (path === null || path === "/" || !/\.csv$/i.test(path)) return null;
    return { kind: "path", path };
  }
  return MICROSOFT_ITEM_ID_RE.test(text) ? { kind: "item", id: text } : null;
}
/** Where it lands, for a person. */
export const DOCUMENT_PLACE: Record<DocumentApp, string> = { google: "Google Drive", microsoft: "OneDrive" };

/**
 * The connection families (rule 11: a connection's `provider` is its family)
 * each app's documents go through. Google Docs are made through the Drive
 * API; Word documents through Microsoft Graph's drive endpoints, which a
 * OneDrive, a SharePoint or a general Microsoft 365 connection all reach.
 */
export const DOCUMENT_APP_FAMILIES: Record<DocumentApp, readonly string[]> = {
  google: ["google-drive"],
  microsoft: ["one-drive", "sharepoint-online", "microsoft"],
};

/** Every family a document step may go through. */
export const DOCUMENT_FAMILIES: readonly string[] = [...DOCUMENT_APP_FAMILIES.google, ...DOCUMENT_APP_FAMILIES.microsoft];

/** Which app a connection family makes documents in, or null. */
export function documentAppForFamily(family: string | null | undefined): DocumentApp | null {
  const f = (family ?? "").trim().toLowerCase();
  for (const app of DOCUMENT_APPS) if (DOCUMENT_APP_FAMILIES[app].includes(f)) return app;
  return null;
}

export const MAX_DOCUMENT_TITLE_CHARS = 200;
/** 200,000 characters: a long report, and well inside what either app accepts in one upload. */
export const MAX_DOCUMENT_CONTENT_CHARS = 200_000;
export const MAX_DOCUMENT_REPLACEMENTS = 50;
export const MAX_REPLACEMENT_KEY_CHARS = 100;
export const MAX_REPLACEMENT_VALUE_CHARS = 5_000;
export const MAX_FOLDER_PATH_CHARS = 300;
export const MAX_FOLDER_PATH_SEGMENTS = 10;
/** The longest file name a Word document is given (the title, made safe for a file name). */
export const MAX_DOCUMENT_FILE_NAME_CHARS = 120;

/** A Google Drive file or folder id. */
export const GOOGLE_FILE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
/** A OneDrive or SharePoint item id ("01BYE5RZ...", or "0123ABC!1234" on a personal drive). */
export const MICROSOFT_ITEM_ID_RE = /^[A-Za-z0-9!_-]{10,200}$/;
/** A drive id ("b!..." on SharePoint). */
export const MICROSOFT_DRIVE_ID_RE = /^[A-Za-z0-9!_-]{10,200}$/;

/** A placeholder in a template: [[name]], a letter then letters, digits or underscores (spaces inside the brackets allowed). */
export const PLACEHOLDER_RE = /\[\[\s*([A-Za-z][A-Za-z0-9_]{0,59})\s*\]\]/g;
const PLACEHOLDER_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
/** What a made template's title starts with. */
export const TEMPLATE_TITLE_PREFIX = "Template \u2013 ";
/** The most placeholders one template may carry (and so the most a fill may name). */
export const MAX_TEMPLATE_PLACEHOLDERS = 50;

/** How a placeholder called `name` is written in a document. */
export function placeholderText(name: string): string {
  return `[[${name}]]`;
}

/** Every placeholder name in some text, once each, in the order they first appear. */
export function findPlaceholders(text: string | null | undefined): string[] {
  if (!text) return [];
  const names: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER_RE)) {
    if (!names.includes(m[1])) names.push(m[1]);
    if (names.length >= MAX_TEMPLATE_PLACEHOLDERS * 2) break;
  }
  return names;
}

/**
 * The text a replacement's key replaces: a bare name ("client_name") is the
 * placeholder [[client_name]]; anything else is matched exactly as written
 * (a hand-made template's own style, "{{client_name}}" or "<<Client>>").
 */
export function replacementTarget(key: string): string {
  const k = key.trim();
  return PLACEHOLDER_NAME_RE.test(k) ? placeholderText(k) : k;
}

/** Characters neither OneDrive nor a file system takes in a name, and the separators. */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_NAME_CHARS = /["*:<>?/\\|#%\x00-\x1f\x7f]/;
// eslint-disable-next-line no-control-regex
const FORBIDDEN_NAME_CHARS_GLOBAL = /["*:<>?/\\|#%\x00-\x1f\x7f]/g;

/** A whole number with thousands separators, written out (no locale API: this module runs in the engine too). */
export function withCommas(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const hasTemplate = (value: unknown): boolean => typeof value === "string" && value.includes("{{");

/**
 * A Google file id from what a person may paste: the id itself, or a Docs,
 * Drive or folder link ("https://docs.google.com/document/d/<id>/edit",
 * "https://drive.google.com/drive/folders/<id>", "...open?id=<id>"). Null
 * when it is neither.
 */
export function googleFileIdFrom(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (GOOGLE_FILE_ID_RE.test(text)) return text;
  const m = /^https:\/\/(?:docs|drive)\.google\.com\/(?:[a-z]+\/)*(?:d|folders)\/([A-Za-z0-9_-]{10,200})(?:[/?#].*)?$/.exec(text) ?? /^https:\/\/(?:docs|drive)\.google\.com\/[^?#]*\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,200})(?:[&#].*)?$/.exec(text);
  return m ? m[1] : null;
}

/** A OneDrive folder path, normalised ("/Reports/2026"), or null when it isn't one a plan may write into. */
export function microsoftFolderPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text.startsWith("/") || text.length > MAX_FOLDER_PATH_CHARS) return null;
  const segments = text.split("/").slice(1);
  if (segments.length === 1 && segments[0] === "") return "/";
  if (segments.length > MAX_FOLDER_PATH_SEGMENTS) return null;
  const clean: string[] = [];
  for (const raw of segments) {
    const segment = raw.trim();
    if (!segment || segment === "." || segment === ".." || segment.includes("..") || FORBIDDEN_NAME_CHARS.test(segment) || segment.length > 100) return null;
    clean.push(segment);
  }
  return `/${clean.join("/")}`;
}

/** Where a Microsoft folder points: a path from the drive's root, or a folder's item id. */
export type MicrosoftFolder = { kind: "path"; path: string } | { kind: "item"; id: string };

export function microsoftFolderFrom(value: unknown): MicrosoftFolder | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.startsWith("/")) {
    const path = microsoftFolderPath(text);
    return path === null ? null : { kind: "path", path };
  }
  return MICROSOFT_ITEM_ID_RE.test(text) ? { kind: "item", id: text } : null;
}

/** The title made safe as a file name: no separators or characters a drive refuses, no ".." , not blank. */
export function documentFileName(title: string): string {
  const cleaned = title
    .replace(FORBIDDEN_NAME_CHARS_GLOBAL, "-")
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .trim()
    .replace(/^[.\s-]+|[.\s]+$/g, "")
    .slice(0, MAX_DOCUMENT_FILE_NAME_CHARS)
    .trim()
    .replace(/[.\s]+$/g, "");
  return cleaned || "Document";
}

/** A header-safe, single-line title: line breaks become spaces, surrounding space goes. */
export function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/** A made template's title: "Template – <title>", unless it already says it is a template. */
export function templateTitle(title: string): string {
  return /^template\b/i.test(title.trim()) ? title.trim() : `${TEMPLATE_TITLE_PREFIX}${title.trim()}`;
}

/**
 * The reserved, non-executable token a draft puts in "template" for a
 * template it wrote that doesn't exist yet: "draft-template:t1". Nothing
 * runs it: see documentConfigProblem and DRAFT_TEMPLATE_SENTENCE.
 */
export const DRAFT_TEMPLATE_PREFIX = "draft-template:";
const DRAFT_TEMPLATE_RE = /^draft-template:([a-z][a-z0-9_]{0,19})$/;
/** What every save says about a plan still pointing at a draft template. */
export const DRAFT_TEMPLATE_SENTENCE = "Create the template first. Press 'Create template' above the plan.";
/** Which draft template keys a check accepts: none (every save), the keys a draft carries, or any (drafting mode with nothing to compare). */
export type DraftTemplateKeys = ReadonlySet<string> | "any" | undefined;

export function draftTemplateToken(key: string): string {
  return `${DRAFT_TEMPLATE_PREFIX}${key}`;
}

/** The key in a draft-template token, or null when the value isn't one. */
export function draftTemplateKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = DRAFT_TEMPLATE_RE.exec(value.trim());
  return m ? m[1] : null;
}

function eachDocumentStep(definition: unknown, visit: (config: Record<string, unknown>) => void): void {
  const walk = (steps: unknown): void => {
    if (!Array.isArray(steps)) return;
    for (const raw of steps) {
      if (!isRecord(raw)) continue;
      const config = isRecord(raw.config) ? raw.config : null;
      if (!config) continue;
      if (raw.type === "create_document") visit(config);
      if (isRecord(config.step)) walk([config.step]);
      if (Array.isArray(config.rules)) walk(config.rules.map((r) => (isRecord(r) ? r.step : null)));
      if (Array.isArray(config.branches)) for (const b of config.branches) if (isRecord(b)) walk(b.steps);
      walk(config.default_steps);
    }
  };
  walk(isRecord(definition) ? definition.steps : undefined);
}

/** Every draft-template key a plan still points at, at any depth, once each. */
export function draftTemplateKeysIn(definition: unknown): string[] {
  const keys: string[] = [];
  eachDocumentStep(definition, (config) => {
    const key = draftTemplateKey(config.template);
    if (key !== null && !keys.includes(key)) keys.push(key);
  });
  return keys;
}

/**
 * The plan with every "draft-template:<key>" replaced by the real document
 * id, at any depth (a loop's step included). A copy; the input is left
 * alone. The page calls this after Create template or Use one I have, then
 * saves through the ordinary POST/PUT, which validates strictly.
 */
export function replaceDraftTemplate<T>(definition: T, key: string, documentId: string): T {
  const copy = JSON.parse(JSON.stringify(definition)) as T;
  eachDocumentStep(copy, (config) => {
    if (draftTemplateKey(config.template) === key) config.template = documentId;
  });
  return copy;
}

/** A template the drafter wrote for a plan: created as a real file only when a person presses Create template. */
export interface DraftDocumentTemplate {
  key: string;
  app: DocumentApp;
  /** Starts "Template – ". */
  title: string;
  folder?: string;
  /** Markdown with [[placeholders]]. */
  content: string;
  /** The placeholder names found in the content (never the model's own list). */
  placeholders: string[];
}

/** At most this many templates in one draft. */
export const MAX_DRAFT_TEMPLATES = 2;

/**
 * The drafter's (or the single-step editor's) `document_templates`, made
 * safe: at most MAX_DRAFT_TEMPLATES, a key a token can carry, Google only (a
 * plan can't fill a Word template), a one-line title starting "Template – ",
 * text within the content cap with at least one [[placeholder]] and at most
 * MAX_TEMPLATE_PLACEHOLDERS. Anything else is dropped.
 */
export function readDraftDocumentTemplates(value: unknown): DraftDocumentTemplate[] {
  if (!Array.isArray(value)) return [];
  const out: DraftDocumentTemplate[] = [];
  for (const raw of value) {
    if (out.length >= MAX_DRAFT_TEMPLATES || !isRecord(raw)) continue;
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    if (!DRAFT_TEMPLATE_RE.test(draftTemplateToken(key)) || out.some((t) => t.key === key)) continue;
    if (raw.app !== undefined && raw.app !== "google") continue;
    const title = typeof raw.title === "string" ? oneLine(raw.title).slice(0, MAX_DOCUMENT_TITLE_CHARS - TEMPLATE_TITLE_PREFIX.length) : "";
    const content = typeof raw.content === "string" ? raw.content : "";
    if (!title || !content.trim() || content.length > MAX_DOCUMENT_CONTENT_CHARS || content.includes("{{")) continue;
    const placeholders = findPlaceholders(content);
    if (placeholders.length === 0 || placeholders.length > MAX_TEMPLATE_PLACEHOLDERS) continue;
    const folder = typeof raw.folder === "string" ? googleFileIdFrom(raw.folder) : null;
    out.push({ key, app: "google", title: templateTitle(title), ...(folder ? { folder } : {}), content, placeholders });
  }
  return out;
}

/** What a config rule refused: the field and the words that follow its name ("is ...", "needs ..."). */
export interface DocumentConfigProblem {
  field: string;
  problem: string;
}

/**
 * How a config is checked:
 *  - "saved": the validator, at save. A value carrying a `{{ }}` is checked
 *    for its shape only where the shape doesn't depend on what it resolves
 *    to; the engine checks the resolved value.
 *  - "resolved": the engine, on the values a run would send.
 *  - "installing": a shared plan arriving (its template and folder didn't
 *    travel, rule 4a): a step left with neither content nor template is
 *    accepted, named to the installer, and saved switched off.
 */
export type DocumentCheckMode = "saved" | "resolved" | "installing";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function scalarText(value: unknown): string | null {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/**
 * The step's own rules, or null when its config is fine. The validator and
 * the engine both call this; their sentences differ only in how they name
 * the field (`<path>.title` at save, `create_document's "title"` in a run).
 */
export function documentConfigProblem(config: unknown, mode: DocumentCheckMode, draftTemplateKeys?: DraftTemplateKeys): DocumentConfigProblem | null {
  const c = isRecord(config) ? config : {};
  const resolved = mode === "resolved";
  const app = c.app;
  if (!(DOCUMENT_APPS as readonly unknown[]).includes(app)) {
    return { field: "app", problem: 'is "google" (a Google Doc in Google Drive) or "microsoft" (a Word document in OneDrive or SharePoint).' };
  }
  if (c.format !== undefined && c.format !== null && !(DOCUMENT_FORMATS as readonly unknown[]).includes(c.format)) {
    return { field: "format", problem: 'is "document" (a Google Doc or Word document, the default) or "csv" (a CSV file of rows).' };
  }
  if (c.format === "csv") return csvConfigProblem(c, mode);
  for (const field of ["mode", "target", "dedupe_column"] as const) {
    if (c[field] !== undefined && c[field] !== null && c[field] !== "" && !(field === "mode" && c.mode === "create")) {
      return { field, problem: 'only goes with a CSV file ("format": "csv"): adding rows to a file that exists is a CSV\'s, not a document\'s.' };
    }
  }

  // title: one line, a name a person reads.
  const title = c.title;
  if (typeof title !== "string" || !title.trim()) return { field: "title", problem: "is required -- the document's name, on one line." };
  if (!hasTemplate(title) || resolved) {
    if (!resolved && /[\r\n]/.test(title)) return { field: "title", problem: "is one line -- a document's name can't have a line break in it." };
    if (!resolved && title.length > MAX_DOCUMENT_TITLE_CHARS) return { field: "title", problem: `is ${title.length} characters; a document's name may be at most ${MAX_DOCUMENT_TITLE_CHARS}.` };
    if (resolved && !oneLine(title)) return { field: "title", problem: "came out blank, so the document would have no name. Check what it's filled in from." };
  }

  const hasContent = c.content !== undefined && c.content !== null;
  const hasTemplateId = c.template !== undefined && c.template !== null && c.template !== "";
  if (hasContent && hasTemplateId) return { field: "template", problem: 'and "content" can\'t both be set: a document is made either from text (content) or by copying a template and filling it in.' };
  if (!hasContent && !hasTemplateId) {
    if (mode === "installing") return null;
    return { field: "content", problem: 'is required -- the document\'s text, in Markdown (usually "{{ steps.<writing step>.output.text }}" from an Ask AI step). Or set "template" to copy a Google Docs template instead.' };
  }

  if (hasContent) {
    const content = scalarText(c.content);
    if (content === null) return { field: "content", problem: "must be text: the document's body, in Markdown." };
    if (!hasTemplate(content) || resolved) {
      if (content.length > MAX_DOCUMENT_CONTENT_CHARS) return { field: "content", problem: `is ${withCommas(content.length)} characters; a document made by a plan may be at most ${withCommas(MAX_DOCUMENT_CONTENT_CHARS)}.` };
      if (!content.trim()) {
        return resolved
          ? { field: "content", problem: "came out empty, so there was nothing to put in the document. Check the step it's filled in from." }
          : { field: "content", problem: "is empty -- write the document's text, or fill it in from an earlier step." };
      }
    }
    if (c.replacements !== undefined && c.replacements !== null) return { field: "replacements", problem: 'only go with "template": they fill in a template\'s placeholders. Put the values straight into "content" instead.' };
  }

  if (hasTemplateId) {
    if (app === "microsoft") {
      return { field: "template", problem: "isn't available for Word yet: filling in a Word template can't be done from a plan. Write the document's text in \"content\" instead (an Ask AI step can draft it), or use a Google Docs template." };
    }
    if (typeof c.template !== "string") return { field: "template", problem: "is the Google Docs template's id, or its link." };
    const draftKey = draftTemplateKey(c.template);
    if (draftKey !== null) {
      // A template the drafter wrote and nobody has created yet: accepted
      // only while drafting, for a key the draft actually carries.
      const accepted = draftTemplateKeys === "any" || (draftTemplateKeys instanceof Set && draftTemplateKeys.has(draftKey));
      if (!accepted || resolved) return { field: "template", problem: `isn't made yet. ${DRAFT_TEMPLATE_SENTENCE}` };
    } else if ((!hasTemplate(c.template) || resolved) && googleFileIdFrom(c.template) === null) {
      return { field: "template", problem: "is the Google Docs template's id or its link (https://docs.google.com/document/d/...). Never make one up: open the template in Google Docs and copy its link." };
    }
    const replacements = c.replacements;
    if (replacements !== undefined && replacements !== null) {
      if (!isRecord(replacements)) return { field: "replacements", problem: 'is a list of placeholders and what fills each, like { "client_name": "{{ inputs.client }}" } for [[client_name]].' };
      const entries = Object.entries(replacements);
      if (entries.length > MAX_DOCUMENT_REPLACEMENTS) return { field: "replacements", problem: `has ${entries.length} placeholders; a template may have at most ${MAX_DOCUMENT_REPLACEMENTS} filled in.` };
      for (const [key, value] of entries) {
        if (!key.trim() || key.length > MAX_REPLACEMENT_KEY_CHARS || /[\r\n]/.test(key)) {
          return { field: "replacements", problem: `has a placeholder ${JSON.stringify(key.slice(0, 40))} that isn't one line of 1 to ${MAX_REPLACEMENT_KEY_CHARS} characters.` };
        }
        const text = scalarText(value);
        if (text === null) return { field: "replacements", problem: `fills ${JSON.stringify(key)} with something that isn't text.` };
        if ((!hasTemplate(text) || resolved) && text.length > MAX_REPLACEMENT_VALUE_CHARS) {
          return { field: "replacements", problem: `fills ${JSON.stringify(key)} with ${text.length} characters; one placeholder may take at most ${withCommas(MAX_REPLACEMENT_VALUE_CHARS)}.` };
        }
      }
    }
  }

  // folder
  const folder = c.folder;
  if (folder !== undefined && folder !== null && folder !== "") {
    if (typeof folder !== "string") return { field: "folder", problem: "is a folder's id or link (Google), or a folder path like /Reports or a folder's id (Microsoft)." };
    if (!hasTemplate(folder) || resolved) {
      if (app === "google" && googleFileIdFrom(folder) === null) return { field: "folder", problem: "is a Google Drive folder's id or its link (https://drive.google.com/drive/folders/...)." };
      if (app === "microsoft" && microsoftFolderFrom(folder) === null) {
        return { field: "folder", problem: `is a folder path from the drive's top, like /Reports/2026 (no "..", no : * ? " < > | # %, at most ${MAX_FOLDER_PATH_SEGMENTS} folders deep), or a folder's id.` };
      }
    }
  }

  // drive_id
  const driveId = c.drive_id;
  if (driveId !== undefined && driveId !== null && driveId !== "") {
    if (app !== "microsoft") return { field: "drive_id", problem: "only goes with Microsoft: it picks a SharePoint or OneDrive document library. For Google, use \"folder\"." };
    if (typeof driveId !== "string" || ((!hasTemplate(driveId) || resolved) && !MICROSOFT_DRIVE_ID_RE.test(driveId.trim()))) {
      return { field: "drive_id", problem: "is a document library's drive id (it often starts with b!)." };
    }
  }

  if (c.also_pdf !== undefined && c.also_pdf !== null && typeof c.also_pdf !== "boolean") return { field: "also_pdf", problem: "is true or false -- whether to make a PDF of it too." };
  return null;
}

/**
 * Which file a run copies, and which library it writes into, are never a
 * run's INPUTS (rule 5: what a webhook or a form sends is data, and must
 * not pick a file in somebody's Drive). Checked on the config AS WRITTEN,
 * before anything is filled in -- by the validator at save and by the
 * engine before it interpolates. A templated "template" or "drive_id" may
 * only be one whole reference to an earlier step's output or the record a
 * loop is on.
 */
/**
 * A CSV's own rules (format "csv"): a title, rows (a list of records, or one
 * whole {{ }} reference that fills in as one), optional columns, the same
 * folder and library rules as a document, and nothing a document has that
 * a CSV doesn't (text, a template, a PDF).
 */
function csvConfigProblem(c: Record<string, unknown>, mode: DocumentCheckMode): DocumentConfigProblem | null {
  const resolved = mode === "resolved";
  if (c.mode !== undefined && c.mode !== null && !(CSV_MODES as readonly unknown[]).includes(c.mode)) {
    return { field: "mode", problem: 'is "create" (make a new CSV file each run, the default) or "append" (add the rows to a CSV file that already exists).' };
  }
  const appending = c.mode === "append";
  const title = c.title;
  if (appending && (title === undefined || title === null || title === "")) {
    // An append writes into a file that has its own name: no title needed.
  } else if (typeof title !== "string" || !title.trim()) return { field: "title", problem: "is required -- the CSV file's name, on one line." };
  else if (!hasTemplate(title) || resolved) {
    if (!resolved && /[\r\n]/.test(title)) return { field: "title", problem: "is one line -- a file's name can't have a line break in it." };
    if (!resolved && title.length > MAX_DOCUMENT_TITLE_CHARS) return { field: "title", problem: `is ${title.length} characters; a file's name may be at most ${MAX_DOCUMENT_TITLE_CHARS}.` };
    if (resolved && !oneLine(title)) return { field: "title", problem: "came out blank, so the file would have no name. Check what it's filled in from." };
  }
  for (const field of ["content", "template", "replacements"] as const) {
    if (c[field] !== undefined && c[field] !== null && c[field] !== "") return { field, problem: `doesn't go with a CSV: a CSV is made from "rows". Take "${field}" out, or make a document instead.` };
  }
  if (c.also_pdf === true) return { field: "also_pdf", problem: "doesn't go with a CSV: there is no PDF of a CSV file." };

  if (appending) {
    const target = c.target;
    if (target === undefined || target === null || target === "") {
      if (mode !== "installing") {
        return { field: "target", problem: c.app === "google" ? "is required -- the CSV file in Google Drive to add the rows to: its link or id." : 'is required -- the CSV file to add the rows to: its path from the drive\'s top, like "/Contacts/contacts.csv", or its item id.' };
      }
    } else {
      if (typeof target !== "string") return { field: "target", problem: "is the CSV file's link or id (Google), or its path or item id (Microsoft)." };
      if ((!hasTemplate(target) || resolved) && csvTargetFrom(c.app, target) === null) {
        return c.app === "google"
          ? { field: "target", problem: "is the Google Drive CSV file's id or its link (https://drive.google.com/file/d/...). Never make one up: open the file in Drive and copy its link." }
          : { field: "target", problem: `is the CSV file's path from the drive's top, ending in .csv, like /Contacts/contacts.csv (no "..", no : * ? " < > | # %, at most ${MAX_FOLDER_PATH_SEGMENTS} folders deep), or its item id.` };
      }
    }
    if (c.folder !== undefined && c.folder !== null && c.folder !== "") {
      return { field: "folder", problem: 'doesn\'t go with adding to a CSV: the rows go into the file named in "target", wherever it is. Take "folder" out.' };
    }
    const dedupe = c.dedupe_column;
    if (dedupe !== undefined && dedupe !== null && dedupe !== "") {
      if (typeof dedupe !== "string" || !dedupe.trim() || dedupe.length > MAX_CSV_COLUMN_NAME_CHARS || /[\r\n]/.test(dedupe) || dedupe.includes("{{")) {
        return { field: "dedupe_column", problem: `is the name of ONE column, as written (no {{ }}), one line of at most ${MAX_CSV_COLUMN_NAME_CHARS} characters, like "email": a row whose value there is already in the file is skipped.` };
      }
      if (Array.isArray(c.columns) && c.columns.length > 0 && !c.columns.some((x) => typeof x === "string" && x.trim().toLowerCase() === dedupe.trim().toLowerCase())) {
        return { field: "dedupe_column", problem: `names "${dedupe.trim()}", which isn't one of the step's "columns". Pick one of them (usually "email").` };
      }
    }
  } else {
    for (const field of ["target", "dedupe_column"] as const) {
      if (c[field] !== undefined && c[field] !== null && c[field] !== "") return { field, problem: 'only goes with adding to a CSV that exists ("mode": "append"). Take it out, or set "mode" to "append".' };
    }
  }

  const rows = c.rows;
  if (rows === undefined || rows === null || rows === "") {
    if (mode === "installing") return null;
    return { field: "rows", problem: 'is required -- the records to write, one per line: usually "{{ steps.<a step>.output.rows }}" or "{{ steps.<a list step>.output.items }}".' };
  }
  if (typeof rows === "string") {
    if (!resolved && isWholeReference(rows)) {
      // Filled in by the run; checked then.
    } else {
      return resolved
        ? { field: "rows", problem: "came out as text, not a list of records. It has to be filled in from a step whose output is a list (its rows or items)." }
        : { field: "rows", problem: 'is a list of records, or ONE whole reference to a step\'s list, like "{{ steps.read.output.rows }}" (nothing before or after it).' };
    }
  } else if (Array.isArray(rows)) {
    if (rows.length > MAX_CSV_STEP_ROWS) return { field: "rows", problem: `has ${withCommas(rows.length)} records; a CSV made by a plan may have at most ${withCommas(MAX_CSV_STEP_ROWS)}.` };
    if (!rows.every((r) => isRecord(r) || (!resolved && typeof r === "string" && hasTemplate(r)))) {
      return { field: "rows", problem: resolved ? "has something that isn't a record (each line of a CSV comes from one record with named fields). If the step lists lists, use a map step with \"flatten\" first." : "lists records, each with named fields, like { \"name\": \"...\", \"email\": \"...\" }." };
    }
    if (resolved && !appending && rows.length === 0 && !(Array.isArray(c.columns) && c.columns.length > 0)) {
      return { field: "rows", problem: 'came out empty and no "columns" are named, so there was nothing to put in the CSV. Name the columns to make a file with just its header on a day with no records.' };
    }
  } else {
    return { field: "rows", problem: resolved ? "came out as something that isn't a list of records." : "is a list of records, or one whole reference to a step's list." };
  }

  const columns = c.columns;
  if (columns !== undefined && columns !== null) {
    if (!Array.isArray(columns) || columns.length === 0 || columns.length > MAX_CSV_STEP_COLUMNS || !columns.every((x) => typeof x === "string" && x.trim() && x.length <= MAX_CSV_COLUMN_NAME_CHARS && !/[\r\n]/.test(x))) {
      return { field: "columns", problem: `lists 1 to ${MAX_CSV_STEP_COLUMNS} column names, each one line of at most ${MAX_CSV_COLUMN_NAME_CHARS} characters, like ["name", "email"]. Each names a field of the records.` };
    }
  }

  const folder = c.folder;
  if (folder !== undefined && folder !== null && folder !== "") {
    if (typeof folder !== "string") return { field: "folder", problem: "is a folder's id or link (Google), or a folder path like /Reports or a folder's id (Microsoft)." };
    if (!hasTemplate(folder) || resolved) {
      if (c.app === "google" && googleFileIdFrom(folder) === null) return { field: "folder", problem: "is a Google Drive folder's id or its link (https://drive.google.com/drive/folders/...)." };
      if (c.app === "microsoft" && microsoftFolderFrom(folder) === null) {
        return { field: "folder", problem: `is a folder path from the drive's top, like /Reports/2026 (no "..", no : * ? " < > | # %, at most ${MAX_FOLDER_PATH_SEGMENTS} folders deep), or a folder's id.` };
      }
    }
  }
  const driveId = c.drive_id;
  if (driveId !== undefined && driveId !== null && driveId !== "") {
    if (c.app !== "microsoft") return { field: "drive_id", problem: "only goes with Microsoft: it picks a SharePoint or OneDrive document library. For Google, use \"folder\"." };
    if (typeof driveId !== "string" || ((!hasTemplate(driveId) || resolved) && !MICROSOFT_DRIVE_ID_RE.test(driveId.trim()))) {
      return { field: "drive_id", problem: "is a document library's drive id (it often starts with b!)." };
    }
  }
  return null;
}

/** Whether a value is exactly one `{{ path }}` and nothing else (so it fills in as the referenced value itself, a list included). */
function isWholeReference(value: string): boolean {
  return /^\s*\{\{\s*[A-Za-z0-9_.+-]+\s*\}\}\s*$/.test(value);
}

/**
 * Whether a templated value is ONE whole reference to an earlier step's
 * output or the record a loop is on ("{{ steps.list.output.body.files.0.id }}",
 * "{{ loop.item.id }}") -- the only way a field that picks a file in
 * somebody's Drive may be filled in (rule 5: never a run's inputs). Shared
 * by create_document's and read_file's source rules.
 */
export function isStepOrLoopReference(value: string): boolean {
  const m = /^\s*\{\{\s*([A-Za-z0-9_.]+)\s*\}\}\s*$/.exec(value);
  const path = m ? m[1] : "";
  return path.startsWith("steps.") || path === "loop.item" || path.startsWith("loop.item.");
}

export function documentSourceProblem(config: unknown): DocumentConfigProblem | null {
  const c = isRecord(config) ? config : {};
  for (const field of ["template", "target", "drive_id"] as const) {
    const value = c[field];
    if (typeof value !== "string" || !value.includes("{{")) continue;
    if (isStepOrLoopReference(value)) continue;
    const what = field === "template" ? "Drive is copied" : field === "target" ? "Drive or OneDrive is written to" : "SharePoint is written to";
    return {
      field,
      problem: `can't come from a run's inputs or anything but an earlier step: a webhook or a form could then choose which file in somebody's ${what}. Pick it here, or take it whole from an earlier step ({{ steps.<id>.output.<field> }}) or the record a loop is on ({{ loop.item.<field> }}).`,
    };
  }
  return null;
}

/** What the app is asked to make: the step's resolved config, normalised. */
export interface DocumentRequest {
  app: DocumentApp;
  title: string;
  /** Markdown; absent for a template. */
  content?: string;
  /** A Google file id (a link already read down to its id). */
  template?: string;
  /** Keyed by the exact text to replace in the copy ([[client_name]], or a hand-made template's own style): replacementTarget already applied. */
  replacements?: Record<string, string>;
  /** Google: a folder id. Microsoft: a path ("/Reports") or a folder's item id. */
  folder?: string;
  drive_id?: string;
  also_pdf: boolean;
  /** "csv": a CSV file from `rows`, saved as text/csv (never converted). Absent: a document. */
  format?: "csv";
  /** A CSV's records (format "csv"). */
  rows?: Record<string, unknown>[];
  /** A CSV's columns, in order; absent or empty: every key, first seen first. */
  columns?: string[];
  /** "append": add `rows` to the CSV file `target` instead of making a new one (format "csv"). */
  mode?: "append";
  /** The CSV file to add to: a Google file id; on Microsoft a path ("/Contacts/contacts.csv") or an item id. */
  target?: string;
  /** Skip a row whose value in this column (trimmed, case ignored) is already in the file or earlier in the batch. */
  dedupe_column?: string;
}

/**
 * A config that passed documentConfigProblem("resolved"), as the request the
 * app acts on: the title on one line and cut to its limit, a pasted link read
 * down to its id, every replacement as text.
 */
export function documentRequestFrom(config: Record<string, unknown>): DocumentRequest {
  const app = config.app as DocumentApp;
  const title = typeof config.title === "string" || typeof config.title === "number" ? String(config.title) : "";
  const request: DocumentRequest = { app, title: oneLine(title).slice(0, MAX_DOCUMENT_TITLE_CHARS).trim(), also_pdf: config.also_pdf === true };
  if (config.content !== undefined && config.content !== null) request.content = scalarText(config.content) ?? "";
  if (typeof config.template === "string" && config.template) {
    request.template = googleFileIdFrom(config.template) ?? undefined;
    if (isRecord(config.replacements)) {
      request.replacements = Object.fromEntries(Object.entries(config.replacements).map(([k, v]) => [replacementTarget(k), scalarText(v) ?? ""]));
    }
  }
  if (typeof config.folder === "string" && config.folder.trim()) {
    if (app === "google") request.folder = googleFileIdFrom(config.folder) ?? undefined;
    else {
      const folder = microsoftFolderFrom(config.folder);
      if (folder) request.folder = folder.kind === "path" ? folder.path : folder.id;
    }
  }
  if (app === "microsoft" && typeof config.drive_id === "string" && config.drive_id.trim()) request.drive_id = config.drive_id.trim();
  if (config.format === "csv") {
    request.format = "csv";
    request.also_pdf = false;
    request.rows = Array.isArray(config.rows) ? (config.rows.filter(isRecord) as Record<string, unknown>[]).slice(0, MAX_CSV_STEP_ROWS) : [];
    if (Array.isArray(config.columns)) request.columns = config.columns.filter((c): c is string => typeof c === "string" && Boolean(c.trim())).map((c) => c.trim());
    if (config.mode === "append") {
      request.mode = "append";
      delete request.folder;
      const target = csvTargetFrom(app, config.target);
      if (target) request.target = target.kind === "path" ? target.path : target.id;
      if (typeof config.dedupe_column === "string" && config.dedupe_column.trim()) request.dedupe_column = config.dedupe_column.trim();
    }
  }
  return request;
}

/** The first lines of a document's text, for a test's "would create" and the drawer: at most five lines and 400 characters. */
export function contentPreview(content: string | undefined | null): string {
  if (!content) return "";
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l);
  const head = lines.slice(0, 5).join("\n");
  return head.length > 400 ? `${head.slice(0, 397)}...` : head;
}

/**
 * The connected-app call a document step makes first, as a method and a
 * path -- for judging whose account it writes into (tester-reads.ts, rule 6)
 * and for describing it. Template parts of the config stay as written, the
 * way the validator and the tester read a templated path.
 */
export function documentCallShape(config: unknown): { method: string; path: string } {
  const c = isRecord(config) ? config : {};
  if (isCsvAppendConfig(c)) {
    // Adding to a CSV reads the file first: judged as that read, on the target as written.
    const raw = typeof c.target === "string" ? c.target.trim() : "";
    if (c.app === "microsoft") {
      const drive = typeof c.drive_id === "string" && c.drive_id.trim() ? `/v1.0/drives/${c.drive_id.trim()}` : "/v1.0/me/drive";
      return { method: "GET", path: raw.startsWith("/") ? `${drive}/root:${raw}` : `${drive}/items/${raw}` };
    }
    return { method: "GET", path: `/drive/v3/files/${googleFileIdFrom(raw) ?? raw}` };
  }
  if (c.app === "microsoft") {
    const drive = typeof c.drive_id === "string" && c.drive_id.trim() ? `/v1.0/drives/${c.drive_id.trim()}` : "/v1.0/me/drive";
    const folder = typeof c.folder === "string" ? c.folder.trim() : "";
    const name = `${typeof c.title === "string" ? documentFileName(c.title) : "Document"}${c.format === "csv" ? ".csv" : ".docx"}`;
    if (folder && !folder.startsWith("/")) return { method: "PUT", path: `${drive}/items/${folder}:/${name}:/content` };
    const path = folder && folder !== "/" ? folder.replace(/\/+$/, "") : "";
    return { method: "PUT", path: `${drive}/root:${path}/${name}:/content` };
  }
  const template = typeof c.template === "string" && c.template ? (googleFileIdFrom(c.template) ?? c.template) : null;
  if (template) return { method: "POST", path: `/drive/v3/files/${template}/copy` };
  return { method: "POST", path: "/upload/drive/v3/files" };
}

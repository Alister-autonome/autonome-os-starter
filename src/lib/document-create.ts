/**
 * Makes the document a "Make a document" step asks for, in the company's own
 * connected app, through a proxy function the CALLER supplies (the Workers
 * engine's host, src/lib/engine-host.ts, which adds the Worker's Nango
 * credential in its one place). Nothing here holds or names a credential,
 * and nothing here chooses a host: each call is a provider path checked by
 * the shared proxy-path rule, and the one call that isn't on the
 * connection's own API (Google's Docs API, for filling a template) names a
 * closed `api` value the host turns into ONE fixed address in code
 * (DOCUMENT_API_BASES). A plan can set neither.
 *
 * Google, no binary needed: the Markdown becomes escaped HTML
 * (document-markdown.ts) and is uploaded with Drive's multipart upload as
 * metadata { mimeType: "application/vnd.google-apps.document" } plus the
 * HTML, which Drive converts into a real Google Doc. A template is copied
 * (files.copy) and its placeholders filled with the Docs API's
 * replaceAllText. The PDF is Drive's own export link for the document.
 *
 * Microsoft: a .docx is built in the Worker (docx.ts) and uploaded with
 * Graph's simple upload (PUT .../root:/<folder>/<name>.docx:/content, with
 * conflictBehavior "rename" so nothing is overwritten). The bytes travel
 * through Nango's proxy as a binary body (see the host for how). A PDF is
 * Graph's conversion of the uploaded file (GET .../content?format=pdf),
 * read with a cap (MAX_PDF_BYTES) and uploaded beside it. Graph answers that
 * GET with a 302 to a pre-signed download address; when Nango hands the 302
 * back rather than following it, the proxy follows ONE hop, only to
 * Microsoft's own download hosts (isMicrosoftDownloadUrl), with no
 * credential; if that part fails, the Word document still stands
 * and the output says why there is no PDF. A Word template can't be filled
 * from a plan (the validator and the engine refuse it before this).
 *
 * Adding to a CSV (format "csv", mode "append"): the file's facts first
 * (Drive files.get, Graph's driveItem): a folder, a Google Sheet or Doc, or
 * anything that isn't a CSV is refused, and so is one past
 * MAX_CSV_APPEND_BYTES by its declared size, before a byte is downloaded.
 * Then the bytes, capped as they arrive (Graph's 302 followed one hop only
 * to Microsoft's own download hosts, as for a PDF) -- a 200 with bytes, and
 * exactly the declared size, or nothing is written (a download that didn't
 * come back whole must never be merged as an empty file and written over
 * the real one) -- read as UTF-8 (anything else refused: guessing an
 * encoding would garble every cell on the way back), parsed and merged by
 * csv.ts (appendRowsToCsv), and written back in place: Drive's media upload
 * (PATCH upload/drive/v3/files/<id>, text/csv, never converted, at most
 * 5 MB), Graph's PUT .../items/<id>/content. Two runs at once must not lose
 * each other's rows: the file's Drive `version` or Graph `eTag` is read
 * again just before the upload, and Graph's PUT also carries If-Match with
 * the eTag; a change (or a 412) starts the read-merge-write again ONCE. A
 * second conflict fails the step with a sentence. Nothing new to add (every
 * row a duplicate, or the file already ending with exactly these rows: a
 * replayed run whose write went through) writes nothing.
 */
import { CSV_MIME, appendRowsToCsv, toCsv } from "./csv";
import { markdownToDocx, DOCX_MIME } from "./docx";
import { markdownToHtml } from "./document-markdown";
import { DOCUMENT_KIND, DOCUMENT_PLACE, MAX_CSV_APPEND_BYTES, documentFileName, withCommas, type DocumentRequest } from "./document-step";
import { safeProxyPath } from "./proxy-path";

/** The only addresses a document call may go to other than the connection's own API: one, fixed here. */
export const DOCUMENT_API_BASES = { "google-docs": "https://docs.googleapis.com" } as const;
export type DocumentApi = keyof typeof DOCUMENT_API_BASES;

/** The most a converted PDF may be: read from the stream and abandoned past this. */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

/**
 * Where Graph's "download as PDF" (GET .../content?format=pdf) may redirect:
 * Microsoft's own pre-signed download hosts, a closed list. The address
 * carries its own short-lived signature, so it is fetched with NO credential
 * and not through Nango -- and only when it is https, has no user name,
 * password or port, and its host is one of these.
 */
export const MICROSOFT_DOWNLOAD_HOST_SUFFIXES = [".sharepoint.com", ".sharepoint.us", ".sharepoint.cn", ".sharepoint.de", ".1drv.com", ".files.1drv.com", ".onedrive.com"] as const;

export function isMicrosoftDownloadUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return MICROSOFT_DOWNLOAD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export interface DocumentCall {
  method: "GET" | "POST" | "PUT" | "PATCH";
  /** A provider path, without a query. */
  path: string;
  query?: Record<string, string>;
  /** "json": `body` is a JSON value. "bytes": `body` is the exact bytes, sent with `contentType`. */
  bodyKind?: "json" | "bytes";
  body?: unknown;
  contentType?: string;
  /** Another of the provider's APIs, by name (never an address): the host maps it to DOCUMENT_API_BASES. */
  api?: DocumentApi;
  /** "bytes": read the answer as bytes (a PDF, a file a Read a file step downloads); otherwise as JSON or text. */
  answerAs?: "json" | "bytes";
  /** The most bytes a "bytes" answer may be, by its declared length and as it arrives (MAX_PDF_BYTES when absent). */
  maxBytes?: number;
  /** An ETag the write is conditional on (sent to the provider as If-Match): a 412 means the file changed since it was read. */
  ifMatch?: string;
}

export interface DocumentAnswer {
  status: number;
  /** The answer parsed as JSON when it was JSON, else its text (for "json" calls). */
  body: unknown;
  /** The raw bytes, for an "answerAs: bytes" call. */
  bytes?: Uint8Array;
  /** The answer's own Content-Type, for an "answerAs: bytes" call (a hint only: a file's kind is read from its bytes). */
  contentType?: string;
}

export type DocumentProxy = (call: DocumentCall) => Promise<DocumentAnswer>;

export interface DocumentResult {
  document_id: string;
  url: string;
  title: string;
  app: DocumentRequest["app"];
  pdf_url?: string;
  pdf_note?: string;
  /** A CSV file: format "csv" and how many records it holds. */
  format?: "csv";
  rows?: number;
  /** Rows added to a CSV that exists: how many went in, how many were skipped as already there, how many the file holds now, whether it was written at all. */
  mode?: "append";
  appended?: number;
  skipped_duplicates?: number;
  rows_total?: number;
  written?: boolean;
  columns_added?: string[];
  note?: string;
}

/** A failure a person can act on: its words are the step's whole error. */
export class DocumentProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentProblem";
  }
}

/** The provider's own short reason, if its error body has one: one line, no addresses, at most 200 characters. */
function providerReason(body: unknown): string {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const err = b && b.error && typeof b.error === "object" ? (b.error as Record<string, unknown>) : null;
  const message = typeof err?.message === "string" ? err.message : typeof b?.message === "string" ? b.message : typeof body === "string" ? body : "";
  return message
    .replace(/https?:\/\/\S+/g, "(an address)")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** What a refused call means, in words, by its status. `what` names the thing that was being done. */
export function refusalSentence(appName: string, status: number, body: unknown, what: string): string {
  const reason = providerReason(body);
  const tail = reason ? ` ${appName} said: "${reason}"` : "";
  if (status === 401) return `${appName} turned the request away while ${what}: the connection isn't signed in any more. Reconnect it under Integrations, then run this again.${tail}`;
  if (status === 403) return `${appName} refused while ${what}: this connection isn't allowed to do that (no permission to create files there, or to open that document). Check the folder or template, or reconnect with permission to create files.${tail}`;
  if (status === 404) return `${appName} couldn't find something it needed while ${what}: the template or folder doesn't exist, or this connection can't see it. Check the link or id.${tail}`;
  if (status === 413) return `${appName} said the document is too big while ${what}.${tail}`;
  if (status === 429 || status >= 500) return `${appName} was busy or unavailable while ${what} (it answered ${status}). The next run tries again.${tail}`;
  return `${appName} refused while ${what} (it answered ${status}).${tail}`;
}

function bodyOf(answer: DocumentAnswer): Record<string, unknown> {
  return answer.body && typeof answer.body === "object" && !Array.isArray(answer.body) ? (answer.body as Record<string, unknown>) : {};
}

async function send(proxy: DocumentProxy, call: DocumentCall, appName: string, what: string): Promise<DocumentAnswer> {
  if (safeProxyPath(call.path) === null) throw new DocumentProblem(`The address for ${what} came out unsafe, so nothing was sent. Check the folder and title.`);
  const answer = await proxy(call);
  if (answer.status >= 400) throw new DocumentProblem(refusalSentence(appName, answer.status, answer.body, what));
  return answer;
}

/** A multipart/related body (Drive's multipart upload): JSON metadata, then the file (HTML by default). The boundary is checked against the content. */
export function driveMultipart(metadata: Record<string, unknown>, html: string, mediaType = "text/html; charset=UTF-8"): { body: Uint8Array; contentType: string } {
  const json = JSON.stringify(metadata);
  let boundary = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const random = new Uint8Array(12);
    crypto.getRandomValues(random);
    boundary = `autonome-${[...random].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    if (!html.includes(boundary) && !json.includes(boundary)) break;
  }
  const text = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n--${boundary}\r\nContent-Type: ${mediaType}\r\n\r\n${html}\r\n--${boundary}--\r\n`;
  return { body: new TextEncoder().encode(text), contentType: `multipart/related; boundary=${boundary}` };
}

const googleDocUrl = (id: string) => `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`;
const googlePdfUrl = (id: string) => `https://docs.google.com/document/d/${encodeURIComponent(id)}/export?format=pdf`;
const GOOGLE_DOC_FIELDS = "id,name,webViewLink";

async function createGoogle(proxy: DocumentProxy, req: DocumentRequest): Promise<DocumentResult> {
  const app = "Google Drive";
  let id: string;
  let url: string | null = null;
  let title = req.title;
  if (req.template) {
    const copy = await send(
      proxy,
      {
        method: "POST",
        path: `/drive/v3/files/${encodeURIComponent(req.template)}/copy`,
        query: { fields: GOOGLE_DOC_FIELDS, supportsAllDrives: "true" },
        bodyKind: "json",
        body: { name: req.title, ...(req.folder ? { parents: [req.folder] } : {}) },
      },
      app,
      "copying the template",
    );
    const made = bodyOf(copy);
    if (typeof made.id !== "string" || !made.id) throw new DocumentProblem("Google Drive copied the template but didn't tell us the copy's name, so it wasn't filled in. Run the step again, or fill the copy in by hand in Google Drive.");
    id = made.id;
    url = typeof made.webViewLink === "string" ? made.webViewLink : null;
    if (typeof made.name === "string") title = made.name;
    const replacements = Object.entries(req.replacements ?? {});
    if (replacements.length > 0) {
      try {
        await send(
          proxy,
          {
            method: "POST",
            path: `/v1/documents/${encodeURIComponent(id)}:batchUpdate`,
            api: "google-docs",
            bodyKind: "json",
            body: { requests: replacements.map(([find, value]) => ({ replaceAllText: { containsText: { text: find, matchCase: true }, replaceText: value } })) },
          },
          "Google Docs",
          "filling in the template's placeholders",
        );
      } catch (err) {
        // The copy exists; say where, so nobody makes a second one by hand.
        const why = err instanceof DocumentProblem ? err.message : "the request didn't go through";
        throw new DocumentProblem(`The template was copied to "${title}" (${url ?? googleDocUrl(id)}), but its placeholders couldn't be filled in: ${why}`);
      }
    }
  } else {
    const html = markdownToHtml(req.content ?? "", req.title);
    const metadata: Record<string, unknown> = { name: req.title, mimeType: "application/vnd.google-apps.document", ...(req.folder ? { parents: [req.folder] } : {}) };
    const multipart = driveMultipart(metadata, html);
    const made = bodyOf(
      await send(
        proxy,
        {
          method: "POST",
          path: "/upload/drive/v3/files",
          query: { uploadType: "multipart", fields: GOOGLE_DOC_FIELDS, supportsAllDrives: "true" },
          bodyKind: "bytes",
          body: multipart.body,
          contentType: multipart.contentType,
        },
        app,
        "making the Google Doc",
      ),
    );
    if (typeof made.id !== "string" || !made.id) throw new DocumentProblem("Google Drive took the document but didn't say where it is. Look for it in Drive before running this again.");
    id = made.id;
    url = typeof made.webViewLink === "string" ? made.webViewLink : null;
    if (typeof made.name === "string") title = made.name;
  }
  const result: DocumentResult = { document_id: id, url: url ?? googleDocUrl(id), title, app: "google" };
  if (req.also_pdf) result.pdf_url = googlePdfUrl(id);
  return result;
}

/** Where a Word document goes in Graph: the drive, then a folder path or a folder's id, then the file name. */
export function graphUploadPath(req: Pick<DocumentRequest, "drive_id" | "folder">, fileName: string): string {
  const drive = req.drive_id ? `/v1.0/drives/${encodeURIComponent(req.drive_id)}` : "/v1.0/me/drive";
  const name = encodeURIComponent(fileName);
  const folder = req.folder ?? "";
  if (folder && !folder.startsWith("/")) return `${drive}/items/${encodeURIComponent(folder)}:/${name}:/content`;
  const segments = folder.split("/").filter(Boolean).map((s) => encodeURIComponent(s));
  return `${drive}/root:${segments.length ? `/${segments.join("/")}` : ""}/${name}:/content`;
}

async function createMicrosoft(proxy: DocumentProxy, req: DocumentRequest, when: Date): Promise<DocumentResult> {
  const app = DOCUMENT_PLACE.microsoft;
  const base = documentFileName(req.title);
  const docx = markdownToDocx(req.content ?? "", req.title, when);
  const made = bodyOf(
    await send(
      proxy,
      { method: "PUT", path: graphUploadPath(req, `${base}.docx`), query: { "@microsoft.graph.conflictBehavior": "rename" }, bodyKind: "bytes", body: docx, contentType: DOCX_MIME },
      app,
      "uploading the Word document",
    ),
  );
  if (typeof made.id !== "string" || !made.id) throw new DocumentProblem("OneDrive took the document but didn't say where it is. Look for it before running this again.");
  const result: DocumentResult = {
    document_id: made.id,
    url: typeof made.webUrl === "string" ? made.webUrl : "",
    title: typeof made.name === "string" ? made.name.replace(/\.docx$/i, "") : req.title,
    app: "microsoft",
  };
  if (req.also_pdf) {
    // The Word document is made; a PDF that can't be is said, never a reason to fail the step and make it twice.
    try {
      const drive = req.drive_id ? `/v1.0/drives/${encodeURIComponent(req.drive_id)}` : "/v1.0/me/drive";
      const pdf = await send(proxy, { method: "GET", path: `${drive}/items/${encodeURIComponent(made.id)}/content`, query: { format: "pdf" }, answerAs: "bytes" }, app, "turning it into a PDF");
      if (!pdf.bytes || pdf.bytes.length < 5 || new TextDecoder().decode(pdf.bytes.subarray(0, 5)) !== "%PDF-") throw new DocumentProblem("OneDrive didn't make the PDF, so only the Word document was saved. Open it in OneDrive and save it as PDF from there.");
      const uploaded = bodyOf(
        await send(
          proxy,
          { method: "PUT", path: graphUploadPath(req, `${base}.pdf`), query: { "@microsoft.graph.conflictBehavior": "rename" }, bodyKind: "bytes", body: pdf.bytes, contentType: "application/pdf" },
          app,
          "saving the PDF",
        ),
      );
      if (typeof uploaded.webUrl === "string" && uploaded.webUrl) result.pdf_url = uploaded.webUrl;
      else result.pdf_note = "The PDF was saved beside the document, but OneDrive didn't give its link.";
    } catch (err) {
      result.pdf_note = `The Word document was made, but its PDF wasn't: ${err instanceof DocumentProblem ? err.message : "the conversion didn't go through"}`;
    }
  }
  return result;
}

/**
 * A CSV file (format "csv"): csv.ts's text (BOM, RFC 4180, formulas made
 * text), uploaded AS text/csv -- Drive's multipart upload with that
 * mimeType keeps it a CSV (only a google-apps mimeType converts) -- or PUT
 * to OneDrive as "<title>.csv" with conflictBehavior rename.
 */
async function createCsv(proxy: DocumentProxy, req: DocumentRequest): Promise<DocumentResult> {
  const text = toCsv(req.rows ?? [], req.columns ?? null);
  const name = `${documentFileName(req.title)}.csv`;
  const rows = (req.rows ?? []).length;
  if (req.app === "google") {
    const metadata: Record<string, unknown> = { name, mimeType: CSV_MIME, ...(req.folder ? { parents: [req.folder] } : {}) };
    const multipart = driveMultipart(metadata, text, `${CSV_MIME}; charset=UTF-8`);
    const made = bodyOf(
      await send(
        proxy,
        { method: "POST", path: "/upload/drive/v3/files", query: { uploadType: "multipart", fields: GOOGLE_DOC_FIELDS, supportsAllDrives: "true" }, bodyKind: "bytes", body: multipart.body, contentType: multipart.contentType },
        "Google Drive",
        "saving the CSV file",
      ),
    );
    if (typeof made.id !== "string" || !made.id) throw new DocumentProblem("Google Drive took the CSV file but didn't say where it is. Look for it in Drive before running this again.");
    return {
      document_id: made.id,
      url: typeof made.webViewLink === "string" ? made.webViewLink : `https://drive.google.com/file/d/${encodeURIComponent(made.id)}/view`,
      title: typeof made.name === "string" ? made.name.replace(/\.csv$/i, "") : req.title,
      app: "google",
      format: "csv",
      rows,
    };
  }
  const made = bodyOf(
    await send(
      proxy,
      { method: "PUT", path: graphUploadPath(req, name), query: { "@microsoft.graph.conflictBehavior": "rename" }, bodyKind: "bytes", body: new TextEncoder().encode(text), contentType: `${CSV_MIME}; charset=utf-8` },
      DOCUMENT_PLACE.microsoft,
      "saving the CSV file",
    ),
  );
  if (typeof made.id !== "string" || !made.id) throw new DocumentProblem("OneDrive took the CSV file but didn't say where it is. Look for it before running this again.");
  return {
    document_id: made.id,
    url: typeof made.webUrl === "string" ? made.webUrl : "",
    title: typeof made.name === "string" ? made.name.replace(/\.csv$/i, "") : req.title,
    app: "microsoft",
    format: "csv",
    rows,
  };
}

/** A file's facts or kind that make it something rows can be added to as a CSV: its declared type, or a .csv name with a vague type. */
const CSV_TYPES = new Set(["text/csv", "application/csv", "text/comma-separated-values", "text/x-csv", "application/x-csv"]);
const VAGUE_TYPES = new Set(["", "text/plain", "application/vnd.ms-excel", "application/octet-stream"]);

export function looksLikeCsvFile(name: string, mimeType: string): boolean {
  const mime = mimeType.split(";")[0].trim().toLowerCase();
  if (CSV_TYPES.has(mime)) return true;
  return VAGUE_TYPES.has(mime) && /\.csv$/i.test(name.trim());
}

const tooBigToAppend = (size: number | null) =>
  `The CSV file is ${size === null ? "bigger than" : `${(size / (1024 * 1024)).toFixed(1)} MB; a plan adds rows to a CSV of at most`} ${MAX_CSV_APPEND_BYTES / (1024 * 1024)} MB${size === null ? ", the most a plan adds rows to" : ""}. Start a new file (a Make a document step that makes a CSV), or move older rows out of this one.`;

/** A call whose answer the caller reads itself (a download, a conditional write): the path is held to the proxy-path rule first. */
async function guarded(proxy: DocumentProxy, call: DocumentCall, what: string): Promise<DocumentAnswer> {
  if (safeProxyPath(call.path) === null) throw new DocumentProblem(`The address for ${what} came out unsafe, so nothing was sent. Check the file's id or path.`);
  return proxy(call);
}

/** Why the file can't be added to, before anything is downloaded; null when it can. */
function notAppendable(app: "google" | "microsoft", name: string, mimeType: string, size: number, isFolder: boolean): string | null {
  const place = DOCUMENT_PLACE[app];
  if (isFolder) return `That's a folder in ${place}, not a CSV file. Point the step at the CSV file itself.`;
  if (mimeType === "application/vnd.google-apps.spreadsheet") {
    return "That's a Google Sheet, not a CSV file. To add rows to a Sheet, use a Google Sheets step that appends values (values:append) instead, or point this step at a .csv file.";
  }
  if (mimeType.startsWith("application/vnd.google-apps.")) return "That's a Google Docs, Sheets or Slides file, not a CSV file. Point the step at a .csv file in Drive.";
  if (!looksLikeCsvFile(name, mimeType)) return `"${name.slice(0, 120)}" isn't a CSV file, so rows can't be added to it. Point the step at a .csv file.`;
  if (Number.isFinite(size) && size > MAX_CSV_APPEND_BYTES) return tooBigToAppend(size);
  return null;
}

/** The file's bytes as UTF-8 text, or a sentence: guessing another encoding would garble every cell when it is written back. */
function csvTextOf(bytes: Uint8Array, name: string): string {
  if (bytes.length > MAX_CSV_APPEND_BYTES) throw new DocumentProblem(tooBigToAppend(bytes.length));
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new DocumentProblem(`"${name.slice(0, 120)}" isn't saved as UTF-8 text, so rows can't be added without garbling it. Open it in Excel and save it as "CSV UTF-8 (Comma delimited)", or in Google Sheets download it as CSV, then run this again.`);
  }
}

/**
 * The bytes of a download, or a sentence -- never "an empty file". A
 * download that didn't come back whole would otherwise be merged as if the
 * file were empty, and the write would replace every row in it. So: status
 * 200 with bytes, and, where the drive declared a size, exactly that many.
 */
function downloadedBytes(got: DocumentAnswer, appName: string, declaredSize: number): Uint8Array {
  if (got.status === 413) throw new DocumentProblem(tooBigToAppend(null));
  if (got.status >= 400) throw csvRefusal(appName, got.status, got.body, "downloading the CSV file");
  if (got.status !== 200 || !(got.bytes instanceof Uint8Array)) {
    throw new DocumentProblem(`${appName} didn't send the CSV file back (it answered ${got.status}), so nothing was added and the file is left as it was. Run this again.`);
  }
  if (Number.isFinite(declaredSize) && declaredSize >= 0 && got.bytes.length !== declaredSize) {
    throw new DocumentProblem(`${appName} sent ${withCommas(got.bytes.length)} bytes of a ${withCommas(declaredSize)}-byte CSV file, so nothing was added and the file is left as it was. Run this again.`);
  }
  return got.bytes;
}

/** Declared as a number (Graph) or a numeric string (Drive); NaN when absent. */
function declaredSizeOf(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return Number(value);
  return Number.NaN;
}

/** A refused call while adding to a CSV, in words: what refusalSentence says, about the file rather than a template. */
function csvRefusal(appName: string, status: number, body: unknown, what: string): DocumentProblem {
  return new DocumentProblem(refusalSentence(appName, status, body, what).replace("the template or folder doesn't exist", "the CSV file doesn't exist").replace("Check the folder or template", "Check the file"));
}

/** send(), with a refusal worded about the CSV file. */
async function sendCsv(proxy: DocumentProxy, call: DocumentCall, appName: string, what: string): Promise<DocumentAnswer> {
  const answer = await guarded(proxy, call, what);
  if (answer.status >= 400) throw csvRefusal(appName, answer.status, answer.body, what);
  return answer;
}

const CONFLICT = Symbol("conflict");
const CSV_UPLOAD_TYPE = `${CSV_MIME}; charset=UTF-8`;

interface AppendPlan {
  text: string;
  appended: number;
  skipped: number;
  total: number;
  added: string[];
  alreadyAdded: boolean;
}

function mergeOrRefuse(existing: string, req: DocumentRequest, appName: string, declaredSize: number): AppendPlan {
  const merged = appendRowsToCsv(existing, req.rows ?? [], { columns: req.columns ?? null, dedupeColumn: req.dedupe_column ?? null });
  if ("problem" in merged) throw new DocumentProblem(merged.problem);
  // A file the drive says is bigger than a header line, read back as no rows at all, didn't come back whole: never write over it.
  if (merged.rows_before === 0 && Number.isFinite(declaredSize)) {
    const headerBytes = new TextEncoder().encode(merged.columns.join(",")).length + 16;
    if (declaredSize > headerBytes && !merged.already_added) {
      throw new DocumentProblem(`${appName} says the CSV file holds ${withCommas(declaredSize)} bytes, but no rows came back from it, so nothing was added and the file is left as it was. Run this again.`);
    }
  }
  return { text: merged.text, appended: merged.appended, skipped: merged.skipped_duplicates, total: merged.rows_total, added: merged.columns_added, alreadyAdded: merged.already_added };
}

function appendResult(app: "google" | "microsoft", id: string, url: string, name: string, plan: AppendPlan, written: boolean): DocumentResult {
  const result: DocumentResult = {
    document_id: id,
    url,
    title: name.replace(/\.csv$/i, ""),
    app,
    format: "csv",
    mode: "append",
    appended: plan.appended,
    skipped_duplicates: plan.skipped,
    rows_total: plan.total,
    written,
  };
  if (written && plan.added.length > 0) result.columns_added = plan.added;
  if (!written) {
    result.note = plan.alreadyAdded
      ? "These rows were already added: the file already ends with exactly them (a run repeated after its write went through), so it wasn't changed."
      : plan.skipped > 0
        ? `Every row was already in the file (${withCommas(plan.skipped)} skipped), so it wasn't changed.`
        : "There were no rows to add, so the file wasn't changed.";
  }
  return result;
}

async function appendGoogleOnce(proxy: DocumentProxy, req: DocumentRequest, id: string): Promise<DocumentResult | typeof CONFLICT> {
  const app = DOCUMENT_PLACE.google;
  const path = `/drive/v3/files/${encodeURIComponent(id)}`;
  const factsQuery = { fields: "id,name,mimeType,size,version,webViewLink,trashed", supportsAllDrives: "true" };
  const facts = bodyOf(await sendCsv(proxy, { method: "GET", path, query: factsQuery }, app, "looking up the CSV file"));
  const name = typeof facts.name === "string" ? facts.name : id;
  const mimeType = typeof facts.mimeType === "string" ? facts.mimeType : "";
  if (facts.trashed === true) throw new DocumentProblem(`"${name.slice(0, 120)}" is in Drive's bin. Restore it, or point the step at another CSV file.`);
  const refusal = notAppendable("google", name, mimeType, declaredSizeOf(facts.size), mimeType === "application/vnd.google-apps.folder");
  if (refusal) throw new DocumentProblem(refusal);
  const version = facts.version === undefined || facts.version === null ? null : String(facts.version);
  if (version === null) throw new DocumentProblem("Google Drive didn't say which version of the CSV file it has, so rows weren't added (they could have overwritten somebody else's). Run this again.");
  const size = declaredSizeOf(facts.size);
  const got = await guarded(proxy, { method: "GET", path, query: { alt: "media", supportsAllDrives: "true" }, answerAs: "bytes", maxBytes: MAX_CSV_APPEND_BYTES }, "downloading the CSV file");
  const plan = mergeOrRefuse(csvTextOf(downloadedBytes(got, app, size), name), req, app, size);
  const url = typeof facts.webViewLink === "string" ? facts.webViewLink : `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
  if (plan.appended === 0) return appendResult("google", id, url, name, plan, false);
  // Drive v3 has no conditional upload to lean on: the file's version is read
  // again just before writing, and a change since it was downloaded starts over.
  const again = bodyOf(await sendCsv(proxy, { method: "GET", path, query: { fields: "id,version", supportsAllDrives: "true" } }, app, "checking the CSV file hadn't changed"));
  const now = again.version === undefined || again.version === null ? null : String(again.version);
  if (now !== version) return CONFLICT;
  const made = bodyOf(
    await sendCsv(
      proxy,
      { method: "PATCH", path: `/upload/drive/v3/files/${encodeURIComponent(id)}`, query: { uploadType: "media", fields: "id,name,webViewLink", supportsAllDrives: "true" }, bodyKind: "bytes", body: new TextEncoder().encode(plan.text), contentType: CSV_UPLOAD_TYPE },
      app,
      "saving the CSV file",
    ),
  );
  return appendResult("google", id, typeof made.webViewLink === "string" ? made.webViewLink : url, typeof made.name === "string" ? made.name : name, plan, true);
}

async function appendMicrosoftOnce(proxy: DocumentProxy, req: DocumentRequest, target: string): Promise<DocumentResult | typeof CONFLICT> {
  const app = DOCUMENT_PLACE.microsoft;
  const drive = req.drive_id ? `/v1.0/drives/${encodeURIComponent(req.drive_id)}` : "/v1.0/me/drive";
  const itemPath = target.startsWith("/")
    ? `${drive}/root:/${target
        .split("/")
        .filter(Boolean)
        .map((s) => encodeURIComponent(s))
        .join("/")}`
    : `${drive}/items/${encodeURIComponent(target)}`;
  const facts = bodyOf(await sendCsv(proxy, { method: "GET", path: itemPath, query: { $select: "id,name,size,file,folder,eTag,webUrl" } }, app, "looking up the CSV file"));
  const name = typeof facts.name === "string" ? facts.name : target;
  const file = facts.file && typeof facts.file === "object" ? (facts.file as Record<string, unknown>) : {};
  const refusal = notAppendable("microsoft", name, typeof file.mimeType === "string" ? file.mimeType : "", declaredSizeOf(facts.size), Boolean(facts.folder && typeof facts.folder === "object"));
  if (refusal) throw new DocumentProblem(refusal);
  if (typeof facts.id !== "string" || !facts.id) throw new DocumentProblem("OneDrive found the CSV file but didn't say what it is called, so nothing was added. Run this again.");
  const id = facts.id;
  const eTag = typeof facts.eTag === "string" && facts.eTag && !/[\r\n]/.test(facts.eTag) ? facts.eTag : null;
  if (!eTag) throw new DocumentProblem("OneDrive didn't say which version of the CSV file it sent, so rows weren't added (they could have overwritten somebody else's). Run this again.");
  const content = `${drive}/items/${encodeURIComponent(id)}/content`;
  const size = declaredSizeOf(facts.size);
  const got = await guarded(proxy, { method: "GET", path: content, answerAs: "bytes", maxBytes: MAX_CSV_APPEND_BYTES }, "downloading the CSV file");
  const plan = mergeOrRefuse(csvTextOf(downloadedBytes(got, app, size), name), req, app, size);
  const url = typeof facts.webUrl === "string" ? facts.webUrl : "";
  if (plan.appended === 0) return appendResult("microsoft", id, url, name, plan, false);
  // The eTag read again just before writing (as Drive's version is): a change since the download starts over
  // without leaning on If-Match alone, which reaches Graph only if Nango forwards Nango-Proxy-If-Match.
  const again = bodyOf(await sendCsv(proxy, { method: "GET", path: `${drive}/items/${encodeURIComponent(id)}`, query: { $select: "id,eTag" } }, app, "checking the CSV file hadn't changed"));
  if (again.eTag !== eTag) return CONFLICT;
  const put = await guarded(proxy, { method: "PUT", path: content, bodyKind: "bytes", body: new TextEncoder().encode(plan.text), contentType: CSV_UPLOAD_TYPE, ifMatch: eTag }, "saving the CSV file");
  // Somebody else changed the file after it was read: their rows aren't overwritten.
  if (put.status === 412) return CONFLICT;
  if (put.status >= 400) throw csvRefusal(app, put.status, put.body, "saving the CSV file");
  const made = bodyOf(put);
  return appendResult("microsoft", id, typeof made.webUrl === "string" ? made.webUrl : url, typeof made.name === "string" ? made.name : name, plan, true);
}

/** What a second conflict in a row says: nothing was added, and running again is safe. */
export const CSV_APPEND_CONFLICT_SENTENCE =
  "The CSV file was changed by someone (or another run) while this step was adding to it, twice in a row, so nothing was added this time and nobody's rows were overwritten. Run it again.";

/**
 * Adds the rows to the CSV file the step names: read, merge, write back
 * conditionally; a conflict starts it all again ONCE, then fails with
 * CSV_APPEND_CONFLICT_SENTENCE.
 */
async function appendCsv(proxy: DocumentProxy, req: DocumentRequest): Promise<DocumentResult> {
  const target = req.target ?? "";
  if (!target) throw new DocumentProblem("This step doesn't say which CSV file to add the rows to. Open the step and pick the file.");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = req.app === "google" ? await appendGoogleOnce(proxy, req, target) : await appendMicrosoftOnce(proxy, req, target);
    if (outcome !== CONFLICT) return outcome;
  }
  throw new DocumentProblem(CSV_APPEND_CONFLICT_SENTENCE);
}

/**
 * Makes the document. Throws DocumentProblem with a sentence for anything a
 * person can act on; a failure of the proxy itself (no answer at all)
 * propagates for the caller to put in its own words.
 */
export async function createDocumentThrough(proxy: DocumentProxy, req: DocumentRequest, when: Date = new Date()): Promise<DocumentResult> {
  if (req.format === "csv" && req.mode === "append") return appendCsv(proxy, req);
  if (req.format === "csv") return createCsv(proxy, req);
  if (req.app === "google") return createGoogle(proxy, req);
  if (req.template) throw new DocumentProblem(`Filling in a ${DOCUMENT_KIND.microsoft} template can't be done from a Flow yet. Write the document's text in "content" instead.`);
  return createMicrosoft(proxy, req, when);
}

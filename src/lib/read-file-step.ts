/**
 * "Read a file" (`read_file`): the step's closed lists, limits and rules, in
 * ONE module, so the validator (workflow-schema.ts), the engine
 * (src/engine/steps/read-file.ts), the app that reads the file
 * (read-file.ts), the drawer and the checks read the same thing (CLAUDE.md
 * "one helper, not a copy"). Its only import is document-step.ts, which the
 * engine already loads: the same apps, families and id shapes as "Make a
 * document".
 *
 * The step reads ONE file -- an image (a photo of a business card, a
 * receipt, a scanned form) or a PDF -- from the company's own connected
 * Google Drive or OneDrive, and turns what is written in it into rows (one
 * per person, line or item, with the columns asked for) or into text.
 *
 * Config:
 *   {
 *     "app": "google" | "microsoft",
 *     "integration_id": "...", "connection_id": "...",
 *     "file": "{{ loop.item.id }}" | "<Drive file id or link>" | "<OneDrive item id>",
 *     "drive_id": "<a SharePoint or OneDrive drive id>",   // Microsoft only, optional
 *     "instructions": "Each person on the card: name, company, email, phone.",
 *     "columns": ["name", "company", "email", "phone"],    // optional, for rows
 *     "output": "rows" | "text"
 *   }
 *
 * Output: { rows, text, columns, file_name, file_type, model, found, note? }.
 *
 * It is a READ: a test reads the file for real and spends AI credit (an
 * image goes to the vision model). Which file is read is never a run's
 * INPUT (rule 5): "file" and "drive_id" are typed here, or taken whole from
 * an earlier step or the record a loop is on (readFileSourceProblem).
 */
import { DOCUMENT_APPS, googleFileIdFrom, isStepOrLoopReference, MICROSOFT_DRIVE_ID_RE, MICROSOFT_ITEM_ID_RE, withCommas, type DocumentApp } from "./document-step";

export const READ_FILE_OUTPUTS = ["rows", "text"] as const;
export type ReadFileOutput = (typeof READ_FILE_OUTPUTS)[number];

/** Where each app's file is, for a person. */
export const READ_FILE_PLACE: Record<DocumentApp, string> = { google: "Google Drive", microsoft: "OneDrive" };

/** The most a file may be: by the size its app declares, then by the bytes as they arrive. A PDF may be this big. */
export const MAX_READ_FILE_BYTES = 10 * 1024 * 1024;
/**
 * The most an IMAGE may be: it goes to the model as a base64 data URI (a
 * third bigger again) inside one request, held in memory alongside its
 * bytes. A phone photo of a business card is well under.
 */
export const MAX_READ_FILE_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_READ_FILE_INSTRUCTIONS_CHARS = 2_000;
export const MAX_READ_FILE_COLUMNS = 20;
export const MAX_READ_FILE_COLUMN_CHARS = 60;
/** The most rows one file gives (a page of a contact list is well under). */
export const MAX_READ_FILE_ROWS = 200;
export const MAX_READ_FILE_CELL_CHARS = 500;
/** The most text a step's output carries. */
export const MAX_READ_FILE_TEXT_CHARS = 20_000;
/** The most of a PDF's own text a model is shown to find rows in. */
export const MAX_READ_FILE_PDF_TEXT_FOR_ROWS = 60_000;

/** A size in megabytes, for a sentence ("10 MB", "12.4 MB"). */
export function withMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 || Number.isInteger(mb) ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** What a file turned out to be, from its first bytes (never from its name or what its app says). */
export type ReadFileKind = "jpeg" | "png" | "webp" | "gif" | "bmp" | "pdf" | "heic" | "unknown";
/** The image types a vision model is given. */
export const READ_FILE_IMAGE_MIME: Record<"jpeg" | "png" | "webp" | "gif" | "bmp", string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
};
/** What the step reads, in words: for the drawer, the drafter and the sentence that refuses anything else. */
export const READ_FILE_TYPES_WORDS = "a JPEG, PNG, WebP, GIF or BMP image, or a PDF";
/** The size limits, in words. */
export const READ_FILE_SIZES_WORDS = "images up to 4 MB, PDFs up to 10 MB";

/** A file's kind from its first bytes. */
export function sniffFileKind(bytes: Uint8Array): ReadFileKind {
  const b = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpeg";
  if (b(0) === 0x89 && ascii(1, 4) === "PNG" && b(4) === 0x0d && b(5) === 0x0a) return "png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "gif";
  if (ascii(0, 2) === "BM" && bytes.length > 26) {
    // The header's own file size (little-endian, offset 2) must be the file's length, or at least a sane size, and its reserved bytes zero.
    const declared = (b(2) | (b(3) << 8) | (b(4) << 16) | (b(5) << 24)) >>> 0;
    const reservedZero = b(6) === 0 && b(7) === 0 && b(8) === 0 && b(9) === 0;
    if (reservedZero && (declared === bytes.length || (declared >= 26 && declared <= MAX_READ_FILE_BYTES))) return "bmp";
    return "unknown";
  }
  // "%PDF-" at the very start, after a UTF-8 byte-order mark at most.
  const pdfAt = b(0) === 0xef && b(1) === 0xbb && b(2) === 0xbf ? 3 : 0;
  if (ascii(pdfAt, pdfAt + 5) === "%PDF-") return "pdf";
  if (ascii(4, 8) === "ftyp" && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|heif)$/.test(ascii(8, 12))) return "heic";
  return "unknown";
}

/** A file id from what a person may paste: Google takes an id or a Drive/Docs link; Microsoft an item id. Null when it is neither. */
export function readFileIdFrom(app: DocumentApp, value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (app === "google") return googleFileIdFrom(value);
  const text = value.trim();
  return MICROSOFT_ITEM_ID_RE.test(text) ? text : null;
}

const COLUMN_RE = /^[A-Za-z][A-Za-z0-9 _.-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const hasTemplate = (value: unknown): boolean => typeof value === "string" && value.includes("{{");

export interface ReadFileConfigProblem {
  field: string;
  problem: string;
}

/**
 * "saved": the validator, at save -- a templated value is held to whatever
 * doesn't depend on what it resolves to. "resolved": the engine, on the
 * values a run sends. "installing": a shared plan arriving (its file didn't
 * travel, rule 4a): a step with no file is accepted, named to the
 * installer, and saved switched off.
 */
export type ReadFileCheckMode = "saved" | "resolved" | "installing";

/** The step's own rules, or null when its config is fine. The validator and the engine both call this. */
export function readFileConfigProblem(config: unknown, mode: ReadFileCheckMode): ReadFileConfigProblem | null {
  const c = isRecord(config) ? config : {};
  const resolved = mode === "resolved";
  const app = c.app;
  if (!(DOCUMENT_APPS as readonly unknown[]).includes(app)) {
    return { field: "app", problem: 'is "google" (a file in Google Drive) or "microsoft" (a file in OneDrive or SharePoint).' };
  }
  const file = c.file;
  if (file === undefined || file === null || file === "") {
    if (mode === "installing") return null;
    return { field: "file", problem: 'is required. Which file to read: "{{ loop.item.id }}" inside a loop over a folder\'s files, an earlier step\'s file id, or one file\'s id or link. Never make one up.' };
  }
  if (typeof file !== "string") return { field: "file", problem: "is the file's id or its link." };
  if (!hasTemplate(file) || resolved) {
    if (readFileIdFrom(app as DocumentApp, file) === null) {
      return app === "google"
        ? { field: "file", problem: `is a Google Drive file's id or its link (https://drive.google.com/file/d/...)${resolved ? `; it came out as ${JSON.stringify(file.slice(0, 60))}` : ""}.` }
        : { field: "file", problem: `is a OneDrive or SharePoint file's item id${resolved ? `; it came out as ${JSON.stringify(file.slice(0, 60))}` : ""}.` };
    }
  }

  const driveId = c.drive_id;
  if (driveId !== undefined && driveId !== null && driveId !== "") {
    if (app !== "microsoft") return { field: "drive_id", problem: "only goes with Microsoft: it picks a SharePoint or OneDrive document library." };
    if (typeof driveId !== "string" || ((!hasTemplate(driveId) || resolved) && !MICROSOFT_DRIVE_ID_RE.test(driveId.trim()))) {
      return { field: "drive_id", problem: "is a document library's drive id (it often starts with b!)." };
    }
  }

  const output = c.output ?? "text";
  if (!(READ_FILE_OUTPUTS as readonly unknown[]).includes(output)) {
    return { field: "output", problem: 'is "rows" (a list with the columns asked for, one row per person, line or item) or "text" (everything written in the file).' };
  }

  const instructions = c.instructions;
  if (instructions !== undefined && instructions !== null && typeof instructions !== "string") return { field: "instructions", problem: "is what to pull out of the file, in a sentence or two." };
  if (typeof instructions === "string" && !hasTemplate(instructions) && !resolved && instructions.length > MAX_READ_FILE_INSTRUCTIONS_CHARS) {
    return { field: "instructions", problem: `is ${withCommas(instructions.length)} characters; say what to pull out in at most ${withCommas(MAX_READ_FILE_INSTRUCTIONS_CHARS)}.` };
  }
  if (output === "rows" && (typeof instructions !== "string" || !instructions.trim()) && !Array.isArray(c.columns)) {
    return { field: "instructions", problem: 'is needed for rows: say what each row is ("one row per person on the card") or list the "columns".' };
  }

  const columns = c.columns;
  if (columns !== undefined && columns !== null) {
    if (!Array.isArray(columns) || columns.length === 0 || columns.length > MAX_READ_FILE_COLUMNS) {
      return { field: "columns", problem: `lists 1 to ${MAX_READ_FILE_COLUMNS} column names, like ["name", "company", "email", "phone"].` };
    }
    const seen = new Set<string>();
    for (const col of columns) {
      if (typeof col !== "string" || !COLUMN_RE.test(col.trim()) || col.trim().length > MAX_READ_FILE_COLUMN_CHARS) {
        return { field: "columns", problem: `has ${JSON.stringify(String(col).slice(0, 40))}; a column name starts with a letter and has letters, digits, spaces, _ . or - (at most ${MAX_READ_FILE_COLUMN_CHARS} characters).` };
      }
      const key = col.trim().toLowerCase();
      if (seen.has(key)) return { field: "columns", problem: `names "${col.trim()}" twice.` };
      seen.add(key);
    }
  }
  return null;
}

/**
 * Which file is read, and from which library, are never a run's INPUTS
 * (rule 5: what a webhook or a form sends is data, and must not pick a
 * file in somebody's Drive). Checked on the config AS WRITTEN, by the
 * validator at save and by the engine before it fills anything in.
 */
export function readFileSourceProblem(config: unknown): ReadFileConfigProblem | null {
  const c = isRecord(config) ? config : {};
  for (const field of ["file", "drive_id"] as const) {
    const value = c[field];
    if (typeof value !== "string" || !value.includes("{{")) continue;
    if (isStepOrLoopReference(value)) continue;
    return {
      field,
      problem: `can't come from a run's inputs or anything but an earlier step: a webhook or a form could then choose which file in somebody's ${field === "file" ? "Drive is read" : "SharePoint is read from"}. Pick it here, or take it whole from an earlier step ({{ steps.<id>.output.<field> }}) or the record a loop is on ({{ loop.item.id }}).`,
    };
  }
  return null;
}

/** What the app is asked to read: the step's resolved config, normalised. */
export interface ReadFileRequest {
  app: DocumentApp;
  /** The file's id (a pasted link already read down to it). */
  file: string;
  drive_id?: string;
  instructions: string;
  /** The columns asked for; empty when the model may name them (rows) or none are wanted (text). */
  columns: string[];
  output: ReadFileOutput;
}

/** A config that passed readFileConfigProblem("resolved"), as the request the app acts on. */
export function readFileRequestFrom(config: Record<string, unknown>): ReadFileRequest {
  const app = config.app as DocumentApp;
  const instructions = typeof config.instructions === "string" ? config.instructions.trim().slice(0, MAX_READ_FILE_INSTRUCTIONS_CHARS) : "";
  const columns = Array.isArray(config.columns) ? config.columns.filter((c): c is string => typeof c === "string").map((c) => c.trim()) : [];
  const request: ReadFileRequest = {
    app,
    file: readFileIdFrom(app, config.file) ?? String(config.file ?? ""),
    instructions,
    columns,
    output: config.output === "rows" ? "rows" : "text",
  };
  if (app === "microsoft" && typeof config.drive_id === "string" && config.drive_id.trim()) request.drive_id = config.drive_id.trim();
  return request;
}

/** A column name the model gave, made safe (when no columns were asked for). */
function cleanColumnName(value: string): string | null {
  const text = value.replace(/[^A-Za-z0-9 _.-]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_READ_FILE_COLUMN_CHARS);
  return text && /^[A-Za-z]/.test(text) ? text : null;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim().slice(0, MAX_READ_FILE_CELL_CHARS);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join("; ").slice(0, MAX_READ_FILE_CELL_CHARS);
  return "";
}

/**
 * The model's rows, held to the step's shape: only the named columns (or,
 * with none named, at most MAX_READ_FILE_COLUMNS clean names the model's
 * rows used), every value a one-line string within MAX_READ_FILE_CELL_CHARS,
 * a row with nothing in it dropped, at most MAX_READ_FILE_ROWS. Never
 * throws. Keys match the asked-for columns without regard to case.
 */
export function validateRows(raw: unknown, asked: readonly string[]): { rows: Record<string, string>[]; columns: string[]; cut: boolean } {
  const list = Array.isArray(raw) ? raw.filter(isRecord) : [];
  let columns = asked.slice(0, MAX_READ_FILE_COLUMNS);
  if (columns.length === 0) {
    const named: string[] = [];
    for (const row of list.slice(0, MAX_READ_FILE_ROWS)) {
      for (const key of Object.keys(row)) {
        const clean = cleanColumnName(key);
        if (clean && !named.some((n) => n.toLowerCase() === clean.toLowerCase())) named.push(clean);
        if (named.length >= MAX_READ_FILE_COLUMNS) break;
      }
      if (named.length >= MAX_READ_FILE_COLUMNS) break;
    }
    columns = named;
  }
  const rows: Record<string, string>[] = [];
  for (const row of list) {
    const lower = new Map(Object.entries(row).map(([k, v]) => [(cleanColumnName(k) ?? k).toLowerCase(), v]));
    const out: Record<string, string> = {};
    for (const col of columns) out[col] = cellText(lower.get(col.toLowerCase()));
    if (Object.values(out).some((v) => v !== "")) rows.push(out);
    if (rows.length >= MAX_READ_FILE_ROWS) break;
  }
  const kept = list.filter((row) => Object.values(row).some((v) => cellText(v) !== "")).length;
  return { rows, columns, cut: kept > rows.length };
}

/**
 * The connected-app call a read_file step makes, as a method and a path --
 * for judging whose account it reads (tester-reads.ts, rule 6) and for
 * describing it. Template parts of the config stay as written, the way the
 * tester reads a templated path.
 */
export function readFileCallShape(config: unknown): { method: string; path: string } {
  const c = isRecord(config) ? config : {};
  const raw = typeof c.file === "string" ? c.file.trim() : "";
  if (c.app === "microsoft") {
    const drive = typeof c.drive_id === "string" && c.drive_id.trim() ? `/v1.0/drives/${c.drive_id.trim()}` : "/v1.0/me/drive";
    return { method: "GET", path: `${drive}/items/${raw || "{item}"}/content` };
  }
  const id = (raw && googleFileIdFrom(raw)) || raw || "{fileId}";
  return { method: "GET", path: `/drive/v3/files/${id}` };
}

/**
 * create_document ("Make a document") -- a REAL document in the company's
 * own connected app: a Google Doc in Drive, or a Word document in OneDrive
 * or SharePoint. TypeScript only: the Python reference engine is frozen
 * (CLAUDE.md rule 4), and this step's goldens are recorded from this engine
 * (src/engine/goldens, `npm run test:engine:ts -- --record <name>`).
 *
 * config: {app, integration_id, connection_id, title, content | template
 * (+ replacements), folder?, drive_id?, also_pdf?} -- it fills templates or
 * makes plain documents; a template itself is written at DRAFT time.
 * -- document-step.ts holds every rule, shared with the validator.
 *
 * The engine checks the resolved config and asks the host, which makes the
 * document through the company's own connection (engineCreateDocument). It
 * never sees a credential or chooses a host. A write: in a TEST nothing is
 * made -- the output is a stand-in ({dry_run: true, would_create: {...}})
 * and a reference past it (the document's url) reads as TEST_PLACEHOLDER.
 *
 * format "csv" with mode "append" ADDS the rows to a CSV that exists
 * (`target`), read, merged and written back by the app (document-create.ts).
 * A test makes no call at all -- not even the read: it shows what it would
 * add ({dry_run: true, would_append: {...}}). A run with no rows to add
 * makes no call either, and says so.
 */
import { csvColumns, toCsv } from "../../lib/csv";
import { contentPreview, documentConfigProblem, documentRequestFrom } from "../../lib/document-step";
import { isHTTPError } from "../errors";
import { ValueError, isDict, pyGet, pyStr, pyStrip, pyTruthy } from "../py";
import { PLACEHOLDER_SEGMENT, containsPlaceholder, standIn } from "../templates";
import { get, type DriverContext } from "./common";

export async function runCreateDocument(config: unknown, ctx: DriverContext): Promise<unknown> {
  const cfg = isDict(config) ? config : {};
  // A test checks the settings with any placeholder from a held-back step
  // stood in for by a safe value, and shows the real text in what it would make.
  const checked = ctx.dryRun ? (standIn(cfg, PLACEHOLDER_SEGMENT) as Record<string, unknown>) : cfg;
  // A CSV's rows from a step a test held back: nothing to count yet, so checked as none (a header-only file).
  const rowsHeldBack = ctx.dryRun && cfg.format === "csv" && containsPlaceholder(cfg.rows);
  if (rowsHeldBack) {
    checked.rows = [];
    // A new CSV needs columns to be made with no rows; an append with none simply adds nothing (and keeps its
    // dedupe column, which a stand-in column list would refuse as "not one of the columns").
    if (cfg.mode !== "append" && (!Array.isArray(checked.columns) || checked.columns.length === 0)) checked.columns = ["(filled in when this runs for real)"];
  }
  const problem = documentConfigProblem(checked, "resolved");
  if (problem) throw new ValueError(`create_document's "${problem.field}" ${problem.problem}`);
  if (!pyTruthy(get(cfg, "integration_id"))) {
    throw new ValueError("This step doesn't say which connected app it uses. Open the step and pick the app, then run this again.");
  }
  const integrationId = pyStr(cfg.integration_id);
  // Autonome OS: the step names its app (integration_id: the Gadget's binding for the Drive or OneDrive) and may name
  // one connected account (connection_id). With none named, the host uses the plan owner's own account for that app,
  // never somebody else's and never "the first one" (src/host.ts documentAccount).
  const connectionId = typeof get(cfg, "connection_id") === "string" ? pyStrip(get(cfg, "connection_id") as string) : "";
  const request = documentRequestFrom(ctx.dryRun ? (checked as Record<string, unknown>) : cfg);

  if (ctx.dryRun) {
    // What it would make, with the real text (placeholders and all).
    const shown = documentRequestFrom({ ...checked, title: cfg.title, content: cfg.content });
    if (request.format === "csv" && request.mode === "append") {
      // What it would add, exactly as the new lines would be written (the
      // file's own header decides the final column order; nothing is read in a test).
      const rows = request.rows ?? [];
      const columns = request.columns && request.columns.length ? request.columns : csvColumns(rows, null);
      const lines = rowsHeldBack ? [] : toCsv(rows.slice(0, 3), request.columns ?? null).replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
      const wouldAppend: Record<string, unknown> = { app: request.app, target: pyStr(cfg.target), rows: rowsHeldBack ? null : rows.length, preview: lines.join("\n") };
      if (!rowsHeldBack && columns.length) wouldAppend.columns = columns;
      if (request.dedupe_column) wouldAppend.dedupe_column = request.dedupe_column;
      if (request.drive_id) wouldAppend.drive_id = request.drive_id;
      const out: Record<string, unknown> = { dry_run: true, app: request.app, format: "csv", mode: "append", would_append: wouldAppend };
      if (shown.title) out.title = shown.title;
      return out;
    }
    if (request.format === "csv") {
      // What the CSV would hold: its record count, its columns and its first lines, exactly as they would be written.
      const lines = rowsHeldBack ? [] : toCsv((request.rows ?? []).slice(0, 3), request.columns ?? null).replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
      const wouldCreate: Record<string, unknown> = { app: request.app, title: shown.title, format: "csv", rows: rowsHeldBack ? null : (request.rows ?? []).length, preview: lines.join("\n") };
      if (request.columns && request.columns.length && !rowsHeldBack) wouldCreate.columns = request.columns;
      if (request.folder) wouldCreate.folder = pyStr(cfg.folder);
      if (request.drive_id) wouldCreate.drive_id = request.drive_id;
      return { dry_run: true, app: request.app, title: shown.title, format: "csv", would_create: wouldCreate };
    }
    const wouldCreate: Record<string, unknown> = { app: request.app, title: shown.title, preview: contentPreview(typeof cfg.content === "string" ? cfg.content : null) };
    if (request.folder) wouldCreate.folder = pyStr(cfg.folder);
    if (request.drive_id) wouldCreate.drive_id = request.drive_id;
    if (request.template) {
      wouldCreate.from_template = pyStr(cfg.template);
      wouldCreate.replacements = Object.keys(request.replacements ?? {}).length;
    }
    if (request.also_pdf) wouldCreate.also_pdf = true;
    return { dry_run: true, app: request.app, title: shown.title, would_create: wouldCreate };
  }

  if (request.format === "csv" && request.mode === "append" && (request.rows ?? []).length === 0) {
    // Nothing to add: the file isn't read or touched.
    // The same keys a write answers with, so a later reference reads an empty value rather than failing
    // (text as "", never null, which a sentence would print as a word; the file's row count is unknown).
    return {
      document_id: "",
      url: "",
      title: request.title,
      app: request.app,
      format: "csv",
      mode: "append",
      appended: 0,
      skipped_duplicates: 0,
      rows_total: null,
      written: false,
      note: "There were no rows to add, so the file wasn't touched.",
    };
  }
  let body: unknown;
  try {
    body = await ctx.host.createDocument({ workflowId: ctx.workflowId, integration_id: integrationId, connection_id: connectionId, ...request }, ctx.site);
  } catch (err) {
    // 422 is the app saying the document couldn't be made, in words for the
    // person running the plan: the step's whole error.
    if (isHTTPError(err) && err.status === 422) {
      let reason: unknown = null;
      try {
        const parsed = JSON.parse(err.bodyText || "null");
        reason = isDict(parsed) ? parsed.error : null;
      } catch {
        reason = null;
      }
      if (typeof reason === "string" && pyStrip(reason)) throw new ValueError(pyStrip(reason));
    }
    throw err;
  }
  const out: Record<string, unknown> = {
    document_id: pyGet(body, "document_id"),
    url: pyGet(body, "url"),
    title: pyGet(body, "title", request.title),
    app: request.app,
  };
  for (const key of ["pdf_url", "pdf_note", "format", "rows", "mode", "appended", "skipped_duplicates", "rows_total", "written", "columns_added", "note"]) {
    const value = pyGet(body, key);
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out;
}

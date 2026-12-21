/**
 * read_file ("Read a file") -- reads ONE image or PDF from the company's own
 * connected Google Drive or OneDrive and turns what is written in it into
 * rows (the columns asked for) or text. TypeScript only: the Python
 * reference engine is frozen (CLAUDE.md rule 4), and this step's goldens are
 * recorded from this engine (src/engine/goldens).
 *
 * config: {app, integration_id, connection_id, file, drive_id?, instructions,
 * columns?, output} -- read-file-step.ts holds every rule, shared with the
 * validator and the app.
 *
 * The engine checks the resolved config and asks the host, which fetches the
 * file through the company's own connection and reads it (engineReadFile):
 * a PDF's own text first, an image through the vision job's model, metered
 * against the company's credit. The engine never sees a credential, chooses
 * a host or names a model. A READ: a test reads the file for real (and
 * spends credit); only a file id that comes from a step the test held back
 * isn't read (a simulated read with NOT_READ_IN_TEST_NOTE).
 */
import { readFileConfigProblem, readFileRequestFrom } from "../../lib/read-file-step";
import { isHTTPError } from "../errors";
import { ValueError, isDict, pyGet, pyStr, pyStrip, pyTruthy } from "../py";
import { NOT_READ_IN_TEST_NOTE, containsPlaceholder } from "../templates";
import { get, type DriverContext } from "./common";

export async function runReadFile(config: unknown, ctx: DriverContext): Promise<unknown> {
  const cfg = isDict(config) ? config : {};
  // A test, and which file to read comes from a step the test held back: not read.
  if (ctx.dryRun && (containsPlaceholder(cfg.file) || containsPlaceholder(cfg.drive_id))) {
    return { file: cfg.file ?? null, simulated: true, dry_run: true, note: NOT_READ_IN_TEST_NOTE };
  }
  const problem = readFileConfigProblem(cfg, "resolved");
  if (problem) throw new ValueError(`read_file's "${problem.field}" ${problem.problem}`);
  if (!pyTruthy(get(cfg, "integration_id"))) {
    throw new ValueError("This step doesn't say which connected app it reads from. Open the step and pick the app, then run this again.");
  }
  const integrationId = pyStr(cfg.integration_id);
  // Autonome OS: the step names its app (integration_id: the Gadget's binding for the Drive or OneDrive) and may name
  // one connected account (connection_id). With none named, the host uses the plan owner's own account for that app,
  // never somebody else's and never "the first one" (src/host.ts documentAccount).
  const connectionId = typeof get(cfg, "connection_id") === "string" ? pyStrip(get(cfg, "connection_id") as string) : "";
  const request = readFileRequestFrom(cfg);
  let body: unknown;
  try {
    body = await ctx.host.readFile({ workflowId: ctx.workflowId, integration_id: integrationId, connection_id: connectionId, ...request }, ctx.site);
  } catch (err) {
    // 422 is the app saying the file couldn't be read, in words for the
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
    rows: pyGet(body, "rows", []),
    text: pyGet(body, "text", ""),
    columns: pyGet(body, "columns", []),
    file_name: pyGet(body, "file_name"),
    file_type: pyGet(body, "file_type"),
    model: pyGet(body, "model"),
    found: pyGet(body, "found", false) === true,
  };
  for (const key of ["note", "cut"]) {
    const value = pyGet(body, key);
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out;
}

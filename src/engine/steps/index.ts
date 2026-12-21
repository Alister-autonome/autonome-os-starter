/**
 * STEP_DRIVERS: one function per `type`, each receiving the interpolated
 * config. for_each, route and branch run from a list of steps (run.ts), not
 * through a driver -- which is exactly why the step a loop or a rule carries
 * can't be one of them (STEPS_A_LOOP_CANNOT_CARRY).
 *
 * A raw-credential step ("nango_sync") used to exist in the Python: it put a
 * connection's real access token into the step's output. Removed entirely,
 * not discouraged, so a plan built before fails cleanly with "Unknown step
 * type" instead of leaking a credential. It does not exist here either.
 */
import { StepError } from "../errors";
import { pyStr, pyTruthy } from "../py";
import { assertStepTypesMatchValidator } from "../safety";
import { runAskAssistant, runBrowserRender, runCustomScript, runLlmGenerate, runSendMessage, runWebFind } from "./app-calls";
import { get, type Driver } from "./common";
import { runCreateDocument } from "./documents";
import { runReadFile } from "./read-file";
import { runHttpRequest, runSendEmail } from "./http-and-email";
import { runAppCall } from "./app-call";
import { runNangoProxy } from "./nango-proxy";
import { runAggregate, runCount, runDerive, runFilter, runGroupBy, runLookup, runMap, runSort } from "./transforms";

/**
 * Only reached from somewhere an approval cannot actually work: a for_each's
 * or a rule's carried step. run.ts pauses a top-level or branched approval
 * itself. A loop's partial progress isn't recorded item by item, so pausing
 * there would be a lie; it fails loudly instead (the validator refuses it at
 * save time; this is the belt to those braces).
 */
async function runAwaitApproval(config: unknown): Promise<unknown> {
  const id = get(config, "_step_id");
  throw new StepError(
    pyStr(pyTruthy(id) ? id : "await_approval"),
    "An approval step can't sit inside a 'for each' loop -- a loop's progress isn't recorded per item, so the run couldn't carry on from where it stopped without repeating work it had already done. Put the approval before or after the loop.",
  );
}

export const STEP_DRIVERS: Record<string, Driver> = {
  app_call: runAppCall,
  await_approval: runAwaitApproval,
  nango_proxy: runNangoProxy,
  llm_generate: runLlmGenerate,
  http_request: runHttpRequest,
  browser_render: runBrowserRender,
  web_find: runWebFind,
  send_email: runSendEmail,
  custom_script: runCustomScript,
  filter: runFilter,
  map: runMap,
  group_by: runGroupBy,
  count: runCount,
  derive: runDerive,
  aggregate: runAggregate,
  sort: runSort,
  lookup: runLookup,
  send_message: runSendMessage,
  ask_assistant: runAskAssistant,
  // TypeScript only: the Python reference is frozen (CLAUDE.md rule 4), and
  // this step's goldens are recorded from this engine (src/engine/goldens).
  create_document: runCreateDocument,
  read_file: runReadFile,
};

// The closed list, checked when the engine loads: a driver the validator
// doesn't allow, or an allowed type with no driver, is a deploy-time error.
assertStepTypesMatchValidator(Object.keys(STEP_DRIVERS));

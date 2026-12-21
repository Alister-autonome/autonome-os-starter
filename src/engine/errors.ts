/**
 * The engine's own exceptions, and the way any exception crosses a durable
 * step boundary (a Cloudflare Workflow step persists a JSON value, not an
 * Error, so a failure is written down as data and turned back into the same
 * class on the other side -- otherwise "a ValueError is never retried" and
 * "a 404 is never retried" would quietly stop being true after a replay).
 */
import { AttributeError, IndexError, KeyError, PyError, PyTypeError, ValueError, isPy, pySlice } from "./py";

/** workflow_interpreter.py StepError: a step failed, and says which. Subject to the step's on_failure. */
export class StepError extends PyError {
  constructor(
    readonly stepId: string,
    message: string,
  ) {
    super("StepError", message);
  }
}

/**
 * workflow_interpreter.py MissingReference: a `{{ }}` reference that names
 * something the run doesn't have. Still a KeyError (so every place that
 * treats a missing reference as the step's failure keeps doing so), whose
 * words are a sentence naming the step and the part that wasn't there,
 * rather than the quoted path a person used to see.
 */
export class MissingReference extends KeyError {
  constructor(
    readonly token: string,
    readonly sentence: string,
    /** Which way it was missing (templates.ts missingReference): the plan's outputs read it. */
    readonly kind: string = "unknown",
  ) {
    super(token);
    this.message = sentence;
  }
}

/**
 * A send_email step through the Mail block whose recipients include somebody outside the company, with no approval yet
 * (the host answered {needs_approval}). run.ts turns it into ApprovalRequired for this step (a top-level or branched step),
 * so the run pauses with the ordinary approval doors and, approved, runs THIS step again with `approved`. Inside a loop or
 * a rule nothing can wait, so executeStep turns it into the step's failure with LOOP_SENTENCE.
 */
export class EmailNeedsApproval extends Error {
  static readonly LOOP_SENTENCE =
    "This email goes to people outside the company, so it waits for an approval, and a step inside a loop can't wait. Send one email after the loop instead, or send it only to people in the company.";
  constructor(
    readonly outside: number,
    readonly prompt: string,
  ) {
    super(prompt);
    this.name = "EmailNeedsApproval";
  }
}

export function isEmailNeedsApproval(err: unknown): err is EmailNeedsApproval {
  return err instanceof EmailNeedsApproval;
}

/**
 * Raised by an await_approval step to stop the run where it stands.
 *
 * Not an error, and deliberately not handled by on_failure: a step that says
 * "a person decides this" has not failed, and letting a workflow declare
 * on_failure: "continue" for it would turn the one control a person has over
 * a run into a suggestion.
 */
export class ApprovalRequired extends Error {
  constructor(
    readonly stepId: string,
    readonly prompt: string,
  ) {
    super(prompt);
    this.name = "ApprovalRequired";
  }
}

/**
 * requests.exceptions.HTTPError: an answer with a status of 400 or more.
 *
 * The message never carries a full URL -- only the path and query, which say
 * WHICH call failed without saying WHERE it is hosted (the Nango host leaked
 * into an operator's error once; see raise_for_status_with_body).
 */
export class HTTPError extends PyError {
  constructor(
    readonly status: number,
    message: string,
    /** The answer's body, for a caller that reads a structured error out of it (browser_render's 422). */
    readonly bodyText: string = "",
    readonly headers: Record<string, string> = {},
  ) {
    super("HTTPError", message);
  }

  header(name: string): string | null {
    const wanted = name.toLowerCase();
    for (const [k, v] of Object.entries(this.headers)) if (k.toLowerCase() === wanted) return v;
    return null;
  }
}

/** The sentence raise_for_status_with_body writes, in one place so every host words it the same. */
export function httpErrorMessage(status: number, method: string, pathAndQuery: string, text: string): string {
  return `${status} error calling ${method} ${pathAndQuery}: ${pySlice(text, 0, 500)}`;
}

/**
 * A network failure with no answer at all: requests' Timeout and
 * ConnectionError. These are the failures `is_transient_failure` retries.
 */
export class TransportError extends PyError {
  constructor(kind: "Timeout" | "ConnectionError", message: string) {
    super(kind, message);
  }
}

export function isStepError(err: unknown): err is StepError {
  return isPy(err, "StepError") && typeof (err as { stepId?: unknown }).stepId === "string";
}

export function isHTTPError(err: unknown): err is HTTPError {
  return isPy(err, "HTTPError") && typeof (err as { status?: unknown }).status === "number";
}

export function isTransportError(err: unknown): boolean {
  return isPy(err, "Timeout", "ConnectionError");
}

export function isApprovalRequired(err: unknown): err is ApprovalRequired {
  return err instanceof Error && err.name === "ApprovalRequired" && typeof (err as { stepId?: unknown }).stepId === "string";
}

export type SerializedError =
  | { cls: "StepError"; stepId: string; message: string }
  | { cls: "HTTPError"; status: number; message: string; bodyText: string; headers: Record<string, string> }
  | { cls: "KeyError"; key: string }
  | { cls: "MissingReference"; token: string; sentence: string; kind: string }
  | { cls: "Py"; pyName: string; message: string }
  | { cls: "Error"; name: string; message: string };

export function serializeError(err: unknown): SerializedError {
  if (isStepError(err)) return { cls: "StepError", stepId: err.stepId, message: err.message };
  if (isHTTPError(err)) return { cls: "HTTPError", status: err.status, message: err.message, bodyText: err.bodyText ?? "", headers: err.headers ?? {} };
  if (err instanceof MissingReference) return { cls: "MissingReference", token: err.token, sentence: err.sentence, kind: err.kind };
  if (isPy(err, "KeyError") && typeof (err as KeyError).key === "string") return { cls: "KeyError", key: (err as KeyError).key };
  if (isPy(err)) return { cls: "Py", pyName: err.pyName, message: err.message };
  if (err instanceof Error) return { cls: "Error", name: err.name, message: err.message };
  return { cls: "Error", name: "Error", message: String(err) };
}

export function deserializeError(data: SerializedError): Error {
  switch (data.cls) {
    case "StepError":
      return new StepError(data.stepId, data.message);
    case "HTTPError":
      return new HTTPError(data.status, data.message, data.bodyText, data.headers);
    case "KeyError":
      return new KeyError(data.key);
    case "MissingReference":
      return new MissingReference(data.token, data.sentence, data.kind);
    case "Py":
      if (data.pyName === "ValueError") return new ValueError(data.message);
      if (data.pyName === "IndexError") return new IndexError(data.message);
      if (data.pyName === "TypeError") return new PyTypeError(data.message);
      if (data.pyName === "AttributeError") return new AttributeError(data.message);
      if (data.pyName === "Timeout" || data.pyName === "ConnectionError") return new TransportError(data.pyName, data.message);
      return new PyError(data.pyName, data.message);
    default: {
      const err = new Error(data.message);
      err.name = data.name;
      return err;
    }
  }
}

/** `f"{type(err).__name__}: {err}"` -- how a refused run is written down. */
export function describeError(err: unknown): string {
  if (isPy(err)) return `${err.pyName}: ${err.message}`;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return `Error: ${String(err)}`;
}

/** `str(err)`. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

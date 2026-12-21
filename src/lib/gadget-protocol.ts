/**
 * The contract between the engine and the Autonome gadget (blueprints/autonome-workflows).
 *
 * A run's app calls do not leave this Worker with a credential. The engine asks the gadget that started
 * the run, through a hook the gadget registered with the Autonome gatekeeper and a person switched on in
 * Connections, and the gadget makes the call on its own gatekeeper session (`env[binding][method]`). Reads
 * are the OS's observations and writes wait in the OS's approval queue, so the accounts used are the ones
 * bound to that gadget.
 *
 * The blueprint cannot import this file (a bundled blueprint is self-contained), so it carries a copy of
 * the shapes in `files/lib/protocol.ts`. `scripts/gadget-protocol.test.mts` reads both and fails when the
 * constants or the interface text drift apart.
 */

/** Bumped when the shape of a call or its answer changes. A gadget on another version is refused, not guessed at. */
export const GADGET_PROTOCOL_VERSION = 1;

/** What the engine sends the gadget for one app step. Names and arguments only; the gadget holds the credentials. */
export interface GadgetCall {
  version: typeof GADGET_PROTOCOL_VERSION;
  /** The Workflow instance, so the gadget's activity ties to a run. */
  runId: string;
  planId: string;
  /** The gadget's own binding name, for example GMAIL. Never AUTONOME, SCHEDULE or the gadget itself. */
  binding: string;
  method: string;
  /** An array is the method's positional arguments; anything else is its single argument. */
  args: unknown;
}

/** The gadget's answer: plain JSON. A refusal or a failure is a thrown Error with a sentence, never a value. */
export interface GadgetCallAnswer {
  version: typeof GADGET_PROTOCOL_VERSION;
  kind: "read" | "write";
  /** The method's result as JSON, with a gatekeeper's cursors read to the end (up to the caps below). */
  value: unknown;
  /** True when a cap cut the value short. */
  truncated: boolean;
}

/** Bindings that are the gadget's own plumbing, never an app. A step naming one is refused. */
export const INFRASTRUCTURE_BINDINGS: readonly string[] = ["AUTONOME", "SCHEDULE", "GADGET", "GIT"];

/** At most this many items are read out of a gatekeeper cursor into one step's output. */
export const MAX_CURSOR_ITEMS = 500;
/** A step's output is cut at about this many characters of JSON. */
export const MAX_ANSWER_CHARS = 700_000;

/** The same read/write split the durable layer uses (DurableHost.appCall): the first word of the method. */
export const READ_METHOD = /^(get|list|search|read|find|lookup|verify|browse|scrape|extract|screenshot|check)/i;

export const isReadMethod = (method: string): boolean => READ_METHOD.test(method);

/** A binding or method name as a gatekeeper session would have it: a letter, then letters, digits and underscores; no dots, brackets or leading underscore. */
export const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export const NO_GADGET_SENTENCE =
  "This run was not started from an Autonome Gadget, so it has no connected apps to use. Open the Flow in the Autonome Gadget and run it there.";
export const GADGET_OFF_SENTENCE =
  "The link between this Gadget and Autonome is off. Ask an Admin to switch it back on.";

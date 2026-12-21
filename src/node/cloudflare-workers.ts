/**
 * What this starter imports from "cloudflare:workers", for Node. The Node build aliases that module to this file
 * (scripts/build-node.mjs, vitest.config.ts), so the Durable Object class runs unchanged.
 */
export class DurableObject<Env = unknown> {
  constructor(
    protected readonly ctx: DurableObjectState,
    protected readonly env: Env,
  ) {}
}

/** Cloudflare Workflows don't exist in Node: src/node/runner.ts runs the same engine steps durably instead. */
export class WorkflowEntrypoint<Env = unknown> {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: Env,
  ) {}
}

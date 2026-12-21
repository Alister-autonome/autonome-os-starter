# The workflow engine

A plan is data (a list of steps), and this one interpreter runs every plan. It never holds a credential: each thing a
step does outside the engine goes through the `EngineHost` interface in `host.ts`. This starter's host is
[`src/flows/host.ts`](../flows/host.ts).

- `run.ts` runs a plan. `steps/` has one driver per step type. `durable.ts` and `workflow.ts` put every outside effect
  inside a Cloudflare Workflow step, so a retried run never repeats one.
- `../lib/workflow-schema.ts` is the validator: what may be saved.
- To change behaviour, edit it here, then run `pnpm test:engine`. It replays 143 recorded scenarios and shows any
  difference. `RECORD=<name> pnpm test:engine` re-records one in `engine-tests/goldens`; read the diff first.

To add an app, add a Gatekeeper in `src/flows/gatekeepers.ts`. You shouldn't need to touch the engine.

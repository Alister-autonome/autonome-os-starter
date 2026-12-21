# Workflows

Open **Workflow Builder** in the Studio. Pick a ready-made conversion or start from scratch, paste data or choose a file,
and press **Test**. A test changes nothing, and works without signing in. Sign in to save a workflow or run it for real.

## How it fits together

| File | What it does |
| :--- | :--- |
| `src/flows/gatekeepers.ts` | The apps and actions a step can use. **Add your own here.** |
| `src/flows/tables.ts` | Reads and writes CSV, TSV, JSON and Markdown, and changes column types |
| `src/flows/charts.ts` | Turns rows into plain JSON chart specs (`bar`, `line`, `pie`) rendered in the builder |
| `src/flows/rules.ts` | What may be saved, including "approval before any change" |
| `src/flows/host.ts` | Connects the engine to this workspace: web addresses, AI, approvals |
| `src/flows/runs.ts` | Starting, pausing, approving, live progress, dedupe clearing, and keeping runs |
| `src/flows/triggers.ts` | Schedules (cron, 15-min min, skip-while-running, 3-failure auto-pause) and webhook triggers |
| `src/flows/schedule-time.ts` | Pure zero-dependency `Intl` 5-field cron calculator (DST-safe) |
| `src/flows/versions.ts` | Version history (up to 30 distinct saves per workflow) and plain-English step diffs |
| `src/flows/suggestions.ts` | Rule-based workflow suggestions (zero AI calls) |
| `src/flows/run-summary.ts` | Condenses large runs and test results for agents (`compact: true`) |
| `src/flows/gallery.ts` | The ready-made workflows |
| `src/flows/builder-ui.ts` | The visual canvas (including inline Spectrum 2 SVG chart rendering) |
| `src/engine/` | The engine that runs every plan. You rarely need to touch it. |

## Charts as data

Use the **Make a chart** step (`CONVERT.makeChart`) to turn rows into a plain JSON chart description (`bar`, `line`, or `pie`). Numbers formatted as currency (`$1,240.00`, `(50.00)`) are converted cleanly; non-numeric rows are skipped and counted in `notes`; at most 25 points are shown by default (capped at 100). The builder renders the chart inline as Spectrum 2 SVG in both light and dark themes.

The ready-made **Totals by customer** workflow includes a bar chart step so you can try it immediately.

## Collaborate with AI agents over `/mcp`

Agents can build, validate, test, save, and start workflows through `/mcp`, inspired by OpenFilm's collaborative workflow model:

| Tool | Access | What it does |
| :--- | :--- | :--- |
| `list_gatekeepers` | Open demo / key | Lists step types, Gatekeepers (including connected MCP servers), collections, and gallery workflows |
| `check_flow` | Open demo / key | Validates a definition and approval rules, returning `needsApproval`, human-readable step descriptions, and rule-based `suggestions` |
| `test_flow` | Open demo (`definition` only) / key | Dry-runs a workflow without changing anything (supports `forEachLimit` and `compact: true` for condensed agent summaries) |
| `list_flows` | `MCP_API_KEY` | Lists saved workflows |
| `get_flow` | `MCP_API_KEY` | Reads one saved workflow and its sample data |
| `save_flow` | `MCP_API_KEY` | Creates or updates a saved workflow (records a version attributed to `mcp-agent`; enforces all Gatekeeper and approval rules) |
| `delete_flow` | `MCP_API_KEY` | Deletes a workflow, its schedule, webhook, version history, finished runs, and dedupe keys (refuses while a run is running or waiting) |
| `run_flow` | `MCP_API_KEY` | Starts a real run; pauses when it reaches `await_approval` and returns `requiresHumanApproval: true` |
| `list_flow_runs` | `MCP_API_KEY` | Lists runs, optionally filtered by `flowId`, `status`, and `limit` |
| `get_flow_run` | `MCP_API_KEY` | Reads a run's status, step outputs, data problems, charts, approval prompt, and optional `compact: true` summary |
| `get_flow_schedule` | `MCP_API_KEY` | Reads a saved workflow's cron schedule, next run time, and auto-pause state |
| `set_flow_schedule` | `MCP_API_KEY` | Creates, updates, or pauses a workflow's 5-field cron schedule (enforces 15-min minimum) |
| `list_flow_versions` | `MCP_API_KEY` | Lists up to 30 saved versions with `savedBy`, timestamp, and plain-English step diff |
| `restore_flow_version` | `MCP_API_KEY` | Restores a prior version as a new saved revision |
| `clear_flow_dedupe` | `MCP_API_KEY` | Clears remembered dedupe keys for a whole workflow or a single `stepId` |

Authenticated clients can also read `autonome://flows`, `autonome://flows/<id>`, and `autonome://runs/<id>` via MCP resources.

There is deliberately **no** approve or decide tool on `/mcp`. Agents can draft, test, chart, and start runs, while a signed-in human always reviews and approves changes in the Studio UI.

## Add a Gatekeeper

Add an entry to `BUILT_IN`. The builder draws its form and card from what you write, so there is no screen to build:

```ts
const SLACK: Gatekeeper = {
  binding: "SLACK",
  label: "Slack",
  methods: {
    postMessage: {
      label: "Post a message",
      hint: "Sends a line to a channel",
      kind: "write", // waits for approval, and is held back in a test
      sentence: (a) => `Posts to ${a.channel}`,
      fields: [
        { key: "channel", label: "Channel", type: "text", required: true },
        { key: "text", label: "Message", type: "value", required: true },
      ],
      run: async (a, ctx) => { /* call the API; return plain JSON */ },
    },
  },
};
```

Add `"SLACK.postMessage"` to `PALETTE` in `builder-ui.ts` to offer it under **Add a step**. A later step reads its answer
as `{{ steps.<id>.output.result }}`. Every MCP server you connect is already a Gatekeeper.

## Approvals

- A step that changes anything must have a **Wait for approval** step before it. This is checked on saving, again when a
  run starts, and once more at the step itself.
- An approval that has its own "only when" rule doesn't count, because it could be skipped.
- One approval covers the rest of that run. What was approved is what runs, even if the workflow is edited meanwhile.
- An MCP tool counts as reading only if its name starts with a whole read word: `get_invoice`, `listFiles`, `search`.
  `checkout` and `getOrCreate` count as changes. The server chooses those names, so connect only servers you trust.

## Schedules and webhook triggers

- **Schedules (`GET`/`PUT /api/flows/:id/schedule`):** Standard 5-field cron evaluated in any IANA time zone with a DST-safe zero-dependency `Intl` calculator (`src/flows/schedule-time.ts`). Runs on Cloudflare via a per-minute Cron Trigger (`* * * * *`) and on self-hosted Node via `startScheduler()` (60 s interval).
  - Minimum cadence: **15 minutes** (`MIN_SCHEDULE_INTERVAL_MINUTES = 15`).
  - Up to **100** active schedules per workspace (`MAX_ACTIVE_SCHEDULES = 100`).
  - Skips a due slot if a real run for the same workflow is still running or waiting for approval.
  - Auto-pauses after **3 consecutive failed runs** (`AUTO_PAUSE_AFTER_FAILURES = 3`).
- **Webhook triggers (`POST /webhooks/flows/:flowId`):** Manage the secret in the builder or via `GET`/`POST`/`DELETE /api/flows/:id/webhook`.
  - Secrets are stored only as SHA-256 hashes and verified in constant time via `Authorization: Bearer <secret>` or `X-Webhook-Secret`.
  - Rate-limited to 60 requests/min and capped at `MAX_INPUT_CHARS` (413 when exceeded). Accepts a JSON object or raw text for single-input workflows and returns `202 { runId, status, requiresApproval }`.
  - Approval rules still apply: a workflow with writes starts and pauses at its `await_approval` step for a signed-in human to approve.

## Version history, suggestions, and run summaries

- **Version history (`GET /api/flows/:id/versions`, `POST /api/flows/:id/versions/:versionId/restore`):** Keeps up to 30 distinct saves per workflow, deduplicated by canonical SHA-256 hash. Each entry records `savedBy` (e.g. the owner or `mcp-agent`), timestamp, and a plain-English step diff (`planChangeSummary`).
- **Rule-based suggestions (`src/flows/suggestions.ts`):** Returned by `POST /api/flows/check` and `check_flow` with zero AI calls. Flags loops missing `dedupe_key` (`dont_repeat_records`), write loops without `max_per_second` (`pace_write_loop`), flaky reads without `retry_policy` (`retry_flaky_reads`), unreachable rules after `always` (`rule_never_fires`), and unnamed steps (`name_unnamed_steps`).
- **Compact run summaries (`src/flows/run-summary.ts`):** Pass `compact: true` to `test_flow` or `get_flow_run` on `/mcp` to collapse large lists at every depth to an example plus a total count and truncate long strings, keeping agent context small.
- **Dedupe clearing (`GET`/`DELETE /api/flows/:id/dedupe`):** View counts and clear remembered dedupe keys for the whole workflow or one `?stepId=...` without deleting the workflow.

## Limits

- About 1 MB of data a run. The last 50 finished runs are kept, with their data.
- "Never repeat for the same" keys are kept for good, so each workflow remembers what it has done. You can inspect and clear them per workflow or per step in the builder, via `/api/flows/:id/dedupe`, or with `clear_flow_dedupe` on `/mcp`. Deleting the workflow also forgets them. A run declined at its first approval gives its keys back; one that fails or is declined after a later approval keeps the keys it claimed before then, so those records count as done.
- A test goes through at most 20 records in a loop that asks AI once per record (3 for a visitor), to keep the cost of a test small.
- Schedules run at most every 15 minutes (up to 100 active per workspace) and auto-pause after 3 consecutive failures.
- The engine also knows steps this starter has no service for (Google and Microsoft files, chat messages, a browser, custom code). `src/flows/host.ts` lists them: write the method, then allow the step type in `rules.ts`.

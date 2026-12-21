/** `node dist/server.mjs`: settings come from the environment (see docs/SELF_HOSTING.md). */
import { join } from "node:path";
import { startServer } from "./server.js";

const vars = process.env;
const app = startServer({
  database: vars.DATABASE_PATH ?? join(vars.DATA_DIR ?? "./data", "autonome.sqlite"),
  port: Number(vars.PORT ?? 8787),
  host: vars.HOST,
  vars,
});

app.ready.then((port) => {
  console.log(JSON.stringify({ level: "info", message: `Autonome OS is listening on port ${port}` }));
  if (vars.AUTH_REQUIRED !== "true") {
    console.warn(JSON.stringify({ level: "warn", message: "AUTH_REQUIRED isn't true: anyone who can reach this server can use it. Set AUTH_REQUIRED=true before you put real data in." }));
  }
});

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    app.close().then(() => process.exit(0), () => process.exit(1));
  });
}

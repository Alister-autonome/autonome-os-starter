// Bundles the Node server into dist/server.mjs: one file, no node_modules needed at run time.
import { build } from "esbuild";

await build({
  entryPoints: ["src/node/main.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  alias: { "cloudflare:workers": "./src/node/cloudflare-workers.ts" },
  // Some dependencies still call require() for Node built-ins.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: "warning",
});

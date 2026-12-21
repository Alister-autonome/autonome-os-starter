// Bundles src/flows/builder-client.ts into src/flows/builder-ui.generated.ts so `wrangler deploy`
// needs no extra build step while the builder UI stays strict TypeScript.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export async function bundleBuilderClient() {
  const result = await build({
    entryPoints: [resolve(ROOT, "src/flows/builder-client.ts")],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    minify: false,
    logLevel: "warning",
  });
  return result.outputFiles[0].text.trim();
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const code = await bundleBuilderClient();
  const out = `// Generated from src/flows/builder-client.ts by scripts/build-builder.mjs. Do not edit by hand.\nexport const FLOW_JS: string = ${JSON.stringify(code)};\n`;
  writeFileSync(resolve(ROOT, "src/flows/builder-ui.generated.ts"), out, "utf8");
}

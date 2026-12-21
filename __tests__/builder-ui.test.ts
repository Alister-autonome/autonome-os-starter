import { expect, it } from "vitest";
import { bundleBuilderClient } from "../scripts/build-builder.mjs";
import { FLOW_JS } from "../src/flows/builder-ui.js";
import { call, makeApp } from "./helpers.js";

it("serves a builder script bundled from builder-client.ts that parses, escapes dynamic ids, and renders charts", async () => {
  expect(FLOW_JS).toBe(await bundleBuilderClient());
  expect(() => new Function(FLOW_JS)).not.toThrow();
  expect(FLOW_JS).toContain("esc(id)");
  expect(FLOW_JS).toContain("function chartHtml(chart)");
  const { handler, env } = makeApp({ AUTH_REQUIRED: "true" });
  const script = await call(handler, env, "/flow-builder.js");
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(await (await call(handler, env, "/")).text()).toContain('src="/flow-builder.js"');
});

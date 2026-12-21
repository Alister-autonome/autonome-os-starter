/**
 * app_call: Call an external connected app or gatekeeper binding directly
 * through its Cloudflare OS gatekeeper session (env[binding]).
 *
 * config: { binding, method, args? }
 */
import { ValueError, pyStrip, pyTruthy } from "../py";
import type { DriverContext } from "./common";
import { get } from "./common";

export async function runAppCall(config: unknown, ctx: DriverContext): Promise<unknown> {
  const cfg = (config && typeof config === "object" ? config : {}) as Record<string, unknown>;
  const rawBinding = get(cfg, "binding");
  if (!pyTruthy(rawBinding) || typeof rawBinding !== "string" || !pyStrip(rawBinding)) {
    throw new ValueError("This step doesn't say which gatekeeper binding it uses. Open the step and pick the binding.");
  }
  const rawMethod = get(cfg, "method");
  if (!pyTruthy(rawMethod) || typeof rawMethod !== "string" || !pyStrip(rawMethod)) {
    throw new ValueError("This step doesn't name a method to call on the gatekeeper. Open the step and pick the method.");
  }
  const binding = pyStrip(rawBinding);
  const method = pyStrip(rawMethod);
  const args = get(cfg, "args");

  return ctx.host.appCall(
    {
      binding,
      method,
      args: args !== undefined && args !== null ? args : {},
      dryRun: ctx.dryRun,
      // System Blocks v2 (the Engine block): a pipeline's write is staged for approval, never sent by the run itself.
      ...(get(cfg, "stage") === true ? { stage: true } : {}),
    },
    ctx.site,
  );
}

import { createAutonomeHandler } from "../src/handler.js";
import { createTestStore } from "../src/node/test-store.js";
import type { AutonomeEnv } from "../src/types.js";

export const ORIGIN = "https://starter.example";

export function makeApp(vars: Partial<AutonomeEnv> = {}) {
  const store = createTestStore();
  const env: AutonomeEnv = {
    WORKSPACE_STORE: {} as DurableObjectNamespace,
    AI: { run: async () => ({ response: '{"reply":"Done","actions":[]}' }) },
    ...vars,
  };
  const handler = createAutonomeHandler(() => store);
  return { handler, env };
}

type Handler = (request: Request, env: AutonomeEnv) => Promise<Response>;

export function call(handler: Handler, env: AutonomeEnv, path: string, body?: unknown, headers: Record<string, string> = {}, method = body === undefined ? "GET" : "POST") {
  return handler(
    new Request(ORIGIN + path, {
      method,
      headers: { "content-type": "application/json", Origin: ORIGIN, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
}

/** Makes an account and returns its session cookie ("" when refused). */
export async function signUp(handler: Handler, env: AutonomeEnv, email = "owner@example.com") {
  const res = await call(handler, env, "/api/auth/sign-up/email", { name: "Test", email, password: "password12345" });
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, cookie };
}

/** The same handler, signed in as the workspace's owner. */
export async function asOwner(handler: Handler, env: AutonomeEnv): Promise<Handler> {
  const { cookie } = await signUp(handler, env);
  return (request, e) => {
    const headers = new Headers(request.headers);
    headers.set("cookie", cookie);
    return handler(new Request(request, { headers }), e);
  };
}

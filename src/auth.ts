import { betterAuth } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import type { AuthOpPayload } from "./auth-store-ops.js";
import type { AutonomeEnv, StoreFetcher } from "./types.js";

const DEFAULT_FALLBACK_SECRET =
  "autonome-os-starter-demo-secret-set-BETTER_AUTH_SECRET-in-cloudflare";

async function authStoreOp<T>(
  store: StoreFetcher,
  origin: string,
  payload: AuthOpPayload,
): Promise<T> {
  const res = await store.fetch(
    `https://store/internal/auth/op?origin=${encodeURIComponent(origin)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw new Error(`Auth store error (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { result: T };
  return data.result;
}

export function workspaceStoreAdapter(store: StoreFetcher, origin: string) {
  return createAdapterFactory({
    config: {
      adapterId: "workspace-store-sqlite",
      adapterName: "Autonome WorkspaceStore SQLite Adapter",
      usePlural: false,
      supportsJSON: true,
      supportsDates: false,
      supportsBooleans: true,
      supportsArrays: true,
      debugLogs: false,
    },
    adapter: () => ({
      create: async ({ model, data }) =>
        await authStoreOp<typeof data>(store, origin, {
          op: "create",
          model,
          data: data as Record<string, unknown>,
        }),
      findOne: async ({ model, where }) =>
        await authStoreOp<any>(store, origin, {
          op: "findOne",
          model,
          where: where as AuthOpPayload["where"],
        }),
      findMany: async ({ model, where, sortBy, limit, offset }) =>
        await authStoreOp<any[]>(store, origin, {
          op: "findMany",
          model,
          where: where as AuthOpPayload["where"],
          sortBy,
          limit,
          offset,
        }),
      count: async ({ model, where }) =>
        await authStoreOp<number>(store, origin, {
          op: "count",
          model,
          where: where as AuthOpPayload["where"],
        }),
      update: async ({ model, where, update }) =>
        await authStoreOp<any>(store, origin, {
          op: "update",
          model,
          where: where as AuthOpPayload["where"],
          update: update as Record<string, unknown>,
        }),
      updateMany: async ({ model, where, update }) =>
        await authStoreOp<number>(store, origin, {
          op: "updateMany",
          model,
          where: where as AuthOpPayload["where"],
          update: update as Record<string, unknown>,
        }),
      delete: async ({ model, where }) => {
        if (!where || where.length === 0) return;
        await authStoreOp<unknown>(store, origin, {
          op: "delete",
          model,
          where: where as AuthOpPayload["where"],
        });
      },
      deleteMany: async ({ model, where }) =>
        await authStoreOp<number>(store, origin, {
          op: "deleteMany",
          model,
          where: where as AuthOpPayload["where"],
        }),
    }),
  });
}

export function isAuthRequired(env: AutonomeEnv): boolean {
  return String(env.AUTH_REQUIRED || "").trim().toLowerCase() === "true";
}

export function createAuth(store: StoreFetcher, env: AutonomeEnv, origin: string) {
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim()) {
    socialProviders.github = {
      clientId: env.GITHUB_CLIENT_ID.trim(),
      clientSecret: env.GITHUB_CLIENT_SECRET.trim(),
    };
  }
  if (env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET.trim(),
    };
  }

  return betterAuth({
    appName: env.WORKSPACE_NAME || "Autonome OS",
    baseURL: origin,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET?.trim() || DEFAULT_FALLBACK_SECRET,
    database: workspaceStoreAdapter(store, origin),
    emailAndPassword: {
      enabled: true,
    },
    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
  });
}

export async function getSessionFromRequest(
  store: StoreFetcher,
  env: AutonomeEnv,
  origin: string,
  request: Request,
): Promise<{
  user: { id: string; name: string; email: string; image?: string | null };
  session: { id: string; expiresAt: Date | string };
} | null> {
  try {
    const auth = createAuth(store, env, origin);
    const session = await auth.api.getSession({
      headers: request.headers,
    });
    return session as {
      user: { id: string; name: string; email: string; image?: string | null };
      session: { id: string; expiresAt: Date | string };
    } | null;
  } catch {
    return null;
  }
}

export async function getAuthPublicStatus(
  store: StoreFetcher,
  env: AutonomeEnv,
  origin: string,
  request: Request,
) {
  const sessionData = await getSessionFromRequest(store, env, origin, request);
  return {
    authRequired: isAuthRequired(env),
    hasCustomSecret: Boolean(env.BETTER_AUTH_SECRET?.trim()),
    providers: {
      email: true,
      github: Boolean(env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim()),
      google: Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()),
    },
    user: sessionData?.user ?? null,
    sessionActive: Boolean(sessionData?.session),
  };
}

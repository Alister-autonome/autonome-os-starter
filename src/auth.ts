import { betterAuth } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import { APIError } from "better-auth/api";
import type { AuthOpPayload } from "./auth-store-ops.js";
import type { AutonomeEnv, StoreFetcher } from "./types.js";

interface StoredUser {
  id: string;
  email?: string;
  createdAt?: string;
}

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

/**
 * Whether a signed-out visitor is turned away. A new workspace is open (demo mode) only until its first account is
 * made; from then on it belongs to its owner, whatever AUTH_REQUIRED says. Set AUTH_REQUIRED=true to lock it from the
 * start.
 */
export async function isLocked(store: StoreFetcher, env: AutonomeEnv, origin: string): Promise<boolean> {
  if (isAuthRequired(env)) return true;
  return (await firstUser(store, origin)) !== null;
}

function allowedEmails(env: AutonomeEnv): string[] {
  return String(env.ALLOWED_EMAILS || "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

async function firstUser(store: StoreFetcher, origin: string): Promise<StoredUser | null> {
  const rows = await authStoreOp<StoredUser[]>(store, origin, {
    op: "findMany",
    model: "user",
    sortBy: { field: "createdAt", direction: "asc" },
    limit: 1,
  });
  return rows[0] ?? null;
}

/**
 * Who may use this workspace: the addresses in ALLOWED_EMAILS, or, when that isn't set, only the first account
 * ever created. Checked when an account is made AND on every request, so an account made earlier gains nothing.
 */
async function mayUseWorkspace(
  store: StoreFetcher,
  env: AutonomeEnv,
  origin: string,
  user: { id?: string; email?: string | null },
): Promise<boolean> {
  const allowed = allowedEmails(env);
  if (allowed.length > 0) return allowed.includes(String(user.email ?? "").toLowerCase());
  const first = await firstUser(store, origin);
  return first === null || first.id === user.id;
}

/** BETTER_AUTH_SECRET, or a random one made once and kept in this workspace's own store (never a value from the repo). */
async function authSecret(store: StoreFetcher, env: AutonomeEnv, origin: string): Promise<string> {
  const configured = env.BETTER_AUTH_SECRET?.trim();
  if (configured) return configured;
  const read = () =>
    authStoreOp<{ value: string } | null>(store, origin, { op: "findOne", model: "_secret" });
  const existing = await read();
  if (existing?.value) return existing.value;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const value = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  await authStoreOp(store, origin, { op: "create", model: "_secret", data: { id: "auth", value } });
  return (await read())?.value ?? value;
}

export async function createAuth(store: StoreFetcher, env: AutonomeEnv, origin: string) {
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
    secret: await authSecret(store, env, origin),
    database: workspaceStoreAdapter(store, origin),
    emailAndPassword: {
      enabled: true,
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!(await mayUseWorkspace(store, env, origin, user))) {
              throw new APIError("FORBIDDEN", {
                message:
                  "This workspace isn't taking new accounts. Ask its owner to add your email to ALLOWED_EMAILS.",
              });
            }
          },
        },
      },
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
    const auth = await createAuth(store, env, origin);
    const session = await auth.api.getSession({
      headers: request.headers,
    });
    if (session && !(await mayUseWorkspace(store, env, origin, session.user))) return null;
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
    authRequired: await isLocked(store, env, origin),
    claimed: (await firstUser(store, origin)) !== null,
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

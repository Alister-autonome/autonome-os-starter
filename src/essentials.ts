export function makeRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function withSecurityHeaders(
  response: Response,
  requestId: string,
  opts?: { allowFrame?: boolean },
): Response {
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  if (!opts?.allowFrame && !headers.has("x-frame-options")) {
    headers.set("x-frame-options", "SAMEORIGIN");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

interface RateBucket {
  timestamps: number[];
}

const RATE_BUCKETS = new Map<string, RateBucket>();

/** Lightweight per-isolate sliding-window rate limiter (zero extra bindings required). */
export function checkRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const cutoff = now - windowMs;
  let bucket = RATE_BUCKETS.get(bucketKey);
  if (!bucket) {
    bucket = { timestamps: [] };
    RATE_BUCKETS.set(bucketKey, bucket);
  }
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  if (RATE_BUCKETS.size > 1000) {
    for (const [key, val] of RATE_BUCKETS.entries()) {
      if (val.timestamps.length === 0 || (val.timestamps[val.timestamps.length - 1] ?? 0) <= cutoff) {
        RATE_BUCKETS.delete(key);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function clientIpFrom(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}

export function logStructured(entry: Record<string, unknown>): void {
  if (typeof process !== "undefined" && process.env?.VITEST) return;
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...entry }));
}

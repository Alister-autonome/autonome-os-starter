/**
 * fetch() for a workflow's own web calls when it runs on a server you host. A Worker can't reach a private network,
 * but this server can: without this a step could read the cloud metadata service (169.254.169.254) or anything on
 * your network. The address is checked when the connection is made, after DNS, so a name that resolves (or later
 * re-resolves) to a private address is refused too. Redirects are never followed.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { isRefusedAddress } from "../engine/safety.js";

const REFUSED = "That address is on a private network, so a workflow can't reach it.";

/** Deprecated IPv4-compatible IPv6 (::/96, e.g. ::127.0.0.1 or ::7f00:1), blocked alongside engine/safety.ts rules. */
function isIpv4CompatibleV6(address: string): boolean {
  let text = address.replace(/^\[|\]$/g, "");
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  if (!text.includes(":")) return false;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (!m) return false;
    const o = m.slice(1).map(Number);
    if (!o.every((x) => x <= 255)) return false;
    text = `${text.slice(0, lastColon + 1)}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return false;
  const parsePart = (s: string) => (s ? s.split(":").map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : -1)) : []);
  const head = parsePart(halves[0]!);
  const back = halves.length === 2 ? parsePart(halves[1]!) : [];
  if (head.includes(-1) || back.includes(-1)) return false;
  const total = head.length + back.length;
  if ((halves.length === 1 && total !== 8) || total > 8 || (halves.length === 2 && total > 7)) return false;
  const groups = [...head, ...new Array<number>(8 - total).fill(0), ...back];
  return groups.slice(0, 6).every((g) => g === 0);
}

const isBlockedIp = (address: string) => isRefusedAddress(address) || isIpv4CompatibleV6(address);

export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, "", 4);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length || list.some((a) => isBlockedIp(a.address))) {
      return callback(Object.assign(new Error(REFUSED), { code: "EREFUSED" }), "", 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

export async function guardedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError("Only http and https addresses can be called.");
  // A literal address never goes through DNS, so it is judged here.
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$|:/.test(literal) && isBlockedIp(literal)) throw new TypeError(REFUSED);
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      url,
      { method: request.method, headers: Object.fromEntries(request.headers), lookup: guardedLookup, signal: init.signal ?? undefined },
      (res) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) for (const one of v) headers.append(k, one);
          else if (v !== undefined) headers.set(k, v);
        }
        const status = res.statusCode ?? 502;
        const noBody = request.method === "HEAD" || status === 204 || status === 304;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
            res.on("end", () => controller.close());
            res.on("error", (e) => controller.error(e));
          },
          cancel() {
            res.destroy();
          },
        });
        resolve(new Response(noBody ? null : stream, { status, headers }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

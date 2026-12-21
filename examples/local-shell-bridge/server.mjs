#!/usr/bin/env node
/**
 * Autonome OS Starter — Local Shell Bridge Companion (Zero External Dependencies)
 *
 * Exposes a token-authenticated HTTP endpoint on localhost so your deployed
 * Autonome OS Cloudflare Worker can run shell commands on your machine or VM
 * (for example via `cloudflared tunnel --url http://localhost:8788`).
 *
 * Environment variables:
 *   PORT=8788                  Listening port
 *   BRIDGE_TOKEN=<secret>      Bearer token (auto-generated on startup if omitted)
 *   BRIDGE_CWD=<path>          Working directory for commands (default: process.cwd())
 *   BRIDGE_ALLOWLIST=<csv>     Optional comma-separated allowed command prefixes (e.g. "git,ls,npm,pnpm,node")
 */

import http from "node:http";
import os from "node:os";
import crypto from "node:crypto";
import { exec } from "node:child_process";

const PORT = Number(process.env.PORT || 8788);
const TOKEN = process.env.BRIDGE_TOKEN || crypto.randomBytes(24).toString("hex");
const DEFAULT_CWD = process.env.BRIDGE_CWD || process.cwd();
const ALLOWLIST = (process.env.BRIDGE_ALLOWLIST || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(payload, null, 2));
}

function isAuthorized(req) {
  const header = req.headers.authorization || "";
  return header.trim() === `Bearer ${TOKEN}`;
}

function checkAllowlist(command) {
  if (ALLOWLIST.length === 0) return true;
  const firstToken = command.trim().split(/\s+/)[0] || "";
  return ALLOWLIST.includes(firstToken);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }
  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: "Unauthorized. Supply Authorization: Bearer <BRIDGE_TOKEN>." });
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, {
      ok: true,
      platform: os.platform(),
      hostname: os.hostname(),
      cwd: DEFAULT_CWD,
      allowlist: ALLOWLIST.length ? ALLOWLIST : "unrestricted (demo mode)",
    });
  }

  if (req.method === "POST" && url.pathname === "/exec") {
    let rawBody = "";
    for await (const chunk of req) {
      rawBody += chunk;
      if (rawBody.length > 64 * 1024) {
        return sendJson(res, 413, { error: "Payload too large" });
      }
    }
    let parsed;
    try {
      parsed = JSON.parse(rawBody || "{}");
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body" });
    }
    const command = typeof parsed.command === "string" ? parsed.command.trim() : "";
    const cwd = typeof parsed.cwd === "string" && parsed.cwd.trim() ? parsed.cwd.trim() : DEFAULT_CWD;
    if (!command) {
      return sendJson(res, 400, { error: "`command` string is required." });
    }
    if (!checkAllowlist(command)) {
      return sendJson(res, 403, { error: `Command blocked by BRIDGE_ALLOWLIST (${ALLOWLIST.join(", ")}).` });
    }

    exec(command, { cwd, timeout: 25_000, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
      const exitCode = err && typeof err.code === "number" ? err.code : err ? 1 : 0;
      sendJson(res, 200, {
        command,
        cwd,
        exitCode,
        stdout: stdout || "",
        stderr: stderr || (err && !stderr ? err.message : ""),
      });
    });
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`\nAutonome OS Local Shell Bridge listening on http://localhost:${PORT}`);
  console.log(`Working directory : ${DEFAULT_CWD}`);
  console.log(`Bearer token      : ${TOKEN}`);
  console.log(`Allowlist         : ${ALLOWLIST.length ? ALLOWLIST.join(", ") : "none (set BRIDGE_ALLOWLIST in production)"}`);
  console.log(`\nExpose remotely with Cloudflare Tunnel:\n  cloudflared tunnel --url http://localhost:${PORT}\n`);
});

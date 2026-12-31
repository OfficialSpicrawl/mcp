#!/usr/bin/env node
/**
 * spicrawl-mcp-http — the Spicrawl MCP server over Streamable HTTP, so a user can
 * connect an MCP client to a hosted URL instead of installing anything.
 *
 *   POST/GET/DELETE /mcp   MCP Streamable HTTP endpoint (API key auth)
 *   GET /healthz           liveness, no auth
 *   GET /.well-known/mcp/server-card.json  static server card for directories (src/card.ts), no auth
 *   /chatgpt/mcp and its OAuth metadata: see src/chatgpt/http.ts (off by default)
 *
 * Auth is the caller's own Spicrawl API key, in `Authorization: Bearer spicrawl_...`
 * or, for gateways that cannot send a Bearer prefix, a raw `Authorization: spicrawl_...`,
 * `x-api-key` or `api-key` (see apiKeyFromRequest; never a query parameter);
 * every tool call runs upstream under that key. The tools a session is offered depend on
 * its key: a partner key gets the partner tools (src/profile.ts). One MCP server per session, and
 * a session is pinned to the key that created it: a request presenting another
 * key with that session id is refused (403), so no caller can run under someone
 * else's key. An initialize is refused (401) unless the API accepts the key,
 * and answered 503 when the API cannot be asked.
 *
 * Without any key, /mcp still answers discovery (see answerDiscovery): `initialize`,
 * `ping` and `tools/list`, from the same tool list as the server card, opening no
 * session and calling nothing upstream. Everything else, tool calls included, is 401.
 *
 *   SPICRAWL_MCP_ADDR   listen address, default 127.0.0.1:8090
 *   SPICRAWL_BASE_URL   upstream Spicrawl API, default http://127.0.0.1:8080
 *   SPICRAWL_PUBLIC_BASE_URL  the API as remote callers reach it, used for URLs
 *                     handed back (browser connect URL); default SPICRAWL_BASE_URL
 *   SPICRAWL_DOCS_URL   the public docs base URL, read by the docs tools (never
 *                     sent a key), e.g. http://HOST:8080/docs self-hosted; default
 *                     SPICRAWL_DOCS_HOST + /docs (legacy), then a self-hosted
 *                     SPICRAWL_PUBLIC_BASE_URL / SPICRAWL_BASE_URL + /docs, then
 *                     https://docs.spicrawl.com (see docsBaseFromEnv)
 *   SPICRAWL_MCP_SESSION_IDLE_MS  idle session eviction, default 1800000 (30 min)
 *   SPICRAWL_MCP_ALLOWED_ORIGINS  extra exact origins a browser may send to /mcp, comma-separated;
 *                     "*" turns the Origin check off. The defaults are in httputil.ts (originAllowed)
 *   SPICRAWL_MCP_HIDE_UNAVAILABLE  1/true/yes/on lists only what works today: no
 *                     spicrawl_browser_connect_url, no argument marked "Coming soon"
 *                     (read when a session opens; restart to change it)
 *   SPICRAWL_CHATGPT_ENABLED, SPICRAWL_CHATGPT_RESOURCE, SPICRAWL_OAUTH_ISSUER,
 *   SPICRAWL_OAUTH_INTROSPECT_SECRET, SPICRAWL_CHATGPT_ROOT_PRM,
 *   SPICRAWL_OPENAI_APPS_CHALLENGE(_FILE)  the ChatGPT surface; see the README
 */

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isInitializeRequest, LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { ILayerClient, SELF_HOSTED_BASE_URL_NEEDED, USER_AGENT, selfKeyForHostedAPI } from "./client.js";
import { buildServer, isTruthy, SERVER_NAME, SERVER_VERSION } from "./server.js";
import { apiKeyFromRequest, forwardedFor, originAllowed, presentsCredentials, readJSON, rpcError } from "./httputil.js";
import { chatgptConfigFromEnv, type ChatgptConfig } from "./chatgpt/oauth.js";
import { CHATGPT_MCP_PATH, chatgptRoutes } from "./chatgpt/http.js";
import { buildServerCard } from "./card.js";
import { keyInfo, keyScopes, toolProfile } from "./profile.js";

const ADDR = process.env.SPICRAWL_MCP_ADDR || "127.0.0.1:8090";
const BASE_URL = process.env.SPICRAWL_BASE_URL || "http://127.0.0.1:8080";
const PUBLIC_BASE_URL = process.env.SPICRAWL_PUBLIC_BASE_URL || BASE_URL;
const IDLE_MS = Number(process.env.SPICRAWL_MCP_SESSION_IDLE_MS) || 30 * 60 * 1000;
const KEY_CHECK_TIMEOUT_MS = 5_000;

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  keyHash: Buffer;
  lastSeen: number;
}

const sessions = new Map<string, Session>();

const log = (...a: unknown[]) => console.error(new Date().toISOString(), ...a);
const hashKey = (k: string) => createHash("sha256").update(k).digest();

type KeyCheck = { ok: true } | { ok: false; status: 401 | 503; message: string };

// The key's shape is checked locally, but only the API knows whether it exists.
// Without asking, a revoked key opens a session and fails only on its first tool
// call, which clients surface as a broken tool rather than a bad credential.
// GET /v1/requests needs a valid key and no scope, so any non-401 answer below
// 500 (a 403 on scope included) proves the key authenticated.
async function checkKey(key: string, caller?: string): Promise<KeyCheck> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/v1/requests?limit=1`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": USER_AGENT, ...(caller ? { "X-Forwarded-For": caller } : {}) },
      signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
    });
  } catch (err) {
    log("key check: API unreachable:", err instanceof Error ? err.message : String(err));
    return { ok: false, status: 503, message: "Service Unavailable: could not reach the Spicrawl API to verify the key; retry shortly" };
  }
  const text = await res.text().catch(() => "");
  if (res.status === 401) {
    let code = "ERR::AUTH::INVALID_KEY";
    let detail = "the API key is invalid, revoked or expired";
    try {
      const p = JSON.parse(text) as { code?: unknown; detail?: unknown; title?: unknown };
      if (typeof p.code === "string" && p.code) code = p.code;
      if (typeof p.detail === "string" && p.detail) detail = p.detail;
      else if (typeof p.title === "string" && p.title) detail = p.title;
    } catch {
      // Not a platform problem body; keep the generic wording.
    }
    return { ok: false, status: 401, message: `Unauthorized: ${code}: ${detail}` };
  }
  // A 5xx says nothing about the key, so refusing it as bad would send the
  // caller off to rotate a working credential.
  if (res.status >= 500) {
    log(`key check: API answered HTTP ${res.status}`);
    return { ok: false, status: 503, message: `Service Unavailable: the Spicrawl API answered HTTP ${res.status} while verifying the key; retry shortly` };
  }
  return { ok: true };
}

async function closeSession(id: string, why: string) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  log(`session ${id.slice(0, 8)} closed (${why}); ${sessions.size} open`);
  await s.transport.close().catch(() => {});
  await s.server.close().catch(() => {});
}

// The only methods answered without a key. All are read-only and answered from the
// static card: no tool handler is reachable, so no credit can be spent and no account
// data seen. A request with ANY other method (or one in a batch) is refused outright.
const DISCOVERY_METHODS = new Set(["initialize", "notifications/initialized", "ping", "tools/list"]);
const DISCOVERY_MAX_BODY = 64 * 1024; // no key, so a small body cap: these requests are tiny

type Rpc = { id?: unknown; method?: unknown; params?: unknown };
const isRpc = (m: unknown): m is Rpc => typeof m === "object" && m !== null && !Array.isArray(m);

/**
 * Answers a keyless discovery request and returns true, or returns false (nothing
 * written) for anything else, which the caller then refuses with 401. Keyless
 * discovery exists so a directory (Smithery) can list the tools from a live
 * `initialize` + `tools/list` while the API key stays optional in its connection form.
 *
 * It opens no session (no Mcp-Session-Id is issued, so there is nothing to pin or to
 * hijack), and a request that names a session id is never answered here: sessions
 * stay reachable only with the key that opened them.
 */
async function answerDiscovery(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.method !== "POST" || req.headers["mcp-session-id"]) return false;
  let body: unknown;
  try {
    body = await readJSON(req, DISCOVERY_MAX_BODY);
  } catch {
    return false;
  }
  const batch = Array.isArray(body);
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  if (messages.length === 0 || !messages.every((m) => isRpc(m) && typeof m.method === "string" && DISCOVERY_METHODS.has(m.method))) {
    return false;
  }
  let tools: unknown[];
  try {
    serverCard ??= buildServerCard();
    tools = (await serverCard).tools;
  } catch (err) {
    serverCard = undefined;
    log("discovery failed:", err instanceof Error ? err.message : String(err));
    rpcError(res, 500, -32603, "Internal error");
    return true;
  }
  const replies: unknown[] = [];
  for (const m of messages as Rpc[]) {
    if (m.id === undefined || m.id === null) continue; // a notification: nothing to answer
    let result: unknown = {};
    if (m.method === "initialize") {
      const asked = (m.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
      result = {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(asked as string) ? asked : LATEST_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          "No API key was sent, so the tools are listed but none can be called. Send your Spicrawl API key as " +
          "'Authorization: Bearer spicrawl_...' or in an 'x-api-key' header to use them.",
      };
    } else if (m.method === "tools/list") {
      result = { tools };
    }
    replies.push({ jsonrpc: "2.0", id: m.id, result });
  }
  if (replies.length === 0) {
    res.writeHead(202).end();
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(batch ? replies : replies[0]));
  }
  return true;
}

async function handleMcp(req: IncomingMessage, res: ServerResponse) {
  const key = apiKeyFromRequest(req);
  if (!key) {
    if (!presentsCredentials(req) && !req.headers["mcp-session-id"]) {
      // Discovery keeps no session, so there is no standalone stream to open (the spec allows 405).
      if (req.method === "GET") return rpcError(res, 405, -32000, "Method not allowed: POST discovery requests to /mcp, or send an API key to open a session", { Allow: "POST" });
      if (await answerDiscovery(req, res)) return;
    }
    return rpcError(res, 401, -32001,
      "Unauthorized: send your Spicrawl API key as 'Authorization: Bearer spicrawl_...' (or in an 'x-api-key' header)",
      { "WWW-Authenticate": 'Bearer realm="spicrawl-mcp"' });
  }
  const keyHash = hashKey(key);

  let body: unknown;
  if (req.method === "POST") {
    try {
      body = await readJSON(req);
    } catch {
      return rpcError(res, 400, -32700, "Parse error: body must be JSON (max 4 MiB)");
    }
  }

  const sid = req.headers["mcp-session-id"];
  if (typeof sid === "string" && sid) {
    const s = sessions.get(sid);
    if (!s) return rpcError(res, 404, -32001, "Session not found or expired: re-initialize");
    if (!timingSafeEqual(s.keyHash, keyHash)) {
      log(`session ${sid.slice(0, 8)}: request with a different API key refused`);
      return rpcError(res, 403, -32003, "Forbidden: this session belongs to a different API key");
    }
    s.lastSeen = Date.now();
    await s.transport.handleRequest(req, res, body);
    return;
  }

  if (req.method !== "POST" || !isInitializeRequest(body)) {
    return rpcError(res, 400, -32000, "Bad Request: no Mcp-Session-Id; the first request must be initialize");
  }

  // Only a new session is checked: an existing one is already bound to this
  // key's hash, and re-asking the API on every call would double its load.
  // The caller is the address that opened the session.
  // Before the key check, which would send the key.
  if (selfKeyForHostedAPI(key, BASE_URL)) {
    return rpcError(res, 401, -32001, `Unauthorized: ${SELF_HOSTED_BASE_URL_NEEDED}`, { "WWW-Authenticate": 'Bearer realm="spicrawl-mcp"' });
  }
  const caller = forwardedFor(req, BASE_URL);
  const check = await checkKey(key, caller);
  if (!check.ok) {
    return check.status === 401
      ? rpcError(res, 401, -32001, check.message, { "WWW-Authenticate": 'Bearer realm="spicrawl-mcp"' })
      : rpcError(res, 503, -32000, check.message, { "Retry-After": "5" });
  }

  // Asked once per session. A partner key gets the partner tools and nothing it cannot use.
  const client = new ILayerClient({ apiKey: key, baseURL: BASE_URL, publicBaseURL: PUBLIC_BASE_URL, forwardedFor: caller });
  const info = await keyInfo(client);
  if (!info) log("key info unavailable: this session gets the standard tools");
  const server = buildServer(client, { profile: toolProfile(info), scopes: keyScopes(info) });
  const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      sessions.set(id, { transport, server, keyHash, lastSeen: Date.now() });
      log(`session ${id.slice(0, 8)} opened; ${sessions.size} open`);
    },
  });
  transport.onclose = () => {
    if (transport.sessionId) void closeSession(transport.sessionId, "closed");
  };
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

// The ChatGPT surface (src/chatgpt). Off unless SPICRAWL_CHATGPT_ENABLED; a
// broken setting stops the process only when the surface is on, so a stray
// value never takes /mcp down with it.
let chatgptConfig: ChatgptConfig;
try {
  chatgptConfig = chatgptConfigFromEnv();
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (isTruthy(process.env.SPICRAWL_CHATGPT_ENABLED)) {
    log(`chatgpt: invalid configuration: ${msg}`);
    process.exit(78);
  }
  log(`chatgpt: surface off; ignoring invalid configuration: ${msg}`);
  chatgptConfig = { enabled: false, resource: "", issuer: "", introspectSecret: "", rootPrm: false, appsChallenge: "" };
}
if (chatgptConfig.enabled) {
  log(`chatgpt: /chatgpt/mcp on for resource ${chatgptConfig.resource}, issuer ${chatgptConfig.issuer}` +
    `${chatgptConfig.rootPrm ? "; metadata also at the root well-known path" : ""}`);
  if (!chatgptConfig.introspectSecret) log("chatgpt: SPICRAWL_OAUTH_INTROSPECT_SECRET is not set; every token will be answered 503");
}
const chatgpt = chatgptRoutes(chatgptConfig, { baseURL: BASE_URL, publicBaseURL: PUBLIC_BASE_URL, log });

// Built on first request and kept: it only changes with a new release. A failed
// build is not kept, so the next request tries again.
let serverCard: ReturnType<typeof buildServerCard> | undefined;

async function handleCard(req: IncomingMessage, res: ServerResponse) {
  try {
    serverCard ??= buildServerCard();
    const body = JSON.stringify(await serverCard);
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (err) {
    serverCard = undefined;
    log("server card failed:", err instanceof Error ? err.message : String(err));
    rpcError(res, 500, -32603, "Internal error");
  }
}

// Every response this server writes carries these, whichever route answers it.
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

// SPICRAWL_MCP_ALLOWED_ORIGINS: exact origins added to the defaults; "*" turns the check off.
const originConfig = (() => {
  const extra = new Set<string>();
  for (const item of (process.env.SPICRAWL_MCP_ALLOWED_ORIGINS || "").split(",")) {
    const v = item.trim();
    if (!v) continue;
    if (v === "*") return { off: true, extra };
    try {
      const o = new URL(v).origin;
      if (o === "null") throw new Error("opaque origin");
      extra.add(o);
    } catch {
      log(`SPICRAWL_MCP_ALLOWED_ORIGINS: ignoring '${v}' (not an origin)`);
    }
  }
  return { off: false, extra };
})();

const http = createServer((req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const path = (req.url || "/").split("?")[0];
  // The MCP endpoints, all methods. A request with no Origin is a server-to-server client and passes.
  const origin = req.headers.origin;
  if ((path === "/mcp" || path === CHATGPT_MCP_PATH) && origin !== undefined && !originConfig.off && !originAllowed(origin, originConfig.extra)) {
    return rpcError(res, 403, -32001, `Origin not allowed: ${origin}. Requests from a browser must come from an allowed origin.`);
  }
  if (path === "/.well-known/mcp/server-card.json") {
    if (req.method === "GET" || req.method === "HEAD") void handleCard(req, res);
    else rpcError(res, 405, -32000, "Method not allowed", { Allow: "GET, HEAD" });
    return;
  }
  if (path === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify({ status: "ok", sessions: sessions.size }));
    return;
  }
  if (chatgpt(req, res, path)) return;
  if (path !== "/mcp") return rpcError(res, 404, -32601, "Not found: the MCP endpoint is /mcp");
  if (!["GET", "POST", "DELETE"].includes(req.method || "")) {
    return rpcError(res, 405, -32000, "Method not allowed", { Allow: "GET, POST, DELETE" });
  }
  handleMcp(req, res).catch((err) => {
    log("request failed:", err instanceof Error ? err.message : String(err));
    rpcError(res, 500, -32603, "Internal error");
  });
});

// Idle eviction keeps memory bounded: a client that vanishes without DELETE
// leaves its session behind otherwise.
setInterval(() => {
  const cutoff = Date.now() - IDLE_MS;
  for (const [id, s] of sessions) if (s.lastSeen < cutoff) void closeSession(id, "idle");
}, 60_000).unref();

const i = ADDR.lastIndexOf(":");
const host = i > 0 ? ADDR.slice(0, i).replace(/^\[|\]$/g, "") : "127.0.0.1";
const port = Number(i >= 0 ? ADDR.slice(i + 1) : ADDR);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  log(`invalid SPICRAWL_MCP_ADDR '${ADDR}' (want host:port)`);
  process.exit(78);
}

http.listen(port, host, () => log(`spicrawl-mcp-http listening on http://${host}:${port}/mcp -> ${BASE_URL}`));
http.on("error", (err) => {
  log("spicrawl-mcp-http failed:", err.message);
  process.exit(1);
});

const shutdown = () => {
  log("shutting down");
  http.close();
  for (const id of [...sessions.keys()]) void closeSession(id, "shutdown");
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

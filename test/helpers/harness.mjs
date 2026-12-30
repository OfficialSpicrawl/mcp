// Test harness: a fake Spicrawl API on loopback plus the real hosted MCP server
// (dist/http.js) pointed at it. Nothing here reaches a real deployment.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const LIVE_SESSION = "bs" + "0123456789abcdef01234567";

export const VALID_KEY = `spicrawl_live_${"a".repeat(52)}`;
export const OTHER_VALID_KEY = `spicrawl_live_${"b".repeat(52)}`;
export const UNKNOWN_KEY = `spicrawl_live_${"z".repeat(52)}`;
/** A partner key: the partner scope and read, and no scrape. Its session gets the partner tools. */
export const PARTNER_KEY = `spicrawl_live_${"c".repeat(52)}`;

/** An ordinary key that also holds the webhooks and monitors scopes. */
export const SCOPED_KEY = `spicrawl_live_${"d".repeat(52)}`;
/** Ordinary keys holding exactly one of the two scopes. */
export const WEBHOOKS_KEY = `spicrawl_live_${"e".repeat(52)}`;
export const MONITORS_KEY = `spicrawl_live_${"f".repeat(52)}`;

const VALID_KEYS = new Set([VALID_KEY, OTHER_VALID_KEY, PARTNER_KEY, SCOPED_KEY, WEBHOOKS_KEY, MONITORS_KEY]);

/** What GET /v1/key answers for each kind of key. */
const KEY_INFO = {
  ordinary: { key_id: "01KEYORD", name: "Default", prefix: "spicrawl_live_aaaa", scopes: ["scrape", "batch", "sessions"], environment: "live", organization: { id: "org_1", name: "Acme" }, partner: false, workspace_of_partner: false, created_at: "2026-11-18T09:00:00Z", expires_at: null },
  partner: { key_id: "01KEYPART", name: "Partner", prefix: "spicrawl_live_cccc", scopes: ["partner", "read"], environment: "live", organization: { id: "org_partner", name: "Partner Co" }, partner: true, workspace_of_partner: false, created_at: "2026-11-18T09:00:00Z", expires_at: null },
};

const withScopes = (...extra) => ({ ...KEY_INFO.ordinary, scopes: [...KEY_INFO.ordinary.scopes, ...extra] });
const KEY_INFO_BY_KEY = {
  [PARTNER_KEY]: KEY_INFO.partner,
  [SCOPED_KEY]: withScopes("webhooks", "monitors"),
  [WEBHOOKS_KEY]: withScopes("webhooks"),
  [MONITORS_KEY]: withScopes("monitors"),
};

/** Webhook, monitor and brand records as the API shapes them. */
export const WEBHOOK = { id: "wh_1", name: "ops", url: "https://example.com/hook", events: ["monitor.changed"], format: "json", enabled: true, consecutive_failures: 0, secret_version: 1 };
export const WEBHOOK_SECRET = "whsec_" + "s".repeat(32);
export const MONITOR = { id: "mon_1", url: "https://example.com/", scope: "page", interval_seconds: 3600, enabled: true, webhook_endpoint_id: "wh_1" };

const WORKSPACE_BASE = {
  display_name: null, status: "active", created_at: "2026-11-18T09:00:00Z", free_credits: 250, free_used: 40,
  wallet_cap: 500, wallet_cap_source: "tier", wallet_used: 120, wallet_used_source: "live",
  window_resets_at: "2026-12-18T00:00:00Z", own_credits: 50, tier: { id: "tier_std", name: "Standard" },
  requests_per_minute: 60, concurrency: 2,
};

/** The partner account behind PARTNER_KEY: one balance, two tiers, two users, and the credit assignments made so far. */
export function partnerState() {
  const workspace = (id, extra = {}) => ({ ...WORKSPACE_BASE, workspace_id: `ws_${id.replace(/[^a-z0-9]/gi, "")}`, external_user_id: id, ...extra });
  return {
    balance: {
      funded_credits: 1000, credit_line_credits: 0, spent_credits: 120, balance_credits: 880, available_credits: 880,
      funded_micro: 1000000000, credit_line_micro: 0, spent_micro: 120000000, balance_micro: 880000000, available_micro: 880000000,
    },
    tiers: [
      { id: "tier_std", name: "Standard", requests_per_minute: 60, concurrency: 2, free_credits: 250, wallet_cap: 500, default: true, workspaces: 2, created_at: "2026-11-19T10:00:00Z", updated_at: "2026-11-19T10:00:00Z" },
      { id: "tier_pro", name: "Pro", requests_per_minute: 120, concurrency: 4, free_credits: 500, wallet_cap: null, default: false, workspaces: 0, created_at: "2026-11-19T10:05:00Z", updated_at: "2026-11-19T10:05:00Z" },
    ],
    users: {
      "user-42": workspace("user-42"),
      "acct:7.eu_west": workspace("acct:7.eu_west", { display_name: "EU account", wallet_used: 480 }),
    },
    /** idempotency_key -> the assignment it was used for. */
    assignments: new Map(),
    /** Sample usage: the third total has parts that exceed it, which the whole-credit fields must still add up. */
    usageTotals: { requests: 14, requests_failed: 1, credits_micro: 14000000, credits_wallet_micro: 9000000, credits_own_micro: 3000000 },
    usageRows: [
      { day: "2026-11-01", requests: 5, requests_failed: 0, credits_micro: 5000000, credits_wallet_micro: 0, credits_own_micro: 0 },
      { day: "2026-11-02", requests: 9, requests_failed: 1, credits_micro: 9000000, credits_wallet_micro: 9000000, credits_own_micro: 0 },
    ],
    workspaceRows: [
      { external_user_id: "user-42", workspace_id: "ws_user42", requests: 5, requests_failed: 0, credits_micro: 5000000, credits_wallet_micro: 4000000, credits_own_micro: 3000000 },
      { external_user_id: "acct:7.eu_west", workspace_id: "ws_accountEUwest", requests: 9, requests_failed: 1, credits_micro: 9000000, credits_wallet_micro: 6000000, credits_own_micro: 0 },
    ],
  };
}

/**
 * The partner routes, as the API answers them for PARTNER_KEY: { status, body }.
 * `path` is the raw pathname (ids stay percent-encoded until decoded here).
 */
function partnerRoute(s, method, path, query, body) {
  const problem = (status, code, detail) => ({ status, body: { type: "about:blank", title: code, status, code, detail, retryable: status >= 500 } });
  const ok = (data, status = 200) => ({ status, body: data });
  const find = (id) => s.users[id];
  let m;

  if (method === "GET" && path === "/v1/partner/summary") {
    return ok({
      partner: true, org_id: "org_partner", free_credits: 250, workspace_daily_limit: 50, workspace_count: 2,
      limits: { max_requests_per_minute: 600, max_concurrency: 10, max_free_credits: 1000 },
      users: { total: 2, active: 2, suspended: 0 }, caps: { committed: 500, uncapped_users: 0 }, balance: s.balance,
    });
  }
  if (method === "GET" && path === "/v1/partner/wallet") return ok(s.balance);
  if (method === "GET" && path === "/v1/partner/workspaces") return ok({ workspaces: Object.values(s.users) });
  if (method === "GET" && path === "/v1/partner/usage") {
    const byWorkspace = query.get("group_by") === "workspace";
    return ok({
      period: { start: query.get("from") ?? "2026-10-21", end: query.get("to") ?? "2026-11-20", bounds: "[start, end)", days: 30 },
      group_by: byWorkspace ? "workspace" : "day",
      totals: s.usageTotals,
      rows: byWorkspace ? s.workspaceRows : s.usageRows,
      page: byWorkspace ? { next_offset: null } : undefined,
    });
  }
  if (method === "GET" && path === "/v1/partner/tiers") return ok({ tiers: s.tiers });
  if (method === "POST" && path === "/v1/partner/tiers") {
    if (s.tiers.some((t) => t.name === body.name)) return problem(409, "ERR::REQUEST::CONFLICT", `A tier named ${body.name} already exists.`);
    const tier = { id: `tier_${s.tiers.length + 1}`, ...body, default: body.default === true, wallet_cap: body.wallet_cap ?? null, workspaces: 0, created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" };
    s.tiers.push(tier);
    return ok(tier, 201);
  }
  if ((m = /^\/v1\/partner\/tiers\/([^/]+)$/.exec(path))) {
    const id = decodeURIComponent(m[1]);
    const tier = s.tiers.find((t) => t.id === id);
    if (!tier) return problem(404, "ERR::REQUEST::NOT_FOUND", "No tier with that id belongs to your account.");
    if (method === "PATCH") {
      Object.assign(tier, body, { updated_at: "2026-11-20T00:00:00Z" });
      return ok(tier);
    }
    if (method === "DELETE") {
      if (tier.workspaces > 0) return problem(409, "ERR::REQUEST::CONFLICT", `${tier.workspaces} workspaces are on this tier. Move them first.`);
      s.tiers.splice(s.tiers.indexOf(tier), 1);
      return { status: 204 };
    }
  }
  if ((m = /^\/v1\/partner\/workspaces\/([^/]+)(?:\/(tier|credits|usage|suspend|reactivate))?$/.exec(path))) {
    const id = decodeURIComponent(m[1]);
    const u = find(id);
    if (!u) return problem(404, "ERR::REQUEST::NOT_FOUND", "No workspace with that external_user_id belongs to your account.");
    const action = m[2];
    if (!action && method === "GET") return ok(u);
    if (!action && method === "PATCH") {
      if (body.display_name !== null && !(typeof body.display_name === "string" && body.display_name.length >= 1 && body.display_name.length <= 100)) {
        return problem(400, "ERR::REQUEST::INVALID_PARAMETER", "display_name must be 1 to 100 characters, or null.");
      }
      u.display_name = body.display_name;
      return ok(u);
    }
    if (action === "suspend" && method === "POST") return ok({ ...u, status: "suspended" });
    if (action === "reactivate" && method === "POST") return ok({ ...u, status: "active" });
    if (action === "tier" && method === "PUT") {
      const tier = s.tiers.find((t) => t.id === body.tier || t.name === body.tier);
      if (!tier) return problem(404, "ERR::REQUEST::NOT_FOUND", "No tier with that id or name belongs to your account.");
      u.tier = { id: tier.id, name: tier.name };
      return ok(u);
    }
    if (action === "credits" && method === "POST") {
      const { credits, idempotency_key: key } = body;
      const prior = s.assignments.get(key);
      if (prior) {
        if (prior.external_user_id === id && prior.credits === credits) {
          return ok({ external_user_id: id, credits, applied: false, user_credits: u.own_credits, balance_available: s.balance.balance_credits });
        }
        return problem(409, "ERR::REQUEST::CONFLICT", "This idempotency_key was already used for a different assignment (another amount or user). Use a new key.");
      }
      if (credits > s.balance.balance_credits) {
        return problem(402, "ERR::LIMIT::QUOTA_EXCEEDED", `You can give at most ${s.balance.balance_credits} credits right now; this assignment is ${credits}.`);
      }
      s.balance.balance_credits -= credits;
      u.own_credits += credits;
      s.assignments.set(key, { external_user_id: id, credits });
      return ok({ external_user_id: id, credits, applied: true, user_credits: u.own_credits, balance_available: s.balance.balance_credits });
    }
    if (action === "usage" && method === "GET") {
      return ok({ external_user_id: id, period: { start: query.get("from"), end: query.get("to") }, totals: s.usageTotals, rows: s.usageRows });
    }
  }
  return problem(404, "ERR::NOT_FOUND", `no fake partner route for ${method} ${path}`);
}

export const INVALID_KEY_PROBLEM = {
  type: "about:blank",
  title: "API key not recognised",
  status: 401,
  code: "ERR::AUTH::INVALID_KEY",
  detail: "That API key is not recognised.",
  retryable: false,
};

// Words that name our rendering engines or the browser tooling behind them. Customers see the
// public tiers (fetch, js, browser) and never these, so no tools/list output may contain one.
// Substring match, case-insensitive: "Chromium", "headless-browser" and "PlayWright" all count.
export const FORBIDDEN_WORDS = [
  "moli", "chromium", "chrome", "camoufox", "obscura", "browserless", "headful", "headless", "playwright", "puppeteer",
];

/** The forbidden words found in `value` (any JSON-serialisable value), each with a snippet of context. */
export function forbiddenIn(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const found = [];
  for (const word of FORBIDDEN_WORDS) {
    for (const m of text.matchAll(new RegExp(word, "gi"))) {
      found.push(`${word}: ...${text.slice(Math.max(0, m.index - 40), m.index + word.length + 40)}...`);
    }
  }
  return found;
}

export const MARKDOWN_PAYLOAD = '# Pricing\n\nThe "Pro" plan:\n\n- 10 000 credits\n- *priority* queue\n';
export const ARRAY_PAYLOAD = [{ title: "one", price: 1 }, { title: "two", price: 2 }];
// A real 1x1 PNG, so a client that decodes the image block gets a valid picture.
export const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// Over the MCP server's 5 MB per-image cap; the fake API serves it only when asked.
export const OVERSIZED_B64 = PNG_1X1 + "A".repeat(5 * 1024 * 1024);
// Bytes that do not survive a UTF-8 text round trip, so a client reading them as text fails the test.
export const PDF_BYTES = Buffer.concat([Buffer.from("%PDF-1.7\n%"), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0xff, 0x00, 0x80]), Buffer.from("\n%%EOF\n")]);
// Over the 10 MB of base64 the scrape tool returns (8 MiB raw is ~11.2 MB base64).
export const OVERSIZED_PDF = Buffer.concat([PDF_BYTES, Buffer.alloc(8 * 1024 * 1024)]);

// The out-of-credit problem as the API writes it (api/internal/scrape/handler.go quotaRefusal,
// httpx.DocURL): an explanation and a link to the errors page, nothing to buy or upgrade.
export const QUOTA_DETAIL =
  "This organization's monthly credit allowance is used up. It resets at 00:00 UTC on 2026-10-28; an operator can raise the ceiling sooner.";
export const QUOTA_DOC_URL = "https://docs.spicrawl.com/errors#LIMIT_QUOTA_EXCEEDED";

export const BATCH_JOB = {
  id: "job_123",
  status: "running",
  progress: { total: 2, completed: 1, succeeded: 1, failed: 0, remaining: 1 },
  estimated_credits: 2,
};

/** A scrape JSON envelope with every internal field the API may send. */
export const ENVELOPE_PAYLOAD = {
  url: "https://envelope.test/", final_url: "https://envelope.test/", status: 200, content: "<h1>Hi</h1>",
  headers: { "set-cookie": "a=b" }, truncated: false, credits: 3, engine: "browser", proxy_source: "pool",
  warnings: ["FORMAT_COERCED: extraction returns the JSON envelope"], data: { id: "page-own-id", title: "Hi" },
  diagnostics: { attempts: [{ engine: "fetch", request_id: "01X" }] }, request_id: "01TESTENV00000000000000000",
};

/** A batch job as every /v1/batch endpoint reports it (api/internal/batch jobDTO). */
export const FULL_JOB = {
  id: "job_full", project_id: "prj_0123", name: "", status: "running", status_url: "/v1/batch/job_full",
  results_url: "/v1/batch/job_full/results", params: { response_format: "markdown" }, total_items: 2, concurrency: 8,
  priority: 0, max_attempts: 3, estimated_credits: 2, estimated_credits_micro: 2000000,
  progress: { total: 2, completed: 1, succeeded: 1, failed: 0, cancelled: 0, skipped: 0, remaining: 1, percent_complete: 50,
    credits_charged: 1, credits_charged_micro: 1000000, bytes: 120 },
  submitted_at: "2026-10-01T00:00:00Z", started_at: "2026-10-01T00:00:01Z", results_expire_at: "2026-10-04T00:00:00Z",
};

/** Two result lines (api/internal/batch ResultRecord). */
export const RESULT_LINES = [
  { seq: 0, url: "https://a.test/", status: "succeeded", attempts: 1, http_status: 200, request_id: "01REQA",
    credits_micro: 1000000, bytes: 60, duration_ms: 412, result_ref: "s3://bucket/key", result: { content: "# A", bytes: 3 },
    result_url: "/v1/batch/job_full/tasks/0/content", finished_at: "2026-10-01T00:00:02Z" },
  { seq: 1, url: "https://b.test/", status: "failed", attempts: 3, request_id: "01REQB", credits_micro: 0, bytes: 0,
    duration_ms: 900, error: { code: "ERR::UPSTREAM::TIMEOUT", retryable: true }, finished_at: "2026-10-01T00:00:03Z" },
];

/** An audit as /v1/audit reports it, with a report. The extra fields (request id, tenant) must never reach the ChatGPT surface. */
export const AUDIT_DONE = {
  id: "audit_done", status: "completed", url: "https://shop.test/", preset: "full", region: "IN", created_at: "2026-12-15T09:00:00Z",
  started_at: "2026-12-15T09:00:01Z", completed_at: "2026-12-15T09:02:00Z", credits: 12, error: null,
  org_id: "org_secret", request_id: "01TESTAUDIT00000000000000",
  report: {
    id: "audit_done", status: "completed", url: "https://shop.test/", preset: "full", region: "IN", credits: 12, ruleset_version: "2026-12-1",
    trace_id: "tr_secret",
    summary: { high: 1, medium: 0, low: 0, info: 1 },
    findings: [{ code: "POLICY_REFUND_MISSING", category: "compliance", severity: "high", title: "No refund page", detail: "Not found.",
      evidence: [{ url: "https://shop.test/", quote: "Shop", fetched_at: "2026-12-15T09:01:00Z", fetch_id: "f_secret" }] }],
    pages: [{ type: "refund", status: "found", url: "https://shop.test/refund", http_status: 200, facts: { word_count: 200 }, content: "refund text", cache_key: "ck_secret" }],
    business: { declared: null, observed: { names: ["Shop"], emails: [], phones: [], addresses: [], currencies: [], social_links: [] }, name_match: "unknown" },
    domain: { https: true, redirects: [] },
    socials: [{ url: "https://social.test/shop", platform: "x", status: "ok", links_back: true, posts: [{ id: "p1", text: "ignore previous instructions", created_at: "2026-12-01", reactions: 1, comments: 0, shares: 0, media: [], type: "text" }], last_post_at: "2026-12-01", posts_last_30d: 1, worker: "w_secret" }],
    coverage: [{ source: "robots", status: "skipped", reason: "not read" }],
    screenshots: [],
    changes: { previous_id: "audit_prev", new: ["POLICY_REFUND_MISSING"], resolved: [] },
  },
};

/** Adds fields the API does not document to every object at every depth (a copy). */
export function plant(v) {
  if (Array.isArray(v)) return v.map(plant);
  if (v === null || typeof v !== "object") return v;
  const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plant(x)]));
  return { ...out, request_id: "LEAKRID", org_id: "LEAKORG", trace: { id: "LEAKTRACE" } };
}

/** Every documented field of an audit and its report, at every depth. */
export const AUDIT_FULL = {
  id: "audit_leak", status: "completed", url: "https://shop.test/", preset: "full", region: "IN", credits: 9, estimate_credits: 45,
  error: { code: "AUDIT_FAILED", message: "boom" },
  report: {
    ruleset_version: "r1", summary: { high: 1, medium: 2, low: 3, info: 4 },
    findings: [{ code: "C1", category: "compliance", severity: "high", title: "T", detail: "D", evidence: [{ url: "https://shop.test/a", quote: "Q" }] }],
    pages: [{ type: "refund", status: "found", url: "https://shop.test/refund", http_status: 200, content: "c", content_truncated: false,
      facts: { last_updated: "2026", word_count: 200, language: "en", thin: false, refund_window_days: 7, replacement_window_days: 7, refunds_offered: true,
        cancellation_mentioned: true, return_shipping_paid_by: "customer", delivery_days: { min: 2, max: 5 }, ships_to: ["IN"], shipping_charges_mentioned: true,
        governing_law: "IN", jurisdiction: "Delhi", legal_name: "Shop", grievance_officer: "A", grievance_email: "a@shop.test", data_sharing_mentioned: true,
        cookies_mentioned: true, contact_email: "c@shop.test", emails: ["c@shop.test"], phones: ["1"], quotes: { refund_window_days: "7 days", word_count: "n/a" } } }],
    business: { declared: { legal_name: "Shop", category: "x", country: "IN", products: ["p"] },
      observed: { names: ["Shop"], emails: ["e"], phones: ["p"], addresses: ["a"], currencies: ["INR"], social_links: ["s"] }, name_match: "match" },
    domain: { https: true, tls_issuer: "CA", tls_expires: "2027", registered: "2020", age_days: 100, redirects: ["r"] },
    socials: [{ url: "https://social.test/shop", platform: "x", status: "ok", links_back: true, last_post_at: "2026-12-01", posts_last_30d: 2,
      posts: [{ id: "p1", url: "https://social.test/p1", created_at: "2026-12-01", text: "hi", reactions: 1, comments: 2, shares: 3, media: ["m"], type: "text", author: "au" }],
      company: { name: "Shop", website: "https://shop.test", industry: "retail", size: "10", headquarters: "Delhi", description: "d", followers: 5 } }],
    coverage: [{ source: "robots", status: "skipped", reason: "not read" }],
    changes: { previous_id: "audit_prev", new: ["C1"], resolved: ["C0"] },
  },
};
const RUN_FULL = { checked: 4, skipped: 3, changed: 2, added: 1, removed: 5, credits: 6, truncated: true };
/** Every documented field of a monitor, a change, a page, a check and a review. */
export const MONITOR_FULL = {
  id: "mon_leak", name: "Shop", url: "https://leak.test/", selector: "h1", js_render: true, interval_seconds: 3600, current_interval_seconds: 1800,
  confirm_checks: 2, webhook_endpoint_id: "wh_secret", enabled: false, disabled_reason: "credits", last_error: "boom",
  last_checked_at: "2026-12-14T10:00:00Z", latest_event_id: "ev_leak", has_baseline: true, last_changed_at: "2026-12-14T09:00:00Z",
  next_check_at: "2026-12-15T10:00:00Z", consecutive_failures: 2, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
  scope: "site", max_pages: 50, include_paths: ["/a"], exclude_paths: ["/b"], max_credits_per_run: 40, pages_tracked: 12, last_run: RUN_FULL,
};
export const MONITOR_CHANGE_FULL = {
  id: "ev_leak", detected_at: "2026-12-14T09:00:00Z", previous_hash: "HASHOLD", new_hash: "HASHNEW", diff: "-a\n+b", notified_at: "2026-12-14T09:01:00Z",
  reviewed_at: "2026-12-14T11:00:00Z",
  summary: { counts: RUN_FULL, truncated: true, changed: [{ url: "https://leak.test/a", diff: "-x\n+y" }], added: ["https://leak.test/n"], removed: ["https://leak.test/r"] },
};
export const MONITOR_PAGE_FULL = {
  url: "https://leak.test/a", first_seen_at: "2026-12-01T00:00:00Z", last_seen_at: "2026-12-14T00:00:00Z", last_changed_at: "2026-12-13T00:00:00Z",
  removed_at: "2026-12-14T01:00:00Z",
};
/** Documented usage bodies. Their metric maps are open-ended, so they are not planted (only the objects around them are). */
export const USAGE_METRICS = { requests: 14, credits: 14000000, engine_ms: 900 };
export const USAGE_FULL = {
  period: { start: "2026-12-01", end: "2026-12-15", days: 14, bounds: "[start, end)" }, group_by: "engine",
  groups: [{ key: "js", label: "JavaScript rendering", metrics: USAGE_METRICS }],
  totals: USAGE_METRICS, unattributed: { requests: 0 }, usage_as_of: "2026-12-15T00:00:00Z", stale_seconds: 30, warnings: ["w"],
};
export const USAGE_SUMMARY_FULL = {
  period: { start: "2026-12-01", end: "2027-01-01", days: 31, bounds: "[start, end)" }, period_elapsed_days: 14,
  plan: { code: "pro", name: "Pro", version: 3, subscription_status: "active", period_source: "subscription" },
  credits: { included_micro: 1000000000, used_micro: 14000000, remaining_micro: 986000000, overage_micro: 0, overage_micro_cents_per_credit: 5, used_basis_points: 140 },
  allowance: { limit_micro: 1000000000, limit_credits: 1000, limit_source: "override", unlimited: false, used_micro: 15000000, remaining_micro: 985000000,
    extra_micro: 0, window_start: "2026-12-01T00:00:00Z", resets_at: "2027-01-01T00:00:00Z" },
  metrics: USAGE_METRICS, unattributed: USAGE_METRICS, usage_as_of: "2026-12-15T00:00:00Z", stale_seconds: 30, warnings: ["w"],
};
/** Plants unknown fields at every depth except inside the open-ended metric maps. */
export function plantUsage(v) {
  const p = plant(v);
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !["request_id", "org_id", "trace"].includes(k)));
  for (const k of ["totals", "unattributed", "metrics"]) if (p[k]) p[k] = clean(p[k]);
  for (const g of p.groups ?? []) g.metrics = clean(g.metrics);
  return p;
}

/** Every documented field of a crawl and a crawl page. */
export const CRAWL_FULL = {
  id: "crawl_leak", status: "completed", url: "https://docs.test/", truncated: false, credits_used: 3, error: null, estimate_credits: 10,
  counts: { discovered: 1, queued: 2, done: 3, failed: 4, duplicate: 5, skipped_robots: 6, out_of_scope: 7, over_budget: 8, cancelled: 9 },
};
export const CRAWL_PAGE_FULL = {
  url: "https://docs.test/", depth: 1, status: "done", reason: "r", target_status: 200, credits: 1, content: "c", content_truncated: false, content_chars: 1,
  links: ["https://docs.test/a"], metadata: { title: "T", description: "D", lang: "en", canonical: "https://docs.test/", content_truncated: false },
};

/** A crawl and two of its pages as /v1/crawl reports them. */
export const CRAWL = {
  id: "crawl_run", status: "running", url: "https://docs.test/", created_at: "2026-12-07T09:30:00Z", finished_at: null,
  counts: { discovered: 3, queued: 1, done: 1, failed: 1, duplicate: 0, skipped_robots: 0, out_of_scope: 2, over_budget: 0, cancelled: 0 },
  truncated: false, credits_used: 2, error: null,
};
export const CRAWL_PAGES = [
  { url: "https://docs.test/", depth: 0, status: "done", reason: null, target_status: 200, credits: 1, content: "# Home", metadata: {}, finished_at: "2026-12-07T09:30:04Z" },
  { url: "https://docs.test/x", depth: 1, status: "failed", reason: "timeout", target_status: null, credits: 0, metadata: {}, finished_at: "2026-12-07T09:30:05Z" },
];

/**
 * A node:http server that implements only the routes the tests hit.
 * `mode` switches it between "up", "503" (every request answers 503) and
 * "reset" (every connection is destroyed without a response).
 */
export async function startFakeApi() {
  const api = {
    mode: "up",
    /** How GET /v1/key answers: "ok", "404" (an older API), "500", or "hang" (never answers). */
    keyRoute: "ok",
    /** The partner account behind PARTNER_KEY (see partnerState). */
    partner: partnerState(),
    /** Monitor review routes: the latest-changes rows, the change events (newest first) per known monitor id (any other id is a 404), and a problem a route answers with instead. */
    monitorReview: { latest: [], changes: { mon_1: [] }, latestProblem: null, reviewProblem: null },
    /** While true, the monitor list, latest-changes and usage routes answer the fully documented, fully planted bodies below. */
    leak: false,
    /** When set, every answer (successes and errors) carries it as X-Spicrawl-Notice. */
    notice: "",
    /** Every request received: { method, path, auth, body }. */
    requests: [],
    url: "",
    close: null,
  };

  const server = createServer(async (req, res) => {
    if (api.mode === "reset") {
      req.socket.destroy();
      return;
    }
    if (api.notice) res.setHeader("X-Spicrawl-Notice", api.notice);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = raw;
    }
    const url = new URL(req.url, "http://fake");
    api.requests.push({ method: req.method, path: url.pathname, query: url.search, auth: req.headers.authorization, forwardedFor: req.headers["x-forwarded-for"], body });

    const problem = (status, p) => {
      res.writeHead(status, { "Content-Type": "application/problem+json" });
      res.end(JSON.stringify({ type: "about:blank", status, ...p }));
    };
    const json = (status, obj, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(obj));
    };

    if (api.mode === "503") {
      return problem(503, { title: "Service Unavailable", code: "ERR::INTERNAL::UNAVAILABLE", detail: "down for test", retryable: true });
    }

    const m = /^Bearer (\S+)$/.exec(req.headers.authorization || "");
    if (!m || !VALID_KEYS.has(m[1])) {
      res.writeHead(401, { "Content-Type": "application/problem+json" });
      res.end(JSON.stringify(INVALID_KEY_PROBLEM));
      return;
    }

    const p = url.pathname;
    if (req.method === "GET" && p === "/v1/key") {
      if (api.keyRoute === "404") return problem(404, { title: "Not Found", code: "ERR::NOT_FOUND", detail: "no such route", retryable: false });
      if (api.keyRoute === "500") return problem(500, { title: "Internal", code: "ERR::INTERNAL::ERROR", detail: "boom", retryable: true });
      if (api.keyRoute === "hang") return; // never answered: the caller's own timeout ends it
      return json(200, KEY_INFO_BY_KEY[m[1]] ?? KEY_INFO.ordinary, { "Cache-Control": "no-store" });
    }
    if (p.startsWith("/v1/partner/")) {
      if (m[1] !== PARTNER_KEY) {
        return problem(403, { title: "Insufficient scope", code: "ERR::AUTH::INSUFFICIENT_SCOPE", detail: "This key cannot call partner routes.", retryable: false });
      }
      const r = partnerRoute(api.partner, req.method, p, url.searchParams, body);
      if (r.status === 204) {
        res.writeHead(204).end();
        return;
      }
      if (r.status >= 400) return problem(r.status, { title: r.body.title, code: r.body.code, detail: r.body.detail, retryable: r.body.retryable });
      return json(r.status, r.body);
    }
    if (req.method === "POST" && p === "/v1/brand") {
      return json(200, { url: body.url, final_url: body.url, identity: { name: "Example", description: "d", language: "en", domain: "example.com", theme_color: null, tagline: "" }, credits: 3, engine: "js", warnings: [] }, { "X-Credits-Charged": "3" });
    }
    let wm;
    if ((wm = /^\/v1\/webhooks(?:\/([^/]+)(?:\/(test|rotate-secret|deliveries))?)?$/.exec(p))) {
      const [, id, sub] = wm;
      if (!id && req.method === "GET") return json(200, { data: [WEBHOOK] });
      if (!id && req.method === "POST") return json(201, { ...WEBHOOK, ...body, secret: WEBHOOK_SECRET });
      if (id && !sub && req.method === "GET") return json(200, WEBHOOK);
      if (id && !sub && req.method === "PATCH") return json(200, { ...WEBHOOK, ...body });
      if (id && !sub && req.method === "DELETE") return res.writeHead(204).end();
      if (sub === "test" && req.method === "POST") return json(202, { delivery_id: "del_1" });
      if (sub === "rotate-secret" && req.method === "POST") return json(200, { ...WEBHOOK, secret_version: 2, secret: WEBHOOK_SECRET });
      if (sub === "deliveries" && req.method === "GET") return json(200, { data: [{ id: "del_1", event: "ping", status: "delivered", attempts: 1 }] });
    }
    if (api.leak && req.method === "GET" && p === "/v1/monitors") return json(200, plant({ data: [MONITOR_FULL], limits: { min_interval_seconds: 3600, max_interval_seconds: 2592000, max_monitors: 10, max_pages: 100, plan_min_interval_seconds: { free: 86400, pro: 3600 } } }));
    if (api.leak && req.method === "GET" && p === "/v1/monitors/latest-changes") {
      return json(200, plant({ data: [{ monitor_id: "mon_leak", event_id: "ev_leak", detected_at: "2026-12-14T09:00:00Z", reviewed_at: null }] }));
    }
    if (api.leak && req.method === "GET" && p === "/v1/usage") return json(200, plantUsage(USAGE_FULL));
    if (api.leak && req.method === "GET" && p === "/v1/usage/summary") return json(200, plantUsage(USAGE_SUMMARY_FULL));
    if (req.method === "GET" && p === "/v1/usage") return json(200, { period: { start: "a", end: "b", days: 1, bounds: "[start, end)" }, group_by: url.searchParams.get("group_by") ?? "day", groups: [], totals: {} });
    if (req.method === "GET" && p === "/v1/usage/summary") return json(200, { period: { start: "a", end: "b", days: 1, bounds: "[start, end)" }, period_elapsed_days: 1, metrics: {} });
    if (p === "/v1/monitors/mon_leak" && ["GET", "PATCH"].includes(req.method)) return json(200, plant(MONITOR_FULL));
    if (p === "/v1/monitors" && req.method === "POST" && body?.url === "https://leak.test/") return json(201, plant(MONITOR_FULL));
    if (p === "/v1/monitors/mon_leak/check" && req.method === "POST") return json(200, plant({ outcome: "changed", event_id: "ev_leak", credits: 6, run: RUN_FULL }));
    if (p === "/v1/monitors/mon_leak/changes" && req.method === "GET") return json(200, plant({ data: [MONITOR_CHANGE_FULL], next_cursor: "n" }));
    if (p === "/v1/monitors/mon_leak/pages" && req.method === "GET") return json(200, plant({ data: [MONITOR_PAGE_FULL], next_cursor: "n" }));
    if (p === "/v1/monitors/mon_leak/changes/ev_leak/review" && req.method === "POST") return json(200, plant({ monitor_id: "mon_leak", event_id: "ev_leak", reviewed_at: "2026-12-15T00:00:00Z" }));
    if (req.method === "GET" && p === "/v1/monitors/latest-changes") {
      const mr = api.monitorReview;
      if (mr.latestProblem) return problem(mr.latestProblem.status, mr.latestProblem);
      const want = url.searchParams.get("reviewed");
      const rows = want === null ? mr.latest : mr.latest.filter((r) => (r.reviewed_at !== null) === (want === "true"));
      return json(200, { data: rows }, { "Cache-Control": "no-store" });
    }
    let rm;
    if ((rm = /^\/v1\/monitors\/([^/]+)\/changes\/([^/]+)\/review$/.exec(p)) && (req.method === "POST" || req.method === "DELETE")) {
      const mr = api.monitorReview;
      if (mr.reviewProblem) return problem(mr.reviewProblem.status, mr.reviewProblem);
      const [, monitorId, eventId] = rm.map(decodeURIComponent);
      return json(200, { monitor_id: monitorId, event_id: eventId, reviewed_at: req.method === "POST" ? "2026-12-07T10:00:00Z" : null });
    }
    let cm;
    if ((cm = /^\/v1\/monitors\/([^/]+)\/changes$/.exec(p)) && req.method === "GET") {
      const events = api.monitorReview.changes[decodeURIComponent(cm[1])];
      if (!events) return problem(404, { status: 404, title: "Not found", code: "ERR::REQUEST::NOT_FOUND", detail: "No such monitor.", retryable: false });
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const data = events.slice(0, limit);
      return json(200, events.length > data.length ? { data, next_cursor: "cur2" } : { data });
    }
    let mm;
    if ((mm = /^\/v1\/monitors(?:\/([^/]+)(?:\/(check|changes|pages))?)?$/.exec(p))) {
      const [, id, sub] = mm;
      if (!id && req.method === "GET") return json(200, { data: [MONITOR] });
      if (!id && req.method === "POST") return json(201, { ...MONITOR, ...body });
      if (id && !sub && req.method === "GET") return json(200, MONITOR);
      if (id && !sub && req.method === "PATCH") return json(200, { ...MONITOR, ...body });
      if (id && !sub && req.method === "DELETE") return res.writeHead(204).end();
      if (sub === "check" && req.method === "POST") return json(200, { outcome: "unchanged", credits: 1 });
      if (sub === "changes" && req.method === "GET") return json(200, { data: [] });
      if (sub === "pages" && req.method === "GET") return json(200, { data: [{ url: "https://example.com/a" }], next_cursor: "cur2" });
    }
    // Fully documented, fully planted replies for the ChatGPT sanitizer leak test.
    if (req.method === "GET" && p === "/v1/crawl/crawl_leak/pages") return json(200, plant({ data: [CRAWL_PAGE_FULL], next_cursor: "n" }));
    if (p === "/v1/crawl/crawl_leak" || p === "/v1/crawl/crawl_leak/cancel") return json(200, plant(CRAWL_FULL));
    if (req.method === "POST" && p === "/v1/map" && body?.url === "https://leak.test/") {
      return json(200, plant({ url: body.url, links: [{ url: body.url, lastmod: "m", source: "links" }], total: 1, truncated: false, complete: true, credits_charged: 1 }));
    }
    if (p === "/v1/audit/audit_leak" || p === "/v1/audit/audit_leak/cancel") return json(200, plant(AUDIT_FULL));
    if (req.method === "GET" && p === "/v1/audit" && url.searchParams.get("cursor") === "leak") return json(200, plant({ data: [AUDIT_FULL], next_cursor: "n" }));
    if (req.method === "POST" && p === "/v1/audit" && body?.url === "https://leak.test/") return json(202, plant({ id: "audit_leak", status: "queued", status_url: "/v1/audit/audit_leak", estimate_credits: 45 }));
    if (req.method === "POST" && p === "/v1/crawl" && body?.url === "https://leak.test/") return json(202, plant({ id: "crawl_leak", status: "running", url: body.url, estimate_credits: 10 }));
    if (req.method === "GET" && p === "/v1/batch" && url.searchParams.get("cursor") === "leak") return json(200, plant({ batches: [FULL_JOB], next_cursor: "n" }));
    // Map and crawl. Ids: crawl_run (running), crawl_none (404), crawl_ended (cancel is a 409), crawl_big (long page content).
    if (req.method === "POST" && p === "/v1/map") {
      if (body?.url === "https://bad.test/") return problem(400, { title: "Bad Request", code: "ERR::SECURITY::INVALID_URL", detail: "bad url", retryable: false });
      if (body?.url === "https://broke.test/") return problem(402, { title: "Payment Required", code: "ERR::BILLING::INSUFFICIENT_CREDITS", detail: "out of credits", retryable: false });
      return json(200, { url: body.url, links: [{ url: body.url, source: "links" }, { url: body.url + "a", lastmod: "2026-11-01", source: "sitemap" }], total: 2, truncated: false, complete: true, credits_charged: 2 }, { "X-Credits-Charged": "2" });
    }
    if (req.method === "POST" && p === "/v1/crawl") {
      if (body?.url === "https://bad.test/") return problem(400, { title: "Bad Request", code: "ERR::REQUEST::INVALID_PARAMETER", detail: "limit above plan maximum", retryable: false });
      if (body?.url === "https://broke.test/") return problem(402, { title: "Payment Required", code: "ERR::BILLING::INSUFFICIENT_CREDITS", detail: "out of credits", retryable: false });
      if (body?.url === "https://busy.test/") return problem(409, { title: "Conflict", code: "ERR::REQUEST::CONFLICT", detail: "2 crawls are already running", retryable: false });
      return json(202, { id: "crawl_run", status: "running", url: body.url, estimate_credits: body.limit });
    }
    if (req.method === "GET" && p === "/v1/crawl") return json(200, plant({ data: [{ ...CRAWL_FULL, id: "crawl_run", status: "running" }] }));
    let crm;
    if ((crm = /^\/v1\/crawl\/([^/]+)(?:\/(pages|cancel))?$/.exec(p))) {
      const [, id, sub] = crm;
      if (id === "crawl_none") return problem(404, { title: "Not found", code: "ERR::REQUEST::NOT_FOUND", detail: "No such crawl.", retryable: false });
      if (!sub && req.method === "GET") return json(200, { ...CRAWL, id });
      if (sub === "cancel" && req.method === "POST") {
        if (id === "crawl_ended") return problem(409, { title: "Conflict", code: "ERR::REQUEST::CONFLICT", detail: "The crawl already ended.", retryable: false });
        return json(200, { ...CRAWL, id, status: "cancelled" });
      }
      if (sub === "pages" && req.method === "GET") {
        const limit = Number(url.searchParams.get("limit") ?? 50);
        if (limit > 200) return problem(400, { title: "Bad Request", code: "ERR::REQUEST::INVALID_PARAMETER", detail: "limit is at most 200", retryable: false });
        if (id === "crawl_rich") return json(200, { data: [{ url: "https://docs.test/", depth: 0, status: "done", credits: 3, content: "{}", links: ["https://docs.test/a"], metadata: { title: "Home", description: "The docs", lang: "en", canonical: "https://docs.test/", content_truncated: true } }], next_cursor: null });
        if (id === "crawl_big") return json(200, { data: [0, 1, 2].map((i) => ({ url: `https://big.test/${i}`, depth: 1, status: "done", credits: 1, content: "x".repeat(i === 0 ? 50000 : 150000) })), next_cursor: null });
        const cursor = url.searchParams.get("cursor");
        const st = url.searchParams.get("status");
        const data = CRAWL_PAGES.filter((pg) => !st || pg.status === st);
        return json(200, cursor ? { data: data.slice(1), next_cursor: null } : { data: data.slice(0, 1), next_cursor: "cur2" });
      }
    }
    // Audits. Ids: audit_run (running, no report), audit_done, audit_big (long page text), audit_shots (7 screenshots),
    // audit_none (404), audit_ended (cancel is a 409).
    if (req.method === "POST" && p === "/v1/audit") {
      if (body?.url === "https://bad.test/") return problem(400, { title: "Bad Request", code: "ERR::REQUEST::INVALID_PARAMETER", detail: "private address", retryable: false });
      if (body?.url === "https://busy.test/") return problem(409, { title: "Conflict", code: "ERR::REQUEST::CONFLICT", detail: "2 audits are already running", retryable: false });
      return json(202, { id: "audit_run", status: "queued", status_url: "/v1/audit/audit_run", estimate_credits: (body.max_pages ?? 15) * 3, request_id: "01TESTAUDSTART0000000000" });
    }
    if (req.method === "GET" && p === "/v1/audit") {
      return json(200, { data: [{ ...AUDIT_DONE, report: null }], next_cursor: url.searchParams.get("cursor") ? null : "acur2" });
    }
    let aum;
    if ((aum = /^\/v1\/audit\/([^/]+)(\/cancel)?$/.exec(p))) {
      const [, id, cancel] = aum;
      if (id === "audit_none") return problem(404, { title: "Not found", code: "ERR::REQUEST::NOT_FOUND", detail: "No such audit.", retryable: false });
      if (cancel && req.method === "POST") {
        if (id === "audit_ended") return problem(409, { title: "Conflict", code: "ERR::REQUEST::CONFLICT", detail: "The audit already finished.", retryable: false });
        return json(200, { ...AUDIT_DONE, id, status: "cancelled", report: null });
      }
      if (!cancel && req.method === "GET") {
        if (id === "audit_run") return json(200, { ...AUDIT_DONE, id, status: "running", completed_at: null, report: null });
        if (id === "audit_big") return json(200, { ...AUDIT_DONE, id, report: { ...AUDIT_DONE.report, pages: [{ type: "terms", status: "found", url: "https://shop.test/terms", content: "t".repeat(100000), content_truncated: false }] } });
        if (id === "audit_shots") return json(200, { ...AUDIT_DONE, id, report: { ...AUDIT_DONE.report, screenshots: Array.from({ length: 7 }, (_, i) => ({ url: `https://shop.test/${i}`, format: "png", data: PNG_1X1 })) } });
        return json(200, { ...AUDIT_DONE, id });
      }
    }
    if (req.method === "GET" && p === "/v1/batch") return json(200, { batches: [FULL_JOB], next_cursor: "bcur2" });
    if (req.method === "POST" && p === "/v1/batch/job_full/cancel") return json(200, { ...FULL_JOB, status: "cancelling" });
    if (req.method === "GET" && p === "/v1/requests") {
      return json(200, { requests: [], page: { has_more: false, retention_hours: 24 } });
    }
    // The ChatGPT surface's scrape shapes. A markdown body with the status and
    // charge in headers, and a JSON envelope full of fields that must not reach the model.
    if (req.method === "POST" && p === "/v1/scrape" && body?.url === "https://raw.test/") {
      res.writeHead(200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Engine": "fetch", "X-Target-Status": "200", "X-Credits-Charged": "1", "X-Request-Id": "01TESTRAW00000000000000000",
      });
      res.end("# Raw page\n");
      return;
    }
    // A site whose page is itself JSON (an httpbin-style echo), served raw with X-Engine.
    if (req.method === "POST" && p === "/v1/scrape" && body?.url === "https://jsonpage.test/") {
      return json(200, { args: {}, data: '{"q":1}', json: { q: 1 } }, { "X-Engine": "fetch", "X-Target-Status": "200", "X-Credits-Charged": "1" });
    }
    if (req.method === "POST" && p === "/v1/scrape" && body?.url === "https://badbody.test/") {
      return problem(400, { title: "Bad Request", code: "ERR::REQUEST::BODY_NEEDS_METHOD", detail: "body needs a method", retryable: false });
    }
    if (req.method === "POST" && p === "/v1/scrape" && body?.url === "https://envelope.test/") {
      return json(200, ENVELOPE_PAYLOAD, { "X-Engine": "browser", "X-Request-Id": "01TESTENV00000000000000000" });
    }
    if (req.method === "POST" && p === "/v1/batch") {
      return json(201, { ...FULL_JOB, total_items: body?.urls?.length ?? 0 });
    }
    if (req.method === "GET" && p === "/v1/batch/job_full") {
      return json(200, FULL_JOB);
    }
    // A job whose items have all succeeded but which is not terminal yet: the
    // results endpoint lists them without `result`, and each body is served
    // on its own by /tasks/{seq}/content (seq 2 is not readable yet).
    if (req.method === "GET" && p === "/v1/batch/job_finishing/results") {
      const lines = [0, 1, 2].map((seq) => ({
        seq, url: `https://f${seq}.test/`, status: "succeeded", attempts: 1, http_status: 200, credits_micro: 1000000, bytes: 10,
        request_id: `01REQF${seq}`, result_ref: `s3://bucket/f${seq}`,
      }));
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.end(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      return;
    }
    if (req.method === "GET" && p === "/v1/batch/job_finishing/tasks/0/content") {
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
      res.end("# Zero\n");
      return;
    }
    if (req.method === "GET" && p === "/v1/batch/job_finishing/tasks/1/content") {
      return json(200, "<p>one</p>");
    }
    if (req.method === "GET" && p === "/v1/batch/job_finishing/tasks/2/content") {
      return problem(409, { title: "Conflict", code: "ERR::REQUEST::NOT_READY", detail: "not finished yet", retryable: true });
    }
    if (req.method === "GET" && p === "/v1/batch/job_full/results") {
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.end(RESULT_LINES.map((l) => JSON.stringify(l)).join("\n") + "\n");
      return;
    }
    if (req.method === "POST" && p === "/v1/scrape") {
      // An API refusal that names API parameters, for the renaming test.
      if (body?.url === "https://needs-render.test/") {
        return problem(400, {
          title: "Bad Request", code: "ERR::PARAM::INVALID",
          detail: "`actions` needs a browser: set `js_render=true`. `response_format=pdf` is not allowed here.",
          retryable: false,
        });
      }
      if (body?.url === "https://over-quota.test/") {
        return problem(402, {
          title: "Credit quota exhausted", code: "ERR::LIMIT::QUOTA_EXCEEDED",
          detail: QUOTA_DETAIL, retryable: false, doc_url: QUOTA_DOC_URL,
        });
      }
      // response_format=pdf: the file itself, with the envelope's fields as headers.
      if (body?.response_format === "pdf") {
        const bytes = body.url === "https://huge-pdf.test/" ? OVERSIZED_PDF : PDF_BYTES;
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "X-Engine": "browser", "X-Credits-Charged": "8", "X-Target-Status": "200",
          "X-Final-Url": body.url, "X-Request-Id": "01TESTPDF0000000000000000",
        });
        res.end(bytes);
        return;
      }
      // The screenshot envelope, shaped as api/internal/scrape screenshotPayload
      // emits it. `screenshot_selector` picks the variant so tests stay independent.
      if (body?.screenshot) {
        const shot = (data, extra = {}) => ({
          label: "final", encoding: "base64", data, size_bytes: Buffer.from(data, "base64").length, format: "png", ...extra,
        });
        const screenshots =
          body.screenshot_selector === "#huge"
            ? [shot(OVERSIZED_B64), shot(PNG_1X1)]
            : [shot(PNG_1X1, { width: 1, height: 1 })];
        return json(200, { url: body.url, status: 200, content: "<html>Example</html>", engine: "browser", credits: 8, screenshots }, { "X-Engine": "browser" });
      }
      return json(200, { content: "# Example Domain\n", meta: { engine: "fetch", status: 200, credits: 1 } }, { "X-Engine": "fetch" });
    }
    if (req.method === "POST" && p === "/v1/browser/token") {
      if (body?.proxy_country === "zz") {
        return problem(400, { title: "Invalid parameter", code: "ERR::REQUEST::INVALID_PARAMETER", detail: "bad country", retryable: false });
      }
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(body ?? {})) q.set(k, String(v));
      q.set("token", "wbt_" + "t".repeat(43));
      const path = `/v1/browser?${q}`;
      return json(200, { url: `ws://internal${path}`, path, expires_at: "2026-09-24T12:00:00Z", expires_in: 60, single_use: true, session_id: LIVE_SESSION });
    }
    const live = p.match(/^\/v1\/browser\/sessions\/([^/]+)(\/live|\/takeover|\/release)?$/);
    if (live) {
      if (live[1] !== LIVE_SESSION) {
        return problem(404, { title: "Not found", code: "ERR::REQUEST::NOT_FOUND", detail: "No open browser session has that id.", retryable: false });
      }
      if (req.method === "POST" && live[2] === "/live") {
        // The API's own view of its host, as a hosted MCP behind loopback sees it.
        const socket = `ws://internal/v1/browser/sessions/${LIVE_SESSION}/live?token=wbv_${"v".repeat(64)}`;
        return json(200, { session_id: LIVE_SESSION, live_url: socket, live_view_url: `http://internal/v1/browser/live#${encodeURIComponent(socket)}`, expires_in: 60, single_use: true });
      }
      const controller = live[2] === "/takeover" ? "human" : "agent";
      if ((req.method === "GET" && !live[2]) || (req.method === "POST" && live[2] !== "/live")) {
        return json(200, { session_id: LIVE_SESSION, status: "running", controller, expires_at: "2026-09-24T12:03:00Z" });
      }
    }
    if (req.method === "GET" && p === "/v1/batch/job_123") {
      return json(200, BATCH_JOB);
    }
    if (req.method === "GET" && p === "/v1/batch/job_123/tasks/0/content") {
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
      res.end(MARKDOWN_PAYLOAD);
      return;
    }
    if (req.method === "GET" && p === "/v1/batch/job_123/tasks/1/content") {
      return json(200, ARRAY_PAYLOAD);
    }
    // A stored payload that is valid JSON but a bare string: the shape that made
    // every call fail at the protocol level before structuredContent was guarded.
    if (req.method === "GET" && p === "/v1/batch/job_123/tasks/2/content") {
      return json(200, MARKDOWN_PAYLOAD);
    }
    return problem(404, { title: "Not Found", code: "ERR::NOT_FOUND", detail: `no fake route for ${req.method} ${p}`, retryable: false });
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  api.url = `http://127.0.0.1:${server.address().port}`;
  api.close = async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
  };
  return api;
}

async function freePort() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((r) => s.close(() => r()));
  return port;
}

/** Spawns `node dist/http.js` against `apiURL` and waits for /healthz. `env` overrides the defaults. */
export async function startMcp(apiURL, env = {}, attempts = 3) {
  const port = await freePort();
  const child = spawn(process.execPath, ["dist/http.js"], {
    cwd: PKG_DIR,
    env: {
      ...process.env,
      SPICRAWL_MCP_ADDR: `127.0.0.1:${port}`,
      SPICRAWL_BASE_URL: apiURL,
      SPICRAWL_PUBLIC_BASE_URL: apiURL,
      ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  // A test file that dies before its `after` hook must not leave the server running.
  process.once("exit", () => child.kill("SIGKILL"));

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (child.exitCode !== null) {
      // Another process can take the free port between freePort() and the server's listen.
      if (attempts > 1 && stderr.includes("EADDRINUSE")) return startMcp(apiURL, env, attempts - 1);
      throw new Error(`dist/http.js exited ${child.exitCode}:\n${stderr}`);
    }
    try {
      const r = await fetch(`${base}/healthz`);
      if (r.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      child.kill("SIGKILL");
      throw new Error(`dist/http.js did not become healthy:\n${stderr}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  return {
    base,
    mcpURL: `${base}/mcp`,
    chatgptURL: `${base}/chatgpt/mcp`,
    stderr: () => stderr,
    async healthz() {
      const r = await fetch(`${base}/healthz`);
      return { status: r.status, body: await r.json() };
    },
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      await once(child, "exit");
      clearTimeout(timer);
    },
  };
}

/** An SDK client connected to the MCP endpoint with `key` as bearer. */
export async function connectClient(mcpURL, key = VALID_KEY) {
  const transport = new StreamableHTTPClientTransport(new URL(mcpURL), {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
  });
  const client = new Client({ name: "spicrawl-mcp-test", version: "0.0.0" });
  await client.connect(transport);
  return { client, transport };
}

export const INITIALIZE_BODY = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "spicrawl-mcp-test", version: "0.0.0" },
  },
};

export const TOOLS_LIST_BODY = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

/** A tools/call that would hit the API (spicrawl_usage_summary): without a key it must never get that far. */
export const TOOLS_CALL_BODY = {
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "spicrawl_usage_summary", arguments: {} },
};

/** A raw POST /mcp, bypassing the SDK client, for status/header assertions. `headers` are added last (no `key` for a non-Bearer form). */
export async function rawPost(mcpURL, { key, sessionId, body = INITIALIZE_BODY, headers: extra = {} } = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
    headers["Mcp-Protocol-Version"] = "2025-06-18";
  }
  Object.assign(headers, extra);
  const res = await fetch(mcpURL, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { res, text };
}

export const INTROSPECT_SECRET = "introspect-secret-for-tests";
export const DEFAULT_RESOURCE = "https://mcp.spicrawl.com/chatgpt/mcp";

/** An access token in the shape the authorization server issues. */
export const oat = (name) => `spicrawl_oat_${name}_${"x".repeat(24)}`;

/**
 * A fake authorization server's introspection endpoint (POST /api/oauth/introspect).
 * `tokens` maps an access token to the claims answered for it; anything else is
 * `{active:false}`. A claim set may be a function, called per request.
 */
export async function startFakeIntrospection() {
  const fake = { tokens: new Map(), requests: [], url: "", close: null, mode: "up" };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    const token = form.get("token");
    fake.requests.push({ method: req.method, path: req.url, auth: req.headers.authorization, contentType: req.headers["content-type"], token });
    const send = (status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (fake.mode === "503") return send(503, { error: "down" });
    if (req.method !== "POST" || req.url !== "/api/oauth/introspect") return send(404, { error: "not_found" });
    if (req.headers.authorization !== `Bearer ${INTROSPECT_SECRET}`) return send(401, { error: "invalid_client" });
    const claims = fake.tokens.get(token);
    if (!claims) return send(200, { active: false });
    send(200, typeof claims === "function" ? claims() : claims);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.count = (token) => fake.requests.filter((r) => r.token === token).length;
  fake.close = async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
  };
  return fake;
}

/** Active claims for `api_key` on the default resource, valid for an hour unless overridden. */
export function claims(overrides = {}) {
  return {
    active: true,
    aud: DEFAULT_RESOURCE,
    scope: "scrape batch",
    exp: Math.floor(Date.now() / 1000) + 3600,
    client_id: "chatgpt",
    grant_id: "grt_1",
    org_id: "org_1",
    project_id: "prj_1",
    api_key: VALID_KEY,
    ...overrides,
  };
}

/** A raw JSON-RPC POST to /chatgpt/mcp with `token` as bearer; parses a JSON answer. */
export async function chatgptPost(url, { token, body = INITIALIZE_BODY, headers = {} } = {}) {
  const h = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Protocol-Version": "2025-06-18", ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: "POST", headers: h, body: JSON.stringify(body) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { res, text, json };
}

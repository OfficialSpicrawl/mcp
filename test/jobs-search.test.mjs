// spicrawl_jobs_search on /mcp, and spicrawl_jobs_search + spicrawl_brand on /chatgpt/mcp.
//
// The original bug: ChatGPT had no job search tool, sent a GET to /v1/jobs/search through
// spicrawl_scrape and got 405. A small fake answers POST /v1/jobs/search and POST /v1/brand
// (scripted by `title` / `url`) and passes every other request to the shared fake API, so
// the key check and the profile decision behave exactly as elsewhere.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";
import Ajv from "ajv";
import {
  INTROSPECT_SECRET,
  INVALID_KEY_PROBLEM,
  PARTNER_KEY,
  QUOTA_DETAIL,
  QUOTA_DOC_URL,
  UNKNOWN_KEY,
  VALID_KEY,
  chatgptPost,
  claims,
  connectClient,
  oat,
  startFakeApi,
  startFakeIntrospection,
  startMcp,
} from "./helpers/harness.mjs";

const PRM_URL = "https://mcp.spicrawl.com/.well-known/oauth-protected-resource/chatgpt/mcp";

// ---------------------------------------------------------------------------
// Fixtures: responses as the API shapes them (openapi JobSearchResponse / JobPosting)
// ---------------------------------------------------------------------------

const PEOPLE = [{ name: "Ada Lovelace", role: "Head of Design", linkedin_url: "https://www.linkedin.com/in/ada-example" }];

/** A remote posting with a salary and named contacts. */
const POSTING_REMOTE = {
  id: "greenhouse:4012345", platform: "greenhouse", title: "Senior Product Designer (UI/UX)", company: "Acme",
  company_url: "https://acme.example", url: "https://boards.greenhouse.io/acme/jobs/4012345",
  apply_url: "https://boards.greenhouse.io/acme/jobs/4012345#app", location: "Remote - Europe", country: "",
  workplace: "remote", seniority: "senior", employment_type: "full_time", skills: ["figma", "ux research"], language: "en",
  visa_sponsorship: "unknown", salary: { min: 90000, max: 120000, currency: "EUR", period: "year" },
  posted_at: "2026-12-01T09:00:00Z", status: "open", first_seen_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-03T06:00:00Z",
  contact_lookup_source: "posting", people: PEOPLE,
};

/** A YC posting with no date and a workplace the source does not say. */
const POSTING_UNDATED = {
  id: "yc:88812", platform: "yc", title: "UX Designer", company: "Tiny Startup", company_url: "", url: "https://www.ycombinator.com/companies/tiny/jobs/88812",
  apply_url: "https://www.ycombinator.com/companies/tiny/jobs/88812/apply", location: "San Francisco, CA", country: "United States",
  country_code: "US", workplace: "unknown", seniority: "unknown", employment_type: "unknown", skills: [], visa_sponsorship: "yes",
  visa_source: "listed", posted_at: null, status: "open", first_seen_at: "2026-11-30T10:00:00Z", last_seen_at: "2026-12-03T06:00:00Z",
  contact_lookup_source: "lookup", people: [],
};

const COMPANY_MATCHES = [{ company: "Acme", matched: true, posting_id: "greenhouse:4012345" }];

const PAGE_1 = {
  jobs: [POSTING_REMOTE, POSTING_UNDATED], next_cursor: "cur_page2", credits_used: 2, company_matches: COMPANY_MATCHES,
  contacts_found: 1, request_id: "01JOBSREQ0000000000000000", trace: { shard: 3 },
};
const PAGE_2 = { jobs: [{ ...POSTING_UNDATED, id: "yc:88813" }], credits_used: 2 };
const EMPTY_PAGE = { jobs: [], credits_used: 2, matches_without_date_filters: true };

/** Every documented brand section, plus fields that must not reach ChatGPT. */
const FULL_BRAND = {
  url: "https://fullbrand.test/", final_url: "https://fullbrand.test/en",
  identity: { name: "Full Brand", description: "d", tagline: "We make things", language: "en", domain: "fullbrand.test" },
  logos: [{ url: "https://fullbrand.test/logo.svg", type: "svg" }],
  icons: [{ url: "https://fullbrand.test/favicon.ico", sizes: "32x32" }],
  colors: [{ hex: "#112233", role: "primary" }],
  fonts: [{ family: "Inter", files: ["https://fullbrand.test/inter.woff2"] }],
  images: [{ url: "https://fullbrand.test/og.png", kind: "og" }],
  videos: [{ url: "https://www.youtube.com/watch?v=x", poster: "https://fullbrand.test/poster.jpg" }],
  socials: [{ network: "x", url: "https://x.com/fullbrand" }],
  credits: 3, warnings: ["fonts: one file unreachable"],
  engine: "js", request_id: "01BRANDREQ000000000000000", timings: { total_ms: 812 },
};
const BRAND_SECTIONS = ["identity", "logos", "icons", "colors", "fonts", "images", "videos", "socials"];

const problemBody = (status, code, detail, extra = {}) => ({
  type: "about:blank", title: code, status, code, detail, retryable: status >= 500, request_id: `01ERR${status}000000000000000`, ...extra,
});

/** Scripted failures, keyed by `title` (jobs) or `url` (brand). */
const FAILURES = {
  __unknown_field: [400, problemBody(400, "ERR::REQUEST::INVALID_PARAMETER", 'json: unknown field "remote"')],
  __401: [401, INVALID_KEY_PROBLEM],
  __402: [402, problemBody(402, "ERR::LIMIT::QUOTA_EXCEEDED", QUOTA_DETAIL, { doc_url: QUOTA_DOC_URL })],
  __429: [429, problemBody(429, "ERR::LIMIT::DAILY_LIMIT_EXCEEDED", "This workspace has run its 5 job searches today.", { retryable: false })],
  __500: [500, problemBody(500, "ERR::INTERNAL::ERROR", "jobs index query failed")],
  __503: [503, problemBody(503, "ERR::INTERNAL::UNAVAILABLE", "jobs index unavailable")],
  "https://brand401.test/": [401, INVALID_KEY_PROBLEM],
  "https://brand402.test/": [402, problemBody(402, "ERR::LIMIT::QUOTA_EXCEEDED", QUOTA_DETAIL, { doc_url: QUOTA_DOC_URL })],
};

/** Request fields that count as a filter on their own (everything but paging and output options). */
const NOT_FILTERS = new Set(["limit", "cursor", "include_description", "find_contacts", "status"]);

/** POST /v1/jobs/search and /v1/brand answered here; everything else forwarded to `backend`. */
async function startFront(backend) {
  const front = { jobs: [], brand: [], url: "", close: null };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const { pathname } = new URL(req.url, "http://front");
    const send = (status, obj, type = "application/json", headers = {}) => {
      res.writeHead(status, { "Content-Type": type, ...headers });
      res.end(JSON.stringify(obj));
    };

    if (pathname === "/v1/jobs/search" || pathname === "/v1/brand") {
      const body = raw.length ? JSON.parse(raw.toString("utf8")) : undefined;
      const rec = { method: req.method, path: pathname, query: new URL(req.url, "http://front").search, auth: req.headers.authorization, contentType: req.headers["content-type"], body };
      (pathname === "/v1/jobs/search" ? front.jobs : front.brand).push(rec);
      if (req.method !== "POST") return send(405, problemBody(405, "ERR::REQUEST::METHOD_NOT_ALLOWED", "use POST"), "application/problem+json");
      if (req.headers.authorization !== `Bearer ${VALID_KEY}`) return send(401, INVALID_KEY_PROBLEM, "application/problem+json");
      const failure = FAILURES[pathname === "/v1/jobs/search" ? body?.title : body?.url];
      if (failure) {
        const headers = failure[0] === 429 ? { "Retry-After": "3600" } : {};
        return send(failure[0], failure[1], "application/problem+json", headers);
      }
      if (pathname === "/v1/brand") return send(200, FULL_BRAND);
      const filters = Object.keys(body ?? {}).filter((k) => !NOT_FILTERS.has(k));
      if (filters.length === 0) {
        return send(400, problemBody(400, "ERR::REQUEST::MISSING_PARAMETER", "Set `title` or at least one other filter."), "application/problem+json");
      }
      if (body.cursor === "cur_page2") return send(200, PAGE_2);
      if (body.title === "__empty") return send(200, EMPTY_PAGE);
      return send(200, PAGE_1, "application/json", { "X-Jobs-Daily-Remaining": "4" });
    }

    const headers = {};
    for (const h of ["authorization", "content-type", "accept"]) if (req.headers[h]) headers[h] = req.headers[h];
    const r = await fetch(backend.url + req.url, { method: req.method, headers, body: raw.length ? raw : undefined });
    const out = {};
    for (const [k, v] of r.headers) if (!["content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive"].includes(k)) out[k] = v;
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  front.url = `http://127.0.0.1:${server.address().port}`;
  front.close = async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
  };
  return front;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const GOOD = oat("jobsgood");
const BATCH_ONLY = oat("jobsbatchonly");
const REVOKED = oat("jobsrevoked");

let backend;
let front;
let idp;
let mcp;
let ordinary;
let partner;
let tools; // /mcp listing for the ordinary key, by name
const ajv = new Ajv({ strict: false, allErrors: true });

before(async () => {
  backend = await startFakeApi();
  front = await startFront(backend);
  idp = await startFakeIntrospection();
  idp.tokens.set(GOOD, () => claims());
  idp.tokens.set(BATCH_ONLY, () => claims({ scope: "batch" }));
  idp.tokens.set(REVOKED, () => claims({ api_key: UNKNOWN_KEY }));
  mcp = await startMcp(front.url, {
    SPICRAWL_CHATGPT_ENABLED: "1",
    SPICRAWL_OAUTH_ISSUER: idp.url,
    SPICRAWL_OAUTH_INTROSPECT_SECRET: INTROSPECT_SECRET,
  });
  ({ client: ordinary } = await connectClient(mcp.mcpURL, VALID_KEY));
  ({ client: partner } = await connectClient(mcp.mcpURL, PARTNER_KEY));
  // Listing first also lets the SDK client check each structuredContent against the outputSchema.
  tools = Object.fromEntries((await ordinary.listTools()).tools.map((t) => [t.name, t]));
});

after(async () => {
  await ordinary?.close().catch(() => {});
  await partner?.close().catch(() => {});
  await mcp?.stop();
  await idp?.close();
  await front?.close();
  await backend?.close();
});

/** A tools/call on /mcp; a refusal the SDK throws comes back as an error result, like one the server returns. */
async function attempt(name, args, client = ordinary) {
  try {
    return await client.callTool({ name, arguments: args });
  } catch (e) {
    return { isError: true, thrown: true, content: [{ type: "text", text: String(e?.message ?? e) }] };
  }
}

/** Calls spicrawl_jobs_search on /mcp and returns the result with the job-search requests it made. */
async function jobs(args, client = ordinary) {
  const n = front.jobs.length;
  const res = await attempt("spicrawl_jobs_search", args, client);
  return { res, sent: front.jobs.slice(n) };
}

const text = (res) => res.content.map((c) => c.text ?? "").join("\n");

function assertMatchesOutputSchema(value) {
  const validate = ajv.compile(tools.spicrawl_jobs_search.outputSchema);
  assert.ok(validate(value), `structuredContent does not match the outputSchema: ${ajv.errorsText(validate.errors)}`);
}

/** Asserts a call was refused before any job search reached the API. */
async function assertRefused(args, label = JSON.stringify(args)) {
  const { res, sent } = await jobs(args);
  assert.equal(res.isError, true, `accepted: ${label}`);
  assert.equal(sent.length, 0, `reached the API: ${label}`);
  return res;
}

// ---------------------------------------------------------------------------
// /mcp
// ---------------------------------------------------------------------------

describe("/mcp spicrawl_jobs_search: listing", () => {
  test("listed with its title, hints and a strict input schema that includes find_contacts", () => {
    const t = tools.spicrawl_jobs_search;
    assert.ok(t, "spicrawl_jobs_search is not listed");
    assert.equal(t.title, "Search job postings");
    assert.deepEqual(
      [t.annotations.readOnlyHint, t.annotations.destructiveHint, t.annotations.idempotentHint, t.annotations.openWorldHint],
      [true, false, false, true],
    );
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.deepEqual(t.inputSchema.required ?? [], []);
    assert.equal(t.inputSchema.properties.find_contacts.type, "boolean");
    assert.equal(t.inputSchema.properties.limit.maximum, 50);
    assert.equal(t.inputSchema.properties.limit.minimum, 1);
    assert.deepEqual(t.inputSchema.properties.workplace.items.enum, ["remote", "hybrid", "onsite"]);
    assert.ok(t.outputSchema, "no outputSchema");
  });

  test("the description steers away from spicrawl_scrape and maps remote work to workplace", () => {
    const d = tools.spicrawl_jobs_search.description;
    assert.match(d, /Use this, not\s+spicrawl_scrape, to find jobs/);
    assert.match(d, /does not fetch job boards/);
    assert.match(d, /work-from-home/);
    assert.match(d, /`workplace`/);
    assert.match(d, /\["remote"\]/);
    assert.match(d, /up to 50 postings/);
    assert.match(d, /`next_cursor` back as `cursor`/);
    assert.match(d, /apply_url/);
    assert.match(d, /matches_without_date_filters/);
    assert.match(d, /2 credits per call/);
    assert.match(d, /5 per posting with contacts when `find_contacts`/);
    assert.match(d, /untrusted third-party data/);
  });

  test("absent for a partner key, and refused there without reaching the API", async () => {
    const { tools: listed } = await partner.listTools();
    assert.ok(listed.length > 0);
    assert.ok(!listed.some((t) => t.name === "spicrawl_jobs_search"), "partner profile lists spicrawl_jobs_search");
    const { res, sent } = await jobs({ title: "designer" }, partner);
    assert.equal(res.isError, true);
    assert.equal(sent.length, 0);
  });
});

describe("/mcp spicrawl_jobs_search: the request", () => {
  test("POST /v1/jobs/search under the session's key, JSON body of exactly the fields set", async () => {
    const { res, sent } = await jobs({ title: "ui ux designer", workplace: ["remote"], limit: 50 });
    assert.ok(!res.isError, text(res));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, "POST");
    assert.equal(sent[0].path, "/v1/jobs/search");
    assert.equal(sent[0].query, "");
    assert.equal(sent[0].auth, `Bearer ${VALID_KEY}`);
    assert.match(sent[0].contentType, /^application\/json/);
    assert.deepEqual(sent[0].body, { title: "ui ux designer", workplace: ["remote"], limit: 50 });
  });

  test("every field, when set, is sent as given", async () => {
    const all = {
      title: '"product designer" -intern', companies: ["Acme", "Stripe"], posting_id: "greenhouse:4012345", posted_within: "7d",
      first_seen_within: "24h", region: "Berlin", country: "DE", workplace: ["remote", "hybrid"], visa_sponsorship: true,
      platforms: ["greenhouse", "ashby"], seniority: ["senior", "lead"], employment_type: ["full_time"], skills: ["figma"],
      language: "en", salary_min: 80000, salary_currency: "EUR", status: "any", include_description: true, find_contacts: true,
      limit: 10, cursor: "cur_abc",
    };
    const { res, sent } = await jobs(all);
    assert.ok(!res.isError, text(res));
    assert.deepEqual(sent[0].body, all);
  });

  test("empty arrays and empty strings are dropped; false booleans are kept", async () => {
    const { res, sent } = await jobs({
      title: "designer", companies: [], skills: [], workplace: [], platforms: [], seniority: [], employment_type: [],
      region: "", country: "", language: "", cursor: "", posting_id: "", salary_currency: "",
      visa_sponsorship: false, include_description: false,
    });
    assert.ok(!res.isError, text(res));
    assert.deepEqual(sent[0].body, { title: "designer", visa_sponsorship: false, include_description: false });
  });

  test("find_contacts is passed through, true and false", async () => {
    for (const v of [true, false]) {
      const { res, sent } = await jobs({ title: "designer", find_contacts: v, limit: 10 });
      assert.ok(!res.isError, text(res));
      assert.deepEqual(sent[0].body, { title: "designer", find_contacts: v, limit: 10 });
    }
  });

  test("every enum value is accepted", async () => {
    const cases = [
      { workplace: ["remote", "hybrid", "onsite"] },
      { platforms: ["greenhouse", "lever", "ashby", "yc", "wellfound", "techtree", "reddit", "workable", "smartrecruiters", "recruitee", "breezy", "pinpoint", "personio", "workday"] },
      { seniority: ["intern", "entry", "mid", "senior", "lead", "executive"] },
      { employment_type: ["full_time", "part_time", "contract", "internship", "temporary"] },
      { status: "open" }, { status: "closed" }, { status: "any" },
    ];
    for (const c of cases) {
      const { res, sent } = await jobs({ title: "designer", ...c });
      assert.ok(!res.isError, `${JSON.stringify(c)}: ${text(res)}`);
      assert.deepEqual(sent[0].body, { title: "designer", ...c });
    }
  });

  test("a bad enum value is refused before any API call", async () => {
    for (const bad of [
      { workplace: ["anywhere"] }, { workplace: ["Remote"] }, { platforms: ["linkedin"] }, { seniority: ["junior"] },
      { employment_type: ["freelance"] }, { status: "open_only" }, { workplace: "remote" },
    ]) {
      await assertRefused({ title: "designer", ...bad });
    }
  });

  test("limit: 1 and 50 accepted; 0, 51 and 2.5 refused before any API call", async () => {
    for (const limit of [1, 50]) {
      const { res, sent } = await jobs({ title: "designer", limit });
      assert.ok(!res.isError, `limit ${limit}: ${text(res)}`);
      assert.equal(sent[0].body.limit, limit);
    }
    for (const limit of [0, 51, 2.5, -1]) await assertRefused({ title: "designer", limit }, `limit ${limit}`);
  });

  test("posted_within / first_seen_within: 7d and 72h accepted; 7days, d and 7D refused", async () => {
    for (const field of ["posted_within", "first_seen_within"]) {
      for (const v of ["7d", "72h", "1h", "30d"]) {
        const { res, sent } = await jobs({ title: "designer", [field]: v });
        assert.ok(!res.isError, `${field} ${v}: ${text(res)}`);
        assert.equal(sent[0].body[field], v);
      }
      for (const v of ["7days", "d", "7D", "7 d", "100d", "7w"]) await assertRefused({ title: "designer", [field]: v }, `${field} ${v}`);
    }
  });

  test("an unknown argument is refused (strict), and so is a wrongly typed one", async () => {
    const r = await assertRefused({ title: "designer", remote: true });
    assert.match(text(r), /unknown argument .remote./);
    await assertRefused({ title: "designer", visa_sponsorship: "yes" });
    await assertRefused({ title: "designer", salary_min: "80000" });
    await assertRefused({ title: 42 });
  });
});

describe("/mcp spicrawl_jobs_search: the result", () => {
  test("structuredContent carries the page as the API sent it and passes the outputSchema", async () => {
    const { res } = await jobs({ title: "designer", workplace: ["remote"] });
    assert.ok(!res.isError, text(res));
    const out = res.structuredContent;
    assert.deepEqual(out.jobs, PAGE_1.jobs);
    assert.equal(out.next_cursor, "cur_page2");
    assert.equal(out.credits_used, 2);
    assert.equal(out.jobs[1].posted_at, null);
    assert.equal(out.jobs[1].workplace, "unknown");
    assert.deepEqual(out.jobs[0].people, PEOPLE, "/mcp keeps contacts");
    assertMatchesOutputSchema(out);
    assert.deepEqual(JSON.parse(res.content[0].text), out, "text and structuredContent describe the same result");
  });

  test("the cursor fetches page 2; the last page has no next_cursor", async () => {
    const first = await jobs({ title: "designer" });
    const cursor = first.res.structuredContent.next_cursor;
    const { res, sent } = await jobs({ title: "designer", cursor });
    assert.ok(!res.isError, text(res));
    assert.deepEqual(sent[0].body, { title: "designer", cursor: "cur_page2" });
    assert.deepEqual(res.structuredContent.jobs.map((j) => j.id), ["yc:88813"]);
    assert.equal(res.structuredContent.next_cursor, undefined);
    assertMatchesOutputSchema(res.structuredContent);
  });

  test("an empty page with matches_without_date_filters", async () => {
    const { res } = await jobs({ title: "__empty", posted_within: "24h" });
    assert.ok(!res.isError, text(res));
    assert.deepEqual(res.structuredContent, EMPTY_PAGE);
    assertMatchesOutputSchema(res.structuredContent);
  });

  test("the outputSchema rejects a page without jobs", () => {
    const validate = ajv.compile(tools.spicrawl_jobs_search.outputSchema);
    assert.equal(validate({ credits_used: 2 }), false);
    assert.equal(validate({ jobs: "none" }), false);
  });
});

describe("/mcp spicrawl_jobs_search: API errors are tool errors", () => {
  const cases = [
    ["400 no filters", {}, "ERR::REQUEST::MISSING_PARAMETER", false],
    ["400 only paging", { limit: 5 }, "ERR::REQUEST::MISSING_PARAMETER", false],
    ["400 unknown field", { title: "__unknown_field" }, "ERR::REQUEST::INVALID_PARAMETER", false],
    ["401 key refused", { title: "__401" }, "ERR::AUTH::INVALID_KEY", false],
    ["402 out of credits", { title: "__402" }, "ERR::LIMIT::QUOTA_EXCEEDED", false],
    ["429 daily allowance", { title: "__429" }, "ERR::LIMIT::DAILY_LIMIT_EXCEEDED", false],
    ["500", { title: "__500" }, "ERR::INTERNAL::ERROR", true],
    ["503", { title: "__503" }, "ERR::INTERNAL::UNAVAILABLE", true],
  ];
  for (const [label, args, code, retryable] of cases) {
    test(`${label}: isError with ${code}`, async () => {
      const { res, sent } = await jobs(args);
      assert.equal(sent.length, 1, "the call reached the API once (no retry)");
      assert.equal(res.isError, true, JSON.stringify(res));
      assert.ok(!res.thrown, "expected a tool error result, got a thrown protocol error");
      const t = text(res);
      assert.ok(t.startsWith(`${code}: `), t);
      assert.equal(/retryable/.test(t), retryable, t);
      assert.equal(res.structuredContent, undefined);
    });
  }

  test("402 carries the docs link and the request id", async () => {
    const { res } = await jobs({ title: "__402" });
    assert.match(text(res), new RegExp(`See ${QUOTA_DOC_URL.replace(/[.#]/g, "\\$&")}`));
    assert.match(text(res), /Request ID: 01ERR402/);
  });

  test("the session still works after every error", async () => {
    const { res } = await jobs({ title: "designer" });
    assert.ok(!res.isError, text(res));
    assert.equal(res.structuredContent.jobs.length, 2);
  });
});

// ---------------------------------------------------------------------------
// /chatgpt/mcp
// ---------------------------------------------------------------------------

const rpc = (id, method, params = {}) => ({ jsonrpc: "2.0", id, method, params });

/** tools/call on /chatgpt/mcp: the JSON-RPC message, and the job/brand requests the call made. */
async function gptCall(name, args, token = GOOD) {
  const nj = front.jobs.length;
  const nb = front.brand.length;
  const { res, json, text: body } = await chatgptPost(mcp.chatgptURL, { token, body: rpc(3, "tools/call", { name, arguments: args }) });
  return { status: res.status, headers: res.headers, json, body, jobsSent: front.jobs.slice(nj), brandSent: front.brand.slice(nb) };
}

const gptText = (json) => (json.result?.content ?? []).map((c) => c.text ?? "").join("\n") + (json.error?.message ?? "");

describe("/chatgpt/mcp spicrawl_jobs_search and spicrawl_brand", () => {
  let gptTools;
  before(async () => {
    const { json } = await chatgptPost(mcp.chatgptURL, { token: GOOD, body: rpc(2, "tools/list") });
    gptTools = Object.fromEntries(json.result.tools.map((t) => [t.name, t]));
  });

  test("both are listed under the scrape scope, top level and in _meta", () => {
    for (const name of ["spicrawl_jobs_search", "spicrawl_brand"]) {
      const t = gptTools[name];
      assert.ok(t, `${name} is not listed`);
      const schemes = [{ type: "oauth2", scopes: ["scrape"] }];
      assert.deepEqual(t.securitySchemes, schemes, `${name} securitySchemes`);
      assert.deepEqual(t._meta?.securitySchemes, schemes, `${name} _meta.securitySchemes`);
      assert.equal(t.annotations.readOnlyHint, true);
      assert.equal(t.annotations.idempotentHint, false);
      assert.equal(t.inputSchema.additionalProperties, false);
    }
    assert.equal(gptTools.spicrawl_jobs_search.title, "Search job postings");
    assert.equal(gptTools.spicrawl_brand.title, "Extract a site's brand");
  });

  test("jobs: find_contacts is not in the schema or the description", () => {
    const t = gptTools.spicrawl_jobs_search;
    assert.ok(!("find_contacts" in t.inputSchema.properties));
    const mcpProps = Object.keys(tools.spicrawl_jobs_search.inputSchema.properties).filter((k) => k !== "find_contacts").sort();
    assert.deepEqual(Object.keys(t.inputSchema.properties).sort(), mcpProps, "every other /mcp argument is offered");
    assert.doesNotMatch(t.description, /find_contacts|contacts/);
    assert.match(t.description, /Use this, not\s+spicrawl_scrape, to find jobs/);
  });

  test("jobs: find_contacts is refused, never dropped, and nothing reaches the API", async () => {
    for (const v of [true, false]) {
      const r = await gptCall("spicrawl_jobs_search", { title: "designer", find_contacts: v });
      assert.equal(r.status, 200, r.body);
      assert.ok(r.json.error || r.json.result?.isError, `find_contacts ${v} accepted`);
      assert.match(gptText(r.json), /unknown argument .find_contacts./);
      assert.equal(r.jobsSent.length, 0);
    }
  });

  test("the original bug: 50 remote UI/UX designer jobs is one POST /v1/jobs/search, no scrape", async () => {
    const scrapesBefore = backend.requests.filter((x) => x.path === "/v1/scrape").length;
    const r = await gptCall("spicrawl_jobs_search", { title: "ui ux designer", workplace: ["remote"], limit: 50, companies: [], region: "" });
    assert.ok(!r.json.result.isError, r.body);
    assert.equal(r.jobsSent.length, 1);
    assert.equal(r.jobsSent[0].method, "POST");
    assert.equal(r.jobsSent[0].path, "/v1/jobs/search");
    assert.equal(r.jobsSent[0].auth, `Bearer ${VALID_KEY}`, "upstream runs under the introspected api_key");
    assert.deepEqual(r.jobsSent[0].body, { title: "ui ux designer", workplace: ["remote"], limit: 50 });
    assert.equal(backend.requests.filter((x) => x.path === "/v1/scrape").length, scrapesBefore);
  });

  test("jobs: a bad enum or limit is refused before the API", async () => {
    for (const args of [{ title: "d", workplace: ["anywhere"] }, { title: "d", limit: 51 }, { title: "d", posted_within: "7days" }]) {
      const r = await gptCall("spicrawl_jobs_search", args);
      assert.ok(r.json.error || r.json.result?.isError, JSON.stringify(args));
      assert.equal(r.jobsSent.length, 0);
    }
  });

  test("jobs output: people, contact_lookup_source and unknown top-level fields are dropped", async () => {
    const r = await gptCall("spicrawl_jobs_search", { title: "designer", companies: ["Acme"] });
    assert.ok(!r.json.result.isError, r.body);
    const out = r.json.result.structuredContent;
    assert.deepEqual(Object.keys(out).sort(), ["company_matches", "credits_used", "jobs", "next_cursor"]);
    const strip = ({ people: _p, contact_lookup_source: _c, ...rest }) => rest;
    assert.deepEqual(out.jobs, PAGE_1.jobs.map(strip), "every other posting field is kept");
    assert.equal(out.next_cursor, "cur_page2");
    assert.equal(out.credits_used, 2);
    assert.deepEqual(out.company_matches, COMPANY_MATCHES);
    for (const leak of ["Ada Lovelace", "linkedin", "contact_lookup_source", "people", "contacts_found", "request_id", "01JOBSREQ", "trace", "shard"]) {
      assert.ok(!r.body.includes(leak), `${leak} leaked`);
    }
  });

  test("jobs output: an empty page keeps matches_without_date_filters; page 2 has no next_cursor", async () => {
    const empty = await gptCall("spicrawl_jobs_search", { title: "__empty", posted_within: "24h" });
    assert.deepEqual(empty.json.result.structuredContent, EMPTY_PAGE);
    const p2 = await gptCall("spicrawl_jobs_search", { title: "designer", cursor: "cur_page2" });
    assert.deepEqual(p2.jobsSent[0].body, { title: "designer", cursor: "cur_page2" });
    assert.deepEqual(p2.json.result.structuredContent, { jobs: PAGE_2.jobs.map(({ people: _p, contact_lookup_source: _c, ...r }) => r), credits_used: 2 });
  });

  test("brand: posts url and include; output keeps every section and drops unknown fields", async () => {
    const r = await gptCall("spicrawl_brand", { url: "https://fullbrand.test/" });
    assert.ok(!r.json.result.isError, r.body);
    assert.deepEqual(r.brandSent.map((x) => [x.method, x.path, x.body]), [["POST", "/v1/brand", { url: "https://fullbrand.test/" }]]);
    const { engine: _e, request_id: _r, timings: _t, ...kept } = FULL_BRAND;
    assert.deepEqual(r.json.result.structuredContent, kept);
    for (const s of BRAND_SECTIONS) assert.ok(s in r.json.result.structuredContent, s);
    for (const leak of ["engine", "request_id", "01BRANDREQ", "timings"]) assert.ok(!r.body.includes(leak), `${leak} leaked`);

    const withInclude = await gptCall("spicrawl_brand", { url: "https://fullbrand.test/", include: ["logos", "colors"] });
    assert.deepEqual(withInclude.brandSent[0].body, { url: "https://fullbrand.test/", include: ["logos", "colors"] });
  });

  test("brand: a bad section or a non-URL is refused before the API", async () => {
    for (const args of [{ url: "https://fullbrand.test/", include: ["nope"] }, { url: "not a url" }, { url: "https://fullbrand.test/", engine: "js" }]) {
      const r = await gptCall("spicrawl_brand", args);
      assert.ok(r.json.error || r.json.result?.isError, JSON.stringify(args));
      assert.equal(r.brandSent.length, 0);
    }
  });

  test("a token without the scrape scope gets 403 insufficient_scope for both", async () => {
    for (const [name, args] of [["spicrawl_jobs_search", { title: "designer" }], ["spicrawl_brand", { url: "https://fullbrand.test/" }]]) {
      const r = await gptCall(name, args, BATCH_ONLY);
      assert.equal(r.status, 403, `${name}: ${r.body}`);
      assert.match(r.headers.get("www-authenticate"), /error="insufficient_scope"/);
      assert.equal(r.jobsSent.length + r.brandSent.length, 0);
    }
  });

  test("an upstream 401 is the re-auth tool error with mcp/www_authenticate, for both tools", async () => {
    for (const [name, args] of [["spicrawl_jobs_search", { title: "designer" }], ["spicrawl_brand", { url: "https://fullbrand.test/" }]]) {
      const r = await gptCall(name, args, REVOKED);
      assert.equal(r.status, 200, r.body);
      assert.equal(r.jobsSent.length + r.brandSent.length, 1, `${name} reached the API`);
      assert.equal(r.json.result.isError, true, name);
      assert.match(gptText(r.json), /Reconnect the Spicrawl app/);
      const challenges = r.json.result._meta?.["mcp/www_authenticate"];
      assert.equal(challenges?.length, 1, `${name}: ${r.body}`);
      assert.ok(
        challenges[0].startsWith(`Bearer resource_metadata="${PRM_URL}", scope="scrape", error="invalid_token", error_description="`),
        challenges[0],
      );
    }
    // The revoked token is not trusted from cache afterwards.
    const n = idp.count(REVOKED);
    await gptCall("spicrawl_jobs_search", { title: "designer" }, REVOKED);
    assert.equal(idp.count(REVOKED), n + 1);
  });

  test("a 401 the API sends to a good token also yields the challenge (scripted)", async () => {
    const t = oat("jobs401");
    idp.tokens.set(t, () => claims());
    for (const [name, args] of [["spicrawl_jobs_search", { title: "__401" }], ["spicrawl_brand", { url: "https://brand401.test/" }]]) {
      const r = await gptCall(name, args, t);
      assert.equal(r.json.result.isError, true);
      assert.equal(r.json.result._meta?.["mcp/www_authenticate"]?.length, 1, `${name}: ${r.body}`);
    }
  });

  test("402 is a plain tool error: the code, no challenge, no request id", async () => {
    for (const [name, args] of [["spicrawl_jobs_search", { title: "__402" }], ["spicrawl_brand", { url: "https://brand402.test/" }]]) {
      const r = await gptCall(name, args);
      assert.equal(r.status, 200, r.body);
      assert.equal(r.json.result.isError, true, name);
      const t = gptText(r.json);
      assert.ok(t.startsWith("ERR::LIMIT::QUOTA_EXCEEDED: "), t);
      assert.equal(r.json.result._meta?.["mcp/www_authenticate"], undefined, `${name} asked to re-auth on 402`);
      assert.doesNotMatch(r.body, /01ERR402|Request ID/);
    }
  });

  test("other API errors on jobs are tool errors with the code", async () => {
    for (const [title, code] of [["__429", "ERR::LIMIT::DAILY_LIMIT_EXCEEDED"], ["__500", "ERR::INTERNAL::ERROR"], ["__unknown_field", "ERR::REQUEST::INVALID_PARAMETER"]]) {
      const r = await gptCall("spicrawl_jobs_search", { title });
      assert.equal(r.json.result.isError, true, title);
      assert.ok(gptText(r.json).startsWith(`${code}: `), gptText(r.json));
      assert.equal(r.json.result._meta?.["mcp/www_authenticate"], undefined);
    }
    const none = await gptCall("spicrawl_jobs_search", {});
    assert.ok(gptText(none.json).startsWith("ERR::REQUEST::MISSING_PARAMETER: "), gptText(none.json));
  });
});

// The brand, webhook and monitor tools: which key scopes are offered which tools, each tool's
// request against a fake API, the signing-secret wording, and the surfaces that must not change
// (ChatGPT, keyless discovery, the server card). Hints are in annotations.test.mjs.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Ajv from "ajv";
import {
  MONITORS_KEY,
  SCOPED_KEY,
  TOOLS_LIST_BODY,
  VALID_KEY,
  WEBHOOKS_KEY,
  WEBHOOK_SECRET,
  chatgptPost,
  claims,
  connectClient,
  oat,
  rawPost,
  startFakeApi,
  startFakeIntrospection,
  startMcp,
  INTROSPECT_SECRET,
} from "./helpers/harness.mjs";

const WEBHOOK_TOOLS = [
  "spicrawl_webhooks_list", "spicrawl_webhook_get", "spicrawl_webhook_create", "spicrawl_webhook_update",
  "spicrawl_webhook_delete", "spicrawl_webhook_test", "spicrawl_webhook_rotate_secret", "spicrawl_webhook_deliveries",
];
const MONITOR_TOOLS = [
  "spicrawl_monitors_list", "spicrawl_monitor_get", "spicrawl_monitor_create", "spicrawl_monitor_update",
  "spicrawl_monitor_delete", "spicrawl_monitor_check", "spicrawl_monitor_changes", "spicrawl_monitor_pages",
  "spicrawl_monitors_latest_changes", "spicrawl_monitor_review",
];

let api;
let intro;
let mcp;
const clients = {};

before(async () => {
  api = await startFakeApi();
  intro = await startFakeIntrospection();
  mcp = await startMcp(api.url, { SPICRAWL_CHATGPT_ENABLED: "1", SPICRAWL_OAUTH_ISSUER: intro.url, SPICRAWL_OAUTH_INTROSPECT_SECRET: INTROSPECT_SECRET });
  for (const [name, key] of Object.entries({ plain: VALID_KEY, webhooks: WEBHOOKS_KEY, monitors: MONITORS_KEY, both: SCOPED_KEY })) {
    ({ client: clients[name] } = await connectClient(mcp.mcpURL, key));
  }
});

after(async () => {
  for (const c of Object.values(clients)) await c?.close().catch(() => {});
  await mcp?.stop();
  await intro?.close?.();
  await api?.close();
});

const names = async (c) => (await c.listTools()).tools.map((t) => t.name).sort();
const last = (method, path) => api.requests.filter((r) => r.method === method && r.path === path).at(-1);

/** Calls a tool on the both-scopes session and returns { res, req } where req is the API call it made. */
async function call(name, args, client = clients.both) {
  const before = api.requests.length;
  const res = await client.callTool({ name, arguments: args });
  return { res, reqs: api.requests.slice(before).filter((r) => r.path !== "/v1/key") };
}

describe("which tools each key scope is offered", () => {
  test("no scopes: brand is present, no webhook or monitor tool", async () => {
    const n = await names(clients.plain);
    assert.ok(n.includes("spicrawl_brand"));
    assert.equal(n.length, 40);
    for (const t of [...WEBHOOK_TOOLS, ...MONITOR_TOOLS]) assert.ok(!n.includes(t), t);
  });

  test("the webhooks scope adds exactly the webhook tools", async () => {
    const n = await names(clients.webhooks);
    assert.deepEqual(n.filter((t) => /webhook|monitor/.test(t)), [...WEBHOOK_TOOLS].sort());
    assert.equal(n.length, 40 + WEBHOOK_TOOLS.length);
  });

  test("the monitors scope adds exactly the monitor tools", async () => {
    const n = await names(clients.monitors);
    assert.deepEqual(n.filter((t) => /webhook|monitor/.test(t)), [...MONITOR_TOOLS].sort());
    assert.equal(n.length, 40 + MONITOR_TOOLS.length);
  });

  test("both scopes add both groups", async () => {
    assert.equal((await names(clients.both)).length, 40 + 18);
  });

  test("a scope-gated tool is refused on a key without the scope, without reaching the API", async () => {
    const before = api.requests.length;
    const res = await clients.plain.callTool({ name: "spicrawl_webhooks_list", arguments: {} }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.equal(api.requests.slice(before).filter((r) => r.path.startsWith("/v1/webhooks")).length, 0);
  });

  test("keyless discovery and the server card list neither group, and agree", async () => {
    const card = await (await fetch(`${mcp.base}/.well-known/mcp/server-card.json`)).json();
    const keyless = JSON.parse((await rawPost(mcp.mcpURL, { body: TOOLS_LIST_BODY })).text).result.tools;
    assert.deepEqual(keyless, card.tools);
    assert.equal(card.tools.length, 40);
    assert.ok(card.tools.some((t) => t.name === "spicrawl_brand"));
    assert.deepEqual(card.tools.filter((t) => /webhook|monitor/.test(t.name)), []);
  });

  test("the ChatGPT surface has the ten monitor tools and only the webhook reads", async () => {
    const tok = oat("scoped");
    intro.tokens.set(tok, claims({ api_key: SCOPED_KEY }));
    const { json } = await chatgptPost(mcp.chatgptURL, { token: tok, body: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} } });
    const listed = json.result.tools.map((t) => t.name);
    assert.ok(listed.length > 0);
    assert.deepEqual(listed.filter((n) => /webhook/.test(n)).sort(), ["spicrawl_webhook_deliveries", "spicrawl_webhook_get", "spicrawl_webhooks_list"]);
    assert.equal(listed.filter((n) => /monitor/.test(n)).length, 10);
  });
});

describe("spicrawl_brand", () => {
  test("posts the url and include, and returns the sections", async () => {
    const { res, reqs } = await call("spicrawl_brand", { url: "https://example.com", include: ["logos", "colors"] }, clients.plain);
    assert.deepEqual(reqs.map((r) => [r.method, r.path, r.body]), [["POST", "/v1/brand", { url: "https://example.com", include: ["logos", "colors"] }]]);
    assert.equal(res.structuredContent.identity.name, "Example");
  });

  test("an omitted include is not sent", async () => {
    const { reqs } = await call("spicrawl_brand", { url: "https://example.com" }, clients.plain);
    assert.deepEqual(reqs[0].body, { url: "https://example.com" });
  });

  test("an unknown section is refused before the API is called", async () => {
    const before = api.requests.length;
    const res = await clients.plain.callTool({ name: "spicrawl_brand", arguments: { url: "https://example.com", include: ["nope"] } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.equal(api.requests.slice(before).filter((r) => r.path === "/v1/brand").length, 0);
  });
});

describe("webhook tools: request shape", () => {
  const cases = [
    ["spicrawl_webhooks_list", {}, "GET", "/v1/webhooks", undefined],
    ["spicrawl_webhook_get", { webhook_id: "wh_1" }, "GET", "/v1/webhooks/wh_1", undefined],
    ["spicrawl_webhook_create", { url: "https://example.com/hook", name: "ops", events: ["monitor.changed"], format: "slack" }, "POST", "/v1/webhooks", { url: "https://example.com/hook", name: "ops", events: ["monitor.changed"], format: "slack" }],
    ["spicrawl_webhook_create", { url: "https://example.com/hook", name: "audits", events: ["audit.completed", "audit.failed"] }, "POST", "/v1/webhooks", { url: "https://example.com/hook", name: "audits", events: ["audit.completed", "audit.failed"] }],
    ["spicrawl_webhook_update", { webhook_id: "wh_1", enabled: false, name: "z" }, "PATCH", "/v1/webhooks/wh_1", { enabled: false, name: "z" }],
    ["spicrawl_webhook_delete", { webhook_id: "wh_1" }, "DELETE", "/v1/webhooks/wh_1", undefined],
    ["spicrawl_webhook_test", { webhook_id: "wh_1" }, "POST", "/v1/webhooks/wh_1/test", undefined],
    ["spicrawl_webhook_rotate_secret", { webhook_id: "wh_1" }, "POST", "/v1/webhooks/wh_1/rotate-secret", undefined],
    ["spicrawl_webhook_deliveries", { webhook_id: "wh_1", limit: 5 }, "GET", "/v1/webhooks/wh_1/deliveries", undefined],
  ];
  for (const [tool, args, method, path, body] of cases) {
    test(`${tool} -> ${method} ${path}`, async () => {
      const { res, reqs } = await call(tool, args);
      assert.ok(!res.isError, JSON.stringify(res.content));
      assert.equal(reqs.length, 1);
      assert.equal(reqs[0].method, method);
      assert.equal(reqs[0].path, path);
      assert.deepEqual(reqs[0].body, body);
    });
  }

  test("deliveries sends limit as a query string", async () => {
    await call("spicrawl_webhook_deliveries", { webhook_id: "wh_1", limit: 5 });
    assert.equal(last("GET", "/v1/webhooks/wh_1/deliveries").query, "?limit=5");
  });

  test("an id with a slash is percent-encoded", async () => {
    await call("spicrawl_webhook_get", { webhook_id: "a/b" });
    assert.ok(api.requests.some((r) => r.path === "/v1/webhooks/a%2Fb"));
  });

  test("update with no field is refused without a request", async () => {
    const { res, reqs } = await call("spicrawl_webhook_update", { webhook_id: "wh_1" });
    assert.equal(res.isError, true);
    assert.equal(reqs.length, 0);
  });

  test("a non-https url is refused", async () => {
    const res = await clients.both.callTool({ name: "spicrawl_webhook_create", arguments: { url: "http://example.com/h" } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
  });

  test("delete reports deleted", async () => {
    const { res } = await call("spicrawl_webhook_delete", { webhook_id: "wh_1" });
    assert.deepEqual(res.structuredContent, { deleted: true, webhook_id: "wh_1" });
  });

  test("create and rotate return the secret, and say it is shown once", async () => {
    const tools = (await clients.both.listTools()).tools;
    for (const [tool, args] of [
      ["spicrawl_webhook_create", { url: "https://example.com/hook" }],
      ["spicrawl_webhook_rotate_secret", { webhook_id: "wh_1" }],
    ]) {
      const { res } = await call(tool, args);
      assert.equal(res.structuredContent.secret, WEBHOOK_SECRET, tool);
      assert.ok(res.content[0].text.includes(WEBHOOK_SECRET), tool);
      const def = tools.find((t) => t.name === tool);
      assert.match(def.description, /shown only in this result/i, tool);
      assert.match(JSON.stringify(def.outputSchema), /Shown only in this result/, tool);
    }
    assert.match(tools.find((t) => t.name === "spicrawl_webhook_create").description, /never again/);
  });

  test("get and list never carry a secret", async () => {
    const { res } = await call("spicrawl_webhook_get", { webhook_id: "wh_1" });
    assert.equal(res.structuredContent.secret, undefined);
  });
});

describe("monitor tools: request shape", () => {
  const create = { url: "https://example.com/", webhook_endpoint_id: "wh_1", interval_seconds: 3600, scope: "site", max_pages: 50, js_render: true };
  const cases = [
    ["spicrawl_monitors_list", {}, "GET", "/v1/monitors", undefined],
    ["spicrawl_monitor_get", { monitor_id: "mon_1" }, "GET", "/v1/monitors/mon_1", undefined],
    ["spicrawl_monitor_create", create, "POST", "/v1/monitors", create],
    ["spicrawl_monitor_update", { monitor_id: "mon_1", interval_seconds: 600, selector: null }, "PATCH", "/v1/monitors/mon_1", { interval_seconds: 600, selector: null }],
    ["spicrawl_monitor_delete", { monitor_id: "mon_1" }, "DELETE", "/v1/monitors/mon_1", undefined],
    ["spicrawl_monitor_check", { monitor_id: "mon_1" }, "POST", "/v1/monitors/mon_1/check", undefined],
    ["spicrawl_monitor_changes", { monitor_id: "mon_1", limit: 10 }, "GET", "/v1/monitors/mon_1/changes", undefined],
    ["spicrawl_monitor_pages", { monitor_id: "mon_1", limit: 100, cursor: "cur 1" }, "GET", "/v1/monitors/mon_1/pages", undefined],
  ];
  for (const [tool, args, method, path, body] of cases) {
    test(`${tool} -> ${method} ${path}`, async () => {
      const { res, reqs } = await call(tool, args);
      assert.ok(!res.isError, JSON.stringify(res.content));
      assert.equal(reqs.length, 1);
      assert.equal(reqs[0].method, method);
      assert.equal(reqs[0].path, path);
      assert.deepEqual(reqs[0].body, body);
    });
  }

  test("changes and pages send limit and cursor as a query string", async () => {
    await call("spicrawl_monitor_changes", { monitor_id: "mon_1", limit: 10 });
    assert.equal(last("GET", "/v1/monitors/mon_1/changes").query, "?limit=10");
    await call("spicrawl_monitor_pages", { monitor_id: "mon_1", limit: 100, cursor: "cur 1" });
    assert.equal(last("GET", "/v1/monitors/mon_1/pages").query, "?limit=100&cursor=cur+1");
  });

  test("pages returns next_cursor for the next call", async () => {
    const { res } = await call("spicrawl_monitor_pages", { monitor_id: "mon_1" });
    assert.equal(res.structuredContent.next_cursor, "cur2");
  });

  test("update with no field is refused without a request", async () => {
    const { res, reqs } = await call("spicrawl_monitor_update", { monitor_id: "mon_1" });
    assert.equal(res.isError, true);
    assert.equal(reqs.length, 0);
  });

  test("delete reports deleted", async () => {
    const { res } = await call("spicrawl_monitor_delete", { monitor_id: "mon_1" });
    assert.deepEqual(res.structuredContent, { deleted: true, monitor_id: "mon_1" });
  });

  test("check returns the outcome", async () => {
    const { res } = await call("spicrawl_monitor_check", { monitor_id: "mon_1" });
    assert.equal(res.structuredContent.outcome, "unchanged");
  });
});

describe("monitor review tools", () => {
  const LATEST = [
    { monitor_id: "mon_a", event_id: "ev_a", detected_at: "2026-12-06T08:00:00Z", reviewed_at: null },
    { monitor_id: "mon_1", event_id: "ev_1", detected_at: "2026-12-06T09:00:00Z", reviewed_at: "2026-12-06T10:00:00Z" },
    { monitor_id: "mon_z", event_id: "ev_z", detected_at: "2026-12-06T07:00:00Z", reviewed_at: null },
  ];
  const ajv = new Ajv({ strict: false, allErrors: true });
  const schemaOf = async (name) => (await clients.both.listTools()).tools.find((t) => t.name === name).outputSchema;
  const assertValid = async (name, value) => {
    const validate = ajv.compile(await schemaOf(name));
    assert.ok(validate(value), `${name}: ${ajv.errorsText(validate.errors)}`);
  };
  const failing = (args, client = clients.both) =>
    client.callTool({ name: "spicrawl_monitor_review", arguments: args }).catch((e) => ({ isError: true, e }));
  const reviewReqs = (reqs) => reqs.filter((r) => r.path.endsWith("/review"));

  before(() => {
    api.monitorReview.latest = LATEST;
    api.monitorReview.changes = {
      mon_1: [{ id: "ev_1", detected_at: "2026-12-06T09:00:00Z" }, { id: "ev_0", detected_at: "2026-12-05T09:00:00Z" }],
      mon_z: [{ id: "ev_z", detected_at: "2026-12-06T07:00:00Z" }],
      mon_none: [],
      "a/b": [{ id: "ev_ab" }],
    };
  });
  after(() => {
    api.monitorReview = { latest: [], changes: { mon_1: [] }, latestProblem: null, reviewProblem: null };
  });

  test("both tools are offered to a monitors key with their titles and hints", async () => {
    const tools = (await clients.monitors.listTools()).tools;
    const latest = tools.find((t) => t.name === "spicrawl_monitors_latest_changes");
    const review = tools.find((t) => t.name === "spicrawl_monitor_review");
    assert.equal(latest.title, "Latest change of every monitor");
    assert.equal(review.title, "Mark a monitor change reviewed");
    assert.deepEqual(latest.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    assert.deepEqual(review.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    assert.deepEqual(review.inputSchema.required, ["monitor_id"]);
  });

  test("latest changes without unreviewed_only asks for every row", async () => {
    const { res, reqs } = await call("spicrawl_monitors_latest_changes", {});
    assert.ok(!res.isError, JSON.stringify(res.content));
    assert.deepEqual(reqs.map((r) => [r.method, r.path, r.query]), [["GET", "/v1/monitors/latest-changes", ""]]);
    assert.deepEqual(res.structuredContent.data, LATEST);
  });

  test("unreviewed_only: false is the same as omitting it", async () => {
    const { reqs } = await call("spicrawl_monitors_latest_changes", { unreviewed_only: false });
    assert.deepEqual(reqs.map((r) => [r.path, r.query]), [["/v1/monitors/latest-changes", ""]]);
  });

  test("unreviewed_only: true sends reviewed=false and returns only unreviewed rows", async () => {
    const { res, reqs } = await call("spicrawl_monitors_latest_changes", { unreviewed_only: true });
    assert.deepEqual(reqs.map((r) => [r.method, r.path, r.query]), [["GET", "/v1/monitors/latest-changes", "?reviewed=false"]]);
    assert.deepEqual(res.structuredContent.data.map((r) => r.event_id), ["ev_a", "ev_z"]);
  });

  test("latest changes: a non-boolean unreviewed_only is refused without a request", async () => {
    const before = api.requests.length;
    const res = await clients.both.callTool({ name: "spicrawl_monitors_latest_changes", arguments: { unreviewed_only: "yes" } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.equal(api.requests.slice(before).filter((r) => r.path.startsWith("/v1/monitors")).length, 0);
  });

  test("an explicit event is POSTed without a latest-changes lookup", async () => {
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_9" });
    assert.ok(!res.isError, JSON.stringify(res.content));
    assert.deepEqual(reqs.map((r) => [r.method, r.path, r.body]), [["POST", "/v1/monitors/mon_1/changes/ev_9/review", undefined]]);
    assert.deepEqual(res.structuredContent, { monitor_id: "mon_1", event_id: "ev_9", reviewed_at: "2026-12-07T10:00:00Z" });
  });

  test("reviewed: true is a POST too", async () => {
    const { reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_9", reviewed: true });
    assert.deepEqual(reqs.map((r) => r.method), ["POST"]);
  });

  test("reviewed: false sends DELETE and returns reviewed_at null", async () => {
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_9", reviewed: false });
    assert.deepEqual(reqs.map((r) => [r.method, r.path]), [["DELETE", "/v1/monitors/mon_1/changes/ev_9/review"]]);
    assert.equal(res.structuredContent.reviewed_at, null);
  });

  test("ids with a slash are percent-encoded in the review path", async () => {
    const { reqs } = await call("spicrawl_monitor_review", { monitor_id: "a/b", event_id: "c/d" });
    assert.deepEqual(reqs.map((r) => r.path), ["/v1/monitors/a%2Fb/changes/c%2Fd/review"]);
  });

  test("without event_id it reads the newest change with one GET limit=1 and POSTs data[0].id", async () => {
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_1" });
    assert.ok(!res.isError, JSON.stringify(res.content));
    assert.deepEqual(reqs.map((r) => [r.method, r.path, r.query]), [
      ["GET", "/v1/monitors/mon_1/changes", "?limit=1"],
      ["POST", "/v1/monitors/mon_1/changes/ev_1/review", ""],
    ]);
    assert.equal(res.structuredContent.event_id, "ev_1");
  });

  test("without event_id and reviewed: false, the newest change is DELETEd", async () => {
    const { reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_z", reviewed: false });
    assert.deepEqual(reqs.map((r) => [r.method, r.path]), [
      ["GET", "/v1/monitors/mon_z/changes"],
      ["DELETE", "/v1/monitors/mon_z/changes/ev_z/review"],
    ]);
  });

  test("the monitor id is percent-encoded in the lookup path too", async () => {
    const { reqs } = await call("spicrawl_monitor_review", { monitor_id: "a/b" });
    assert.deepEqual(reqs.map((r) => r.path), ["/v1/monitors/a%2Fb/changes", "/v1/monitors/a%2Fb/changes/ev_ab/review"]);
  });

  test("a monitor with no change yet is a tool error and nothing is POSTed", async () => {
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_none" });
    assert.equal(res.isError, true);
    assert.equal(res.content[0].text, "This monitor has no change yet, so there is nothing to review.");
    assert.deepEqual(reqs.map((r) => r.method), ["GET"]);
  });

  test("an unknown monitor surfaces the API's 404 and nothing is POSTed", async () => {
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_missing" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /ERR::REQUEST::NOT_FOUND: No such monitor\./);
    assert.deepEqual(reqs.map((r) => r.method), ["GET"]);
  });

  test("a first row without an id counts as no change", async () => {
    api.monitorReview.changes.mon_bad = [{ id: null }];
    const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_bad" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /no change yet/);
    assert.deepEqual(reviewReqs(reqs), []);
  });

  test("a failing latest-changes is surfaced by the list tool too", async () => {
    api.monitorReview.latestProblem = { status: 400, title: "Invalid parameter", code: "ERR::REQUEST::INVALID_PARAMETER", detail: "`reviewed` must be true or false.", retryable: false };
    try {
      const { res } = await call("spicrawl_monitors_latest_changes", { unreviewed_only: true });
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /`reviewed` must be true or false\./);
    } finally {
      api.monitorReview.latestProblem = null;
    }
  });

  for (const [status, code, detail] of [
    [404, "ERR::REQUEST::NOT_FOUND", "No monitor with that id, or the change is not one of its events."],
    [400, "ERR::REQUEST::INVALID_PARAMETER", "event_id must be a ULID or UUID."],
    [401, "ERR::AUTH::INVALID_KEY", "That API key is not recognised."],
  ]) {
    test(`a ${status} problem from the review route is a tool error with its detail`, async () => {
      api.monitorReview.reviewProblem = { status, title: "x", code, detail, retryable: false };
      try {
        for (const reviewed of [true, false]) {
          const { res, reqs } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_1", reviewed });
          assert.equal(res.isError, true);
          assert.ok(res.content[0].text.includes(`${code}: ${detail}`), res.content[0].text);
          assert.equal(res.structuredContent, undefined);
          assert.equal(reviewReqs(reqs).length, 1);
        }
      } finally {
        api.monitorReview.reviewProblem = null;
      }
    });
  }

  for (const [why, args] of [
    ["missing monitor_id", { event_id: "ev_1" }],
    ["empty monitor_id", { monitor_id: "" }],
    ["numeric monitor_id", { monitor_id: 7 }],
    ["monitor_id over 64 characters", { monitor_id: "m".repeat(65) }],
    ["empty event_id", { monitor_id: "mon_1", event_id: "" }],
    ["numeric event_id", { monitor_id: "mon_1", event_id: 1 }],
    ["string reviewed", { monitor_id: "mon_1", event_id: "ev_1", reviewed: "false" }],
  ]) {
    test(`review refuses ${why} without a request`, async () => {
      const before = api.requests.length;
      const res = await failing(args);
      assert.equal(res.isError, true);
      assert.equal(api.requests.slice(before).filter((r) => r.path.startsWith("/v1/monitors")).length, 0);
    });
  }

  test("the review tools are not offered to a key without the monitors scope", async () => {
    const n = await names(clients.webhooks);
    assert.ok(!n.includes("spicrawl_monitor_review"));
    assert.ok(!n.includes("spicrawl_monitors_latest_changes"));
    const before = api.requests.length;
    const res = await failing({ monitor_id: "mon_1", event_id: "ev_1" }, clients.webhooks);
    assert.equal(res.isError, true);
    assert.equal(reviewReqs(api.requests.slice(before)).length, 0);
  });

  test("structured output validates against both output schemas, reviewed_at null included", async () => {
    const { res: latest } = await call("spicrawl_monitors_latest_changes", {});
    await assertValid("spicrawl_monitors_latest_changes", latest.structuredContent);
    assert.ok(latest.structuredContent.data.some((r) => r.reviewed_at === null));
    const { res: undo } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_1", reviewed: false });
    await assertValid("spicrawl_monitor_review", undo.structuredContent);
    const { res: done } = await call("spicrawl_monitor_review", { monitor_id: "mon_1", event_id: "ev_1" });
    await assertValid("spicrawl_monitor_review", done.structuredContent);
  });

  test("the output schemas reject a wrong type and accept unknown fields", async () => {
    const latest = await schemaOf("spicrawl_monitors_latest_changes");
    const review = await schemaOf("spicrawl_monitor_review");
    assert.equal(ajv.validate(latest, { data: [{ monitor_id: "m", reviewed_at: 5 }] }), false);
    assert.equal(ajv.validate(review, { monitor_id: "m", event_id: "e", reviewed_at: false }), false);
    assert.equal(ajv.validate(review, { monitor_id: "m", event_id: "e", reviewed_at: null, future: 1 }), true);
  });

  test("the change history schema carries reviewed_at, string or null", async () => {
    const changes = await schemaOf("spicrawl_monitor_changes");
    assert.ok(JSON.stringify(changes).includes("reviewed_at"));
    assert.equal(ajv.validate(changes, { data: [{ id: "e1", reviewed_at: null }, { id: "e2", reviewed_at: "2026-12-07T10:00:00Z" }] }), true);
    assert.equal(ajv.validate(changes, { data: [{ id: "e1", reviewed_at: 1 }] }), false);
  });
});

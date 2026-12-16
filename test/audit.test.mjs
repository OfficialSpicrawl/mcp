// The audit tools: each tool's request against a fake API, API errors (400, 404, 409),
// pagination, the cut of long page text, and screenshots as images (never base64 in the text).

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { PNG_1X1, connectClient, startFakeApi, startMcp } from "./helpers/harness.mjs";

let api;
let mcp;
let client;

before(async () => {
  api = await startFakeApi();
  mcp = await startMcp(api.url);
  ({ client } = await connectClient(mcp.mcpURL));
});

after(async () => {
  await client?.close().catch(() => {});
  await mcp?.stop();
  await api?.close();
});

/** Calls a tool and returns { res, req } where req is the one API call it made (GET /v1/key excluded). */
async function call(name, args) {
  const before = api.requests.length;
  const res = await client.callTool({ name, arguments: args });
  const reqs = api.requests.slice(before).filter((r) => r.path !== "/v1/key");
  return { res, req: reqs[0], reqs };
}

const text = (res) => res.content[0].text;

/** A call the server must refuse before it reaches the API. */
async function refused(name, args) {
  const before = api.requests.length;
  const res = await client.callTool({ name, arguments: args }).catch((e) => ({ isError: true, e }));
  assert.equal(res.isError, true, JSON.stringify(args));
  assert.equal(api.requests.slice(before).filter((r) => r.path.startsWith("/v1/audit")).length, 0);
}

describe("spicrawl_audit_start", () => {
  test("posts every parameter with the API's names and returns the id", async () => {
    const args = {
      url: "https://shop.test/", preset: "compliance", region: "IN",
      declared: { legal_name: "Shop Pvt Ltd", category: "apparel", country: "IN", products: ["shirts"] },
      socials: ["https://social.test/shop"], max_pages: 8, screenshots: true, posts_limit: 3, include_content: true,
    };
    const { res, req } = await call("spicrawl_audit_start", args);
    assert.deepEqual([req.method, req.path], ["POST", "/v1/audit"]);
    assert.deepEqual(req.body, args);
    assert.equal(res.structuredContent.id, "audit_run");
    assert.equal(res.structuredContent.estimate_credits, 24);
  });

  test("only the url is sent when nothing else is set", async () => {
    const { req } = await call("spicrawl_audit_start", { url: "https://shop.test/" });
    assert.deepEqual(req.body, { url: "https://shop.test/" });
  });

  test("arguments outside the API's limits or names are refused before the API is called", async () => {
    for (const extra of [
      { max_pages: 31 }, { max_pages: 0 }, { posts_limit: 26 }, { preset: "quick" }, { region: "EU" },
      { socials: Array.from({ length: 6 }, (_, i) => `https://social.test/${i}`) },
      { declared: { legal_name: "x", owner: "y" } }, { js_render: true },
    ]) await refused("spicrawl_audit_start", { url: "https://shop.test/", ...extra });
    await refused("spicrawl_audit_start", {});
  });

  test("400 and 409 come back as error results with the API's message", async () => {
    for (const [url, msg] of [["https://bad.test/", "private address"], ["https://busy.test/", "2 audits are already running"]]) {
      const { res } = await call("spicrawl_audit_start", { url });
      assert.equal(res.isError, true);
      assert.match(text(res), new RegExp(msg));
    }
  });
});

describe("spicrawl_audit_get", () => {
  test("reads GET /v1/audit/{id}, encoding the id; a running audit has no report", async () => {
    const { res, req } = await call("spicrawl_audit_get", { audit_id: "audit_run" });
    assert.deepEqual([req.method, req.path], ["GET", "/v1/audit/audit_run"]);
    assert.equal(res.structuredContent.status, "running");
    assert.equal(res.structuredContent.report, null);
    assert.equal((await call("spicrawl_audit_get", { audit_id: "a/b" })).req.path, "/v1/audit/a%2Fb");
  });

  test("a completed audit returns its report with findings, evidence and coverage", async () => {
    const { res } = await call("spicrawl_audit_get", { audit_id: "audit_done" });
    const r = res.structuredContent.report;
    assert.equal(r.findings[0].code, "POLICY_REFUND_MISSING");
    assert.equal(r.findings[0].evidence[0].quote, "Shop");
    assert.equal(r.coverage[0].source, "robots");
    assert.deepEqual(r.summary, { high: 1, medium: 0, low: 0, info: 1 });
  });

  test("an unknown audit is a 404 error result", async () => {
    const { res } = await call("spicrawl_audit_get", { audit_id: "audit_none" });
    assert.equal(res.isError, true);
    assert.match(text(res), /NOT_FOUND/);
  });

  test("a page's text of 100,000 characters is cut with a marker and its full length", async () => {
    const { res } = await call("spicrawl_audit_get", { audit_id: "audit_big" });
    const p = res.structuredContent.report.pages[0];
    assert.equal(p.content.length, 20000);
    assert.equal(p.content_truncated, true);
    assert.equal(p.content_chars, 100000);
    assert.ok(text(res).length < 40000);
  });

  test("short page text is returned whole and unmarked", async () => {
    const { res } = await call("spicrawl_audit_get", { audit_id: "audit_done" });
    const p = res.structuredContent.report.pages[0];
    assert.equal(p.content, "refund text");
    assert.equal(p.content_chars, undefined);
  });

  test("screenshots are image blocks, the first 5 only, and no base64 is in the JSON text", async () => {
    const { res } = await call("spicrawl_audit_get", { audit_id: "audit_shots" });
    const images = res.content.filter((c) => c.type === "image");
    assert.equal(images.length, 5);
    assert.equal(images[0].mimeType, "image/png");
    assert.equal(images[0].data, PNG_1X1);
    assert.ok(!text(res).includes(PNG_1X1));
    const shots = res.structuredContent.report.screenshots;
    assert.equal(shots.length, 7);
    assert.match(shots[0].attached_as, /image content block 1/);
    assert.match(shots[6].not_attached, /first 5/);
    assert.equal(shots[6].data, undefined);
    assert.ok(!JSON.stringify(res.structuredContent).includes(PNG_1X1));
  });
});

describe("spicrawl_audit_cancel and spicrawl_audits_list", () => {
  test("cancel posts to /cancel with no body and returns the cancelled audit", async () => {
    const { res, req } = await call("spicrawl_audit_cancel", { audit_id: "audit_run" });
    assert.deepEqual([req.method, req.path, req.body], ["POST", "/v1/audit/audit_run/cancel", undefined]);
    assert.equal(res.structuredContent.status, "cancelled");
  });

  test("cancel of a finished audit is a 409 error result, and of an unknown one a 404", async () => {
    const ended = await call("spicrawl_audit_cancel", { audit_id: "audit_ended" });
    assert.equal(ended.res.isError, true);
    assert.match(text(ended.res), /already finished/);
    const none = await call("spicrawl_audit_cancel", { audit_id: "audit_none" });
    assert.equal(none.res.isError, true);
    assert.match(text(none.res), /NOT_FOUND/);
  });

  test("list sends limit and cursor and follows next_cursor to the last page", async () => {
    const first = await call("spicrawl_audits_list", { limit: 5 });
    assert.deepEqual([first.req.method, first.req.path, first.req.query], ["GET", "/v1/audit", "?limit=5"]);
    assert.equal(first.res.structuredContent.data[0].id, "audit_done");
    assert.equal(first.res.structuredContent.next_cursor, "acur2");
    const second = await call("spicrawl_audits_list", { limit: 5, cursor: "acur2" });
    assert.equal(second.req.query, "?limit=5&cursor=acur2");
    assert.equal(second.res.structuredContent.next_cursor, null);
    assert.equal((await call("spicrawl_audits_list", {})).req.query, "");
  });

  test("a limit above 100 is refused before the API is called", async () => {
    await refused("spicrawl_audits_list", { limit: 101 });
  });
});

describe("audit tool descriptions", () => {
  test("say it runs in the background, is billed per page, has no verdict, and that coverage is not clean", async () => {
    const { tools } = await client.listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    const start = by.spicrawl_audit_start.description;
    assert.match(start, /5 minutes/);
    assert.match(start, /billed as the scrape it is/);
    assert.match(start, /no verdict and no score/);
    assert.match(start, /not the same as clean/);
    assert.match(by.spicrawl_audit_get.description, /untrusted third-party data/);
  });
});

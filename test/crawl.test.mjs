// The map and crawl tools: each tool's request against a fake API, API errors
// (400, 402, 404, 409), pagination, and the cut of long page content.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { connectClient, startFakeApi, startMcp } from "./helpers/harness.mjs";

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

describe("spicrawl_map", () => {
  test("posts every parameter with the API's names and returns the links", async () => {
    const { res, req } = await call("spicrawl_map", {
      url: "https://docs.test/", limit: 50, include_paths: ["/docs/*"], exclude_paths: ["/docs/old/*"],
      sitemap: "only", allow_subdomains: true, render: true,
    });
    assert.deepEqual([req.method, req.path], ["POST", "/v1/map"]);
    assert.deepEqual(req.body, {
      url: "https://docs.test/", limit: 50, include_paths: ["/docs/*"], exclude_paths: ["/docs/old/*"],
      sitemap: "only", allow_subdomains: true, js_render: true,
    });
    assert.equal(res.structuredContent.total, 2);
    assert.equal(res.structuredContent.links[1].source, "sitemap");
  });

  test("only the url is sent when nothing else is set", async () => {
    const { req } = await call("spicrawl_map", { url: "https://docs.test/" });
    assert.deepEqual(req.body, { url: "https://docs.test/" });
  });

  test("a limit above 10000 is refused before the API is called", async () => {
    const before = api.requests.length;
    const res = await client.callTool({ name: "spicrawl_map", arguments: { url: "https://docs.test/", limit: 10001 } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.equal(api.requests.slice(before).filter((r) => r.path === "/v1/map").length, 0);
  });

  test("400 and 402 come back as error results with the API's code", async () => {
    for (const [url, code] of [["https://bad.test/", "ERR::SECURITY::INVALID_URL"], ["https://broke.test/", "ERR::BILLING::INSUFFICIENT_CREDITS"]]) {
      const { res } = await call("spicrawl_map", { url });
      assert.equal(res.isError, true);
      assert.match(text(res), new RegExp(code));
    }
  });
});

describe("spicrawl_crawl_start", () => {
  test("posts every parameter, nesting the scrape options under their API names", async () => {
    const { res, req } = await call("spicrawl_crawl_start", {
      url: "https://docs.test/", limit: 20, max_depth: 2, include_paths: ["/docs/*"], exclude_paths: ["/docs/old/*"],
      allow_subdomains: true, sitemap: "skip", ignore_query_params: true, max_credits: 40,
      format: "text", main_content_only: true, render: true, mode: "auto", wait_for: "#app", timeout: 3000,
    });
    assert.deepEqual([req.method, req.path], ["POST", "/v1/crawl"]);
    assert.deepEqual(req.body, {
      url: "https://docs.test/", limit: 20, max_depth: 2, include_paths: ["/docs/*"], exclude_paths: ["/docs/old/*"],
      allow_subdomains: true, sitemap: "skip", ignore_query_params: true, max_credits: 40,
      scrape_options: { response_format: "text", main_content_only: true, js_render: true, mode: "auto", wait_for: "#app", timeout: 3000 },
    });
    assert.equal(res.structuredContent.id, "crawl_run");
    assert.equal(res.structuredContent.estimate_credits, 20);
  });

  test("links, ai_extract and format json go under scrape_options", async () => {
    for (const ai of [{ prompt: "the title" }, { schema: { type: "object" } }]) {
      const { req } = await call("spicrawl_crawl_start", { url: "https://docs.test/", limit: 5, format: "json", links: true, ai_extract: ai });
      assert.deepEqual(req.body.scrape_options, { response_format: "json", links: true, ai_extract: ai });
    }
  });

  test("ai_extract needs exactly one of prompt and schema, and refuses other keys", async () => {
    for (const ai of [{}, { prompt: "x", schema: {} }, { query: "x" }]) {
      const before = api.requests.length;
      const res = await client.callTool({ name: "spicrawl_crawl_start", arguments: { url: "https://docs.test/", limit: 5, ai_extract: ai } }).catch((e) => ({ isError: true, e }));
      assert.equal(res.isError, true);
      assert.equal(api.requests.slice(before).filter((r) => r.path === "/v1/crawl").length, 0);
    }
  });

  test("no scrape_options is sent when none are set", async () => {
    const { req } = await call("spicrawl_crawl_start", { url: "https://docs.test/", limit: 5 });
    assert.deepEqual(req.body, { url: "https://docs.test/", limit: 5 });
  });

  test("limit is required", async () => {
    const before = api.requests.length;
    const res = await client.callTool({ name: "spicrawl_crawl_start", arguments: { url: "https://docs.test/" } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.equal(api.requests.slice(before).filter((r) => r.path === "/v1/crawl").length, 0);
  });

  test("the API's REST names for the scrape options are refused with a hint", async () => {
    const res = await client.callTool({ name: "spicrawl_crawl_start", arguments: { url: "https://docs.test/", limit: 5, js_render: true } }).catch((e) => ({ isError: true, e }));
    assert.equal(res.isError, true);
    assert.match(JSON.stringify(res), /render/);
  });

  test("400, 402 and 409 come back as error results with the API's message", async () => {
    for (const [url, code] of [
      ["https://bad.test/", "ERR::REQUEST::INVALID_PARAMETER"],
      ["https://broke.test/", "ERR::BILLING::INSUFFICIENT_CREDITS"],
      ["https://busy.test/", "2 crawls are already running"],
    ]) {
      const { res } = await call("spicrawl_crawl_start", { url, limit: 5 });
      assert.equal(res.isError, true);
      assert.match(text(res), new RegExp(code));
    }
  });
});

describe("spicrawl_crawl_status, spicrawl_crawl_cancel, spicrawl_crawls_list", () => {
  test("status reads GET /v1/crawl/{id}, encoding the id", async () => {
    const { res, req } = await call("spicrawl_crawl_status", { crawl_id: "crawl_run" });
    assert.deepEqual([req.method, req.path], ["GET", "/v1/crawl/crawl_run"]);
    assert.equal(res.structuredContent.status, "running");
    assert.equal(res.structuredContent.counts.done, 1);
    const enc = await call("spicrawl_crawl_status", { crawl_id: "a/b" });
    assert.equal(enc.req.path, "/v1/crawl/a%2Fb");
  });

  test("status of an unknown crawl is a 404 error result", async () => {
    const { res } = await call("spicrawl_crawl_status", { crawl_id: "crawl_none" });
    assert.equal(res.isError, true);
    assert.match(text(res), /NOT_FOUND/);
  });

  test("cancel posts to /cancel with no body and returns the cancelled crawl", async () => {
    const { res, req } = await call("spicrawl_crawl_cancel", { crawl_id: "crawl_run" });
    assert.deepEqual([req.method, req.path, req.body], ["POST", "/v1/crawl/crawl_run/cancel", undefined]);
    assert.equal(res.structuredContent.status, "cancelled");
  });

  test("cancel of an ended crawl is a 409 error result, and of an unknown one a 404", async () => {
    const ended = await call("spicrawl_crawl_cancel", { crawl_id: "crawl_ended" });
    assert.equal(ended.res.isError, true);
    assert.match(text(ended.res), /already ended/);
    const none = await call("spicrawl_crawl_cancel", { crawl_id: "crawl_none" });
    assert.equal(none.res.isError, true);
    assert.match(text(none.res), /NOT_FOUND/);
  });

  test("list reads GET /v1/crawl and returns { data }", async () => {
    const { res, req } = await call("spicrawl_crawls_list", {});
    assert.deepEqual([req.method, req.path], ["GET", "/v1/crawl"]);
    assert.equal(res.structuredContent.data[0].id, "crawl_run");
  });
});

describe("spicrawl_crawl_pages", () => {
  test("sends status and limit, and follows next_cursor to the last page", async () => {
    const first = await call("spicrawl_crawl_pages", { crawl_id: "crawl_run", limit: 1 });
    assert.deepEqual([first.req.method, first.req.path, first.req.query], ["GET", "/v1/crawl/crawl_run/pages", "?limit=1"]);
    assert.equal(first.res.structuredContent.data[0].content, "# Home");
    assert.equal(first.res.structuredContent.next_cursor, "cur2");

    const second = await call("spicrawl_crawl_pages", { crawl_id: "crawl_run", limit: 1, cursor: "cur2" });
    assert.equal(second.req.query, "?limit=1&cursor=cur2");
    assert.equal(second.res.structuredContent.data[0].status, "failed");
    assert.equal(second.res.structuredContent.next_cursor, null);
  });

  test("the status filter is passed through", async () => {
    const { req, res } = await call("spicrawl_crawl_pages", { crawl_id: "crawl_run", status: "failed" });
    assert.equal(req.query, "?status=failed");
    assert.deepEqual(res.structuredContent.data.map((p) => p.status), ["failed"]);
  });

  test("a limit above 200 or an unknown status is refused before the API is called", async () => {
    const before = api.requests.length;
    for (const args of [{ crawl_id: "crawl_run", limit: 201 }, { crawl_id: "crawl_run", status: "nope" }]) {
      const res = await client.callTool({ name: "spicrawl_crawl_pages", arguments: args }).catch((e) => ({ isError: true, e }));
      assert.equal(res.isError, true);
    }
    assert.equal(api.requests.slice(before).filter((r) => r.path.endsWith("/pages")).length, 0);
  });

  test("an unknown crawl is a 404 error result", async () => {
    const { res } = await call("spicrawl_crawl_pages", { crawl_id: "crawl_none" });
    assert.equal(res.isError, true);
    assert.match(text(res), /NOT_FOUND/);
  });

  test("long content is cut, and content past the result page's budget is left out", async () => {
    const { res } = await call("spicrawl_crawl_pages", { crawl_id: "crawl_big" });
    const [a, b, c] = res.structuredContent.data;
    assert.equal(a.content.length, 20000);
    assert.equal(a.content_truncated, true);
    assert.equal(a.content_chars, 50000);
    assert.equal(b.content.length, 20000);
    assert.equal(c.content.length, 20000);
    // 3 pages x 20000 is under the 400000 budget: nothing is omitted here.
    assert.equal(c.content_omitted, undefined);
  });

  test("links and data pass through", async () => {
    const { res } = await call("spicrawl_crawl_pages", { crawl_id: "crawl_rich" });
    const p = res.structuredContent.data[0];
    assert.deepEqual(p.links, ["https://docs.test/a"]);
    assert.deepEqual(p.data, { title: "Home" });
    assert.equal(p.metadata.content_truncated, true);
  });

  test("short content is returned whole and unmarked", async () => {
    const { res } = await call("spicrawl_crawl_pages", { crawl_id: "crawl_run", limit: 1 });
    const p = res.structuredContent.data[0];
    assert.equal(p.content, "# Home");
    assert.equal(p.content_truncated, undefined);
  });
});

describe("shapePages budget", async () => {
  const { shapePages } = await import("../dist/tools/crawl.js");
  test("omits content once the result page's budget is spent, and passes other shapes through", () => {
    const pages = Array.from({ length: 25 }, (_, i) => ({ url: `u${i}`, status: "done", content: "y".repeat(20000) }));
    const out = shapePages({ data: pages });
    assert.equal(out.data[19].content.length, 20000);
    assert.equal(out.data[20].content, undefined);
    assert.equal(out.data[20].content_omitted, true);
    assert.equal(out.data[20].content_chars, 20000);
    assert.equal(shapePages("x"), "x");
    assert.deepEqual(shapePages({ data: [{ url: "u", status: "failed" }] }), { data: [{ url: "u", status: "failed" }] });
  });
});

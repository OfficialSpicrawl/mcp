// spicrawl_scrape defaults to mode=auto unless the caller made an engine choice
// the API would refuse to combine with it. Fetch is stubbed.

import assert from "node:assert/strict";
import { afterEach, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ILayerClient } from "../dist/client.js";
import { buildServer } from "../dist/server.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

let sent;
let client;
before(async () => {
  const c = new ILayerClient({ apiKey: "spicrawl_live_test", baseURL: "http://api.invalid" });
  const server = buildServer(c, { hideUnavailable: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

const modeSent = async (args) => {
  sent = [];
  globalThis.fetch = async (_u, init) => {
    sent.push(JSON.parse(init.body));
    return new Response("# hi", { headers: { "Content-Type": "text/markdown" } });
  };
  await client.callTool({ name: "spicrawl_scrape", arguments: { url: "https://x.test/", ...args } });
  return sent[0];
};

describe("default mode=auto", () => {
  test("no engine choice: mode=auto, no js_render", async () => {
    const b = await modeSent({});
    assert.equal(b.mode, "auto");
    assert.equal("js_render" in b, false);
  });
  for (const [name, args] of [
    ["render: true", { render: true }],
    ["render: false", { render: false }],
    ["stealth", { stealth: true }],
    ["screenshot", { screenshot: true }],
    ["body", { method: "POST", body: { a: 1 } }],
    ["POST method", { method: "POST" }],
    ["session_id", { session_id: "s1" }],
  ]) {
    test(`${name}: no mode is added`, async () => {
      assert.equal("mode" in (await modeSent(args)), false);
    });
  }
  test("GET method and render-only options (wait_for) still get auto", async () => {
    assert.equal((await modeSent({ method: "get" })).mode, "auto");
    assert.equal((await modeSent({ wait_for: "#x" })).mode, "auto");
  });
  test("explicit mode is kept", async () => {
    assert.equal((await modeSent({ mode: "auto", render: true })).mode, "auto");
  });
  test("description tells the agent about auto", async () => {
    const t = (await client.listTools()).tools.find((x) => x.name === "spicrawl_scrape");
    assert.match(t.description, /mode=auto/);
    assert.match(t.description, /jobs\/search/);
  });
});

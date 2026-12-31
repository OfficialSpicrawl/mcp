// A self-hosted server's key (spicrawl_self_): accepted over HTTP, offered only the tools
// that server can run, and told so when it calls another one. A live key is unchanged.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { ILayerClient } from "../dist/client.js";
import { buildServer } from "../dist/server.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SELF_KEY, VALID_KEY, connectClient, rawPost, startFakeApi, startMcp } from "./helpers/harness.mjs";

const SELF_HOSTED = [
  "spicrawl_crawl_cancel",
  "spicrawl_crawl_pages",
  "spicrawl_crawl_start",
  "spicrawl_crawl_status",
  "spicrawl_crawls_list",
  "spicrawl_map",
  "spicrawl_requests_list",
  "spicrawl_scrape",
];

let api;
let mcp;

before(async () => {
  api = await startFakeApi();
  mcp = await startMcp(api.url);
});

after(async () => {
  await mcp?.stop();
  await api?.close();
});

const names = async (client) => (await client.listTools()).tools.map((t) => t.name).sort();

async function inMemory(apiKey, options) {
  const server = buildServer(new ILayerClient({ apiKey, baseURL: api.url }), options);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}

describe("a self-hosted key", () => {
  test("opens an HTTP session and is listed only the tools the server can run", async () => {
    const { client } = await connectClient(mcp.mcpURL, SELF_KEY);
    try {
      assert.deepEqual(await names(client), SELF_HOSTED);
      assert.equal(client.getInstructions(), undefined);
      const res = await client.callTool({ name: "spicrawl_map", arguments: { url: "https://docs.test/" } });
      assert.ok(!res.isError, res.content[0].text);
    } finally {
      await client.close();
    }
  });

  test("a hidden tool called by name says why and calls nothing", async () => {
    const { client } = await connectClient(mcp.mcpURL, SELF_KEY);
    try {
      const from = api.requests.length;
      for (const name of ["spicrawl_feedback", "spicrawl_batch_list", "spicrawl_docs_index", "spicrawl_monitors_list", "spicrawl_partner_summary"]) {
        const res = await client.callTool({ name, arguments: {} });
        assert.equal(res.isError, true);
        assert.equal(res.content[0].text, `${name} is not available on a self-hosted Spicrawl server.`);
      }
      assert.equal(api.requests.length, from);
    } finally {
      await client.close();
    }
  });

  test("the list is the same whatever profile or scopes the key info says", async () => {
    for (const options of [{}, { profile: "partner" }, { scopes: ["webhooks", "monitors"] }]) {
      const client = await inMemory(SELF_KEY, options);
      assert.deepEqual(await names(client), SELF_HOSTED);
      await client.close();
    }
  });
});

test("a live key's tool list is unchanged", async () => {
  const { client } = await connectClient(mcp.mcpURL, VALID_KEY);
  try {
    const tools = await names(client);
    assert.equal(tools.length, 40);
    for (const name of [...SELF_HOSTED, "spicrawl_batch_submit", "spicrawl_feedback", "spicrawl_docs_search"]) assert.ok(tools.includes(name), name);
    assert.ok(!tools.some((n) => /^spicrawl_(partner|webhook|monitor)/.test(n)));
  } finally {
    await client.close();
  }
});

describe("a self-hosted key pointed at the hosted API", () => {
  const MESSAGE = "This is a self-hosted key. Set SPICRAWL_BASE_URL to your server's address, for example http://localhost:8080.";
  // Replaces fetch in the server process: nothing can leave, and any attempt shows.
  const NO_NETWORK = `--import=data:text/javascript,globalThis.fetch=async()=>{process.stderr.write("FETCHED");throw(0)}`;

  test("stdio fails at start-up without a network call", () => {
    for (const base of ["", "https://api.spicrawl.com", "https://API.spicrawl.com./"]) {
      const run = spawnSync(process.execPath, ["dist/index.js"], {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: { PATH: process.env.PATH, NODE_OPTIONS: NO_NETWORK, SPICRAWL_API_KEY: SELF_KEY, SPICRAWL_BASE_URL: base },
        input: "",
        encoding: "utf8",
        timeout: 10_000,
      });
      assert.equal(run.status, 1, run.stderr);
      assert.ok(run.stderr.includes(`Error: ${MESSAGE}`), run.stderr);
      assert.ok(!run.stderr.includes("key info unavailable"), run.stderr);
    }
  });

  test("HTTP refuses the session without a network call", async () => {
    // With fetch blocked, a key check would answer 503 "could not reach", not this refusal.
    const hosted = await startMcp("https://api.spicrawl.com", { NODE_OPTIONS: NO_NETWORK });
    try {
      const { res, text } = await rawPost(hosted.mcpURL, { key: SELF_KEY });
      assert.equal(res.status, 401, text);
      assert.equal(res.headers.get("mcp-session-id"), null);
      assert.equal(JSON.parse(text).error.message, `Unauthorized: ${MESSAGE}`);
    } finally {
      await hosted.stop();
    }
  });
});

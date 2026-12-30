// The X-Spicrawl-Notice header: its own block after a tool result, once, and never anyone else's.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { cleanNotice } from "../dist/client.js";
import {
  INTROSPECT_SECRET,
  OTHER_VALID_KEY,
  chatgptPost,
  claims,
  connectClient,
  oat,
  startFakeApi,
  startFakeIntrospection,
  startMcp,
} from "./helpers/harness.mjs";

const NOTICE = "Trial: 90 of 100 credits used. Add a plan: https://example.com/billing";
const BLOCK = { type: "text", text: `Spicrawl account notice: ${NOTICE}` };
const SCRAPE = { name: "spicrawl_scrape", arguments: { url: "https://example.com/" } };

describe("cleanNotice", () => {
  test("drops terminal escapes, control and non-ASCII characters, and caps at 300", () => {
    assert.equal(cleanNotice("\x1b[31mred\x1b[0m\r\n\x07 ok\u00e9\u009b"), "red ok");
    assert.equal(cleanNotice("a".repeat(400)), "a".repeat(300));
    assert.equal(cleanNotice(null), "");
    assert.equal(cleanNotice("\x1b[2J\t"), "");
  });
});

describe("account notice", () => {
  let api, idp, mcp;
  const clients = [];
  const open = async (key) => {
    const { client } = await connectClient(mcp.mcpURL, key);
    await client.listTools(); // the SDK client then checks structuredContent against outputSchema
    clients.push(client);
    return client;
  };

  before(async () => {
    api = await startFakeApi();
    idp = await startFakeIntrospection();
    mcp = await startMcp(api.url, {
      SPICRAWL_CHATGPT_ENABLED: "1",
      SPICRAWL_OAUTH_ISSUER: idp.url,
      SPICRAWL_OAUTH_INTROSPECT_SECRET: INTROSPECT_SECRET,
    });
  });
  after(async () => {
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    await mcp?.stop();
    await api?.close();
    await idp?.close();
  });

  test("absent header changes nothing; present, it is a separate block shown once per session", async () => {
    api.notice = "";
    const client = await open();
    const plain = await client.callTool(SCRAPE);

    api.notice = NOTICE;
    const first = await client.callTool(SCRAPE);
    assert.deepEqual(first.content, [...plain.content, BLOCK]);
    assert.deepEqual(first.structuredContent, plain.structuredContent);
    assert.deepEqual((await client.callTool(SCRAPE)).content, plain.content);

    // Another customer's session has its own memory, and gets it too.
    const other = await open(OTHER_VALID_KEY);
    assert.deepEqual((await other.callTool(SCRAPE)).content.at(-1), BLOCK);
  });

  test("a changed count does not show it again; another kind of notice does", async () => {
    api.notice = "";
    const client = await open();
    const shown = async (notice) => {
      api.notice = notice;
      return (await client.callTool(SCRAPE)).content.filter((c) => c.text.startsWith("Spicrawl account notice:")).map((c) => c.text);
    };
    const used = (n) => `Trial: used ${n} of 1,000 credits. https://example.com/billing`;
    assert.deepEqual(await shown(used("851")), [`Spicrawl account notice: ${used("851")}`]);
    assert.deepEqual(await shown(used("852")), []);
    assert.deepEqual(await shown(used("1,000")), []);
    const reached = "Trial: daily limit of 10 reached. https://example.com/billing";
    assert.deepEqual(await shown(reached), [`Spicrawl account notice: ${reached}`]);
  });

  test("a customer without a notice never gets another's", async () => {
    api.notice = NOTICE;
    await open(); // this session's key lookup carried it, and it has not been shown yet
    api.notice = "";
    const other = await open(OTHER_VALID_KEY);
    assert.ok(!JSON.stringify(await other.callTool(SCRAPE)).includes("account notice"));
  });

  test("an error response carries it too", async () => {
    api.notice = "";
    const client = await open();
    api.notice = NOTICE;
    api.mode = "503";
    try {
      const res = await client.callTool(SCRAPE);
      assert.equal(res.isError, true);
      assert.deepEqual(res.content.at(-1), BLOCK);
      assert.ok(!res.content[0].text.includes(NOTICE));
    } finally {
      api.mode = "up";
    }
  });

  test("/chatgpt/mcp adds nothing to a tool result", async () => {
    const token = oat("a");
    idp.tokens.set(token, () => claims());
    const call = async () => {
      const body = { jsonrpc: "2.0", id: 3, method: "tools/call", params: SCRAPE };
      const { json } = await chatgptPost(mcp.chatgptURL, { token, body });
      return json.result;
    };
    api.notice = "";
    const plain = await call();
    api.notice = NOTICE;
    assert.deepEqual(await call(), plain);
  });
});

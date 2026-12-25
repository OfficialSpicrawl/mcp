// The ChatGPT allow-lists for request history and webhooks keep secrets and internal ids out.

import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeDeliveries, sanitizeRequest, sanitizeWebhook } from "../dist/chatgpt/tools.js";

test("a webhook keeps only the receiver's origin and never its secret", () => {
  assert.deepEqual(
    sanitizeWebhook({ id: "w", url: "https://hooks.slack.com/services/T0/B0/token", secret: "whsec_x", secret_version: 2 }),
    { id: "w", url: "https://hooks.slack.com" },
  );
  assert.equal(sanitizeWebhook({ url: "not a url" }).url, "(hidden)");
  assert.equal(sanitizeWebhook({ url: "https://h.com/a b/SECRET" }).url, "https://h.com");
});

test("a request record drops project, proxy and timing fields", () => {
  assert.deepEqual(
    sanitizeRequest({ id: "r", status: "success", project_id: "p", proxy: { provider: "x" }, spans: { total_ms: 1 } }),
    { id: "r", status: "success" },
  );
});

test("URLs inside webhook free text are cut to scheme and host; other text is untouched", () => {
  const url = "https://user:pass@hooks.example.com:8443/services/T0/B0/to'ken?key=s#f";
  const error = `Post "${url}": context deadline exceeded; see http://other.example.org/a?b=1`;
  const clean = `Post "https://hooks.example.com:8443": context deadline exceeded; see http://other.example.org`;
  assert.deepEqual(sanitizeDeliveries({ data: [{ status: "dead", last_error: error }] }), { data: [{ status: "dead", last_error: clean }] });
  assert.deepEqual(sanitizeWebhook({ disabled_reason: error, name: "orders" }), { disabled_reason: clean, name: "orders" });
});

test("escaped slashes and quotes inside a URL do not leak; long text is cut and handled quickly", () => {
  const redact = (last_error) => sanitizeDeliveries({ data: [{ last_error }] }).data[0].last_error;
  assert.equal(redact('{"url":"https:\\/\\/h.com\\/SECRET"}'), '{"url":"https://h.com"}');
  assert.equal(redact('https://h.com/a"SECRET timed out'), "https://h.com timed out");
  const start = Date.now();
  assert.equal(redact("a".repeat(200_000)).length, 4_000);
  redact("https://".repeat(50_000));
  assert.ok(Date.now() - start < 500);
});

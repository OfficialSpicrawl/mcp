# Changelog

All notable changes to `@spicrawl/mcp` are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## 0.11.0 — Self-hosted servers — 2026-12-31

- **Added:** the server works against a self-hosted Spicrawl server. Set `SPICRAWL_BASE_URL` to your server's address and `SPICRAWL_API_KEY` to its `spicrawl_self_` key.
- **Added:** with a `spicrawl_self_` key, only the tools a self-hosted server can run are listed: scrape, map, crawl and the request list. Calling another tool says it needs the hosted service.
- **Security:** a `spicrawl_self_` key is never sent to the hosted API. Without your server's address the key is refused before any network call.

## 0.10.0 — Current API, and more ChatGPT tools — 2026-12-25

- **Added:** `exclude_hidden` on `spicrawl_scrape`, batch and crawl: drops text a visitor cannot see.
- **Added:** `solve_captcha` on `spicrawl_scrape`, and `pages` and `screenshot` on `spicrawl_brand`.
- **Added:** `ignore_patterns` on monitors. A failed `spicrawl_monitor_check` says why.
- **Changed:** the descriptions explain the `PAGE_INCOMPLETE`, `PAGE_FALLBACK` and `PAGE_MOSTLY_HIDDEN` warnings, the default rendering of crawl and map, and the `PAGE_ERROR` and `POLICY_REFUND_IN_TERMS` audit findings.
- **Fixed:** `spicrawl_scrape` with `format: "json"` now returns the `sections` its description promises.
- **Added:** the ChatGPT endpoint offers `spicrawl_batch_retry`, `spicrawl_batch_add_items`, `spicrawl_batch_close`, `spicrawl_batch_task_content` (and `open` on `spicrawl_batch_submit`), `spicrawl_requests_list`, `spicrawl_request_get`, `spicrawl_usage_reconciliation`, `spicrawl_webhooks_list`, `spicrawl_webhook_get`, `spicrawl_webhook_deliveries`, `spicrawl_feedback` and `spicrawl_docs_index`. No new permission is needed beyond the four you already know; request history and webhooks come under `read`.
- Creating or changing webhooks, sessions and the remote browser are not on the ChatGPT endpoint yet.

## 0.9.2 — Caller address on the hosted server — 2026-12-16

- **Fixed:** the hosted server (`/mcp` and `/chatgpt/mcp`) now passes its caller's address to the API in `X-Forwarded-For`. Before, every hosted call was recorded as coming from the server itself. It is sent only when `SPICRAWL_BASE_URL` is a loopback address, never to a remote API. The stdio server is unchanged.

## 0.9.1 — Cloud browser links — 2026-12-16

- **Fixed:** on the hosted server, `spicrawl_browser_connect_url` and `spicrawl_browser_live_view` returned links on `docs.spicrawl.com`, which answer 404. They now use `api.spicrawl.com`.

## 0.9.0 — Monitors and usage on the ChatGPT endpoint — 2026-12-15

- **Added:** the ChatGPT endpoint offers the monitor tools (`spicrawl_monitors_list`, `spicrawl_monitor_get`, `spicrawl_monitor_create`, `spicrawl_monitor_update`, `spicrawl_monitor_delete`, `spicrawl_monitor_check`, `spicrawl_monitor_changes`, `spicrawl_monitor_pages`, `spicrawl_monitors_latest_changes`, `spicrawl_monitor_review`) under a new `monitors` permission, and `spicrawl_usage` and `spicrawl_usage_summary` under a new `read` permission. That is 32 tools in all.
- **Needs approval:** people who connected before need to approve the new permissions the first time they use one of these tools. Tools they already used keep working without it.
- A monitor keeps checking, and spending credits, until it is paused (`enabled: false`) or deleted. Each check costs what the scrape that fetched it costs. The tool descriptions tell ChatGPT to create a monitor or run a check only when you ask.
- A monitor created from ChatGPT runs on that connection. If you disconnect Spicrawl from ChatGPT, it stops, and you need to create it again.
- Monitors on this endpoint take no webhook. Read changes with `spicrawl_monitor_changes` or `spicrawl_monitors_latest_changes`. `max_pages` is at most 100. `spicrawl_usage` groups by day, engine or feature, not by API key or project.
- Page text and diffs in monitor results are marked as untrusted third-party data.
- **Fixed:** the audit tools said `estimate_credits` is `max_pages` x 3. It also counts 2 fetches for each social profile (5 profiles unless you pass `socials`), so a default audit is estimated at 75 credits. The estimate itself was always right, and the charge is still only what was fetched.
- `/mcp` has no other changes.

## 0.8.0 — Website audits — 2026-12-15

- **Added:** `spicrawl_audit_start` audits a website and its social profiles in the background. It takes a few minutes and stops after 5 minutes. `spicrawl_audit_get` polls it and returns the report once it is `completed`, `spicrawl_audits_list` lists your audits and `spicrawl_audit_cancel` stops one.
- Each page an audit fetches is billed as the scrape it is; there is no audit fee, and `estimate_credits` is an upper bound (`max_pages` x 3, or x 8 with `screenshots`). The report has findings with evidence and a count per severity, with no verdict and no score. `coverage` lists what could not be checked, which is not the same as clean.
- Long page text in a report is cut to 20,000 characters (`content_truncated`, with the full `content_chars`). Screenshots come back as images (the first 5), never as base64 text.
- **Added:** the webhook tools accept the events `audit.completed` and `audit.failed`.
- **Added:** the ChatGPT endpoint offers `spicrawl_map`, the audit tools and `spicrawl_audit_cancel` under the `scrape` scope, and the crawl tools, `spicrawl_batch_list` and `spicrawl_batch_cancel` under the `batch` scope. No new consent is needed. There, `spicrawl_crawl_start` takes a `limit` of at most 100 (default 10) and a `max_credits` that defaults to 50, and audits take no screenshots.
- **Changed:** on the ChatGPT endpoint, `spicrawl_scrape` and `spicrawl_batch_submit` no longer default `render` to `false`. Left unset, Spicrawl picks the rendering itself (a plain fetch, then JavaScript, then a full browser, billing only the step that returned the page); `render: true` forces JavaScript rendering and `render: false` forces a plain fetch.

## 0.7.0 — Map and crawl — 2026-12-07

- **Added:** `spicrawl_map` lists a site's URLs from its sitemaps and start page, without fetching content, and answers at once. Filter with `include_paths` and `exclude_paths`.
- **Added:** `spicrawl_crawl_start` crawls a site in the background and keeps each page's content for 72 hours. `limit` is required; set `max_credits` as a hard cap. `spicrawl_crawl_status` polls it, `spicrawl_crawl_pages` reads its pages (with `status`, `limit` and `cursor`), `spicrawl_crawl_cancel` stops it and `spicrawl_crawls_list` shows your 20 most recent crawls.
- **Added:** long page content from `spicrawl_crawl_pages` is cut to 20,000 characters (`content_truncated`, with the full `content_chars`), and content past a 400,000 character budget per call is left out (`content_omitted`), so a call stays readable.
- **Added:** `spicrawl_crawl_start` takes `links: true` (each done page carries its absolute `links`) and `format: "json"`. `spicrawl_crawl_pages` returns `links`, and each page's `metadata` carries its `title`, `description`, `lang` and `canonical`.
- **Added:** the webhook tools accept the events `crawl.started`, `crawl.page`, `crawl.completed` and `crawl.failed`.
- Crawl tools need a key with the `batch` scope; `spicrawl_map` needs `scrape`. They are not offered on the ChatGPT endpoint (0.8.0 adds them there).

## 0.6.0 — Monitor review — 2026-12-07

- **Added:** `spicrawl_monitors_latest_changes` lists each monitor's latest change with `reviewed_at`; `unreviewed_only` returns only changes nobody has reviewed.
- **Added:** `spicrawl_monitor_review` marks a monitor change reviewed, or not reviewed with `reviewed: false`. It acts on the monitor's latest change when you give no `event_id`. The state is shared by the whole organization.
- **Added:** change rows from `spicrawl_monitor_changes` include `reviewed_at`.

## 0.5.1 — Job search — 2026-12-03

- **Added:** `spicrawl_jobs_search` searches Spicrawl's index of open job postings (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, Breezy, Pinpoint, Personio, Workday, Y Combinator, Wellfound, TechTree and Reddit hiring posts) by title, location, remote, visa sponsorship, skills, seniority and salary. Up to 50 postings per call, with a cursor for more. 2 credits per call. It is offered to every standard key.
- **Added:** the ChatGPT endpoint offers `spicrawl_jobs_search` (without contact lookup) and `spicrawl_brand`, both under the `scrape` scope, so an existing connection needs no new consent.

## 0.5.0 — Scrape escalates by default — 2026-12-03

- **Changed:** `spicrawl_scrape` sends `mode=auto` when you set no `mode`, `render`, `stealth`, `body`, `session_id` or POST/PUT/PATCH/DELETE `method` (and no `screenshot`). It tries a plain fetch, then JavaScript rendering, then a full browser, and bills only the step that returned the page, so a bot check that stops a plain fetch no longer fails the call. Your own choices are sent exactly as given; `render: false` forces a plain fetch.
- **Changed:** `render` no longer defaults to `false` in the input schema, so an explicit `false` can be told apart from an unset one.
- **Changed:** the tool description says why `render` should be left unset, and not to scrape Spicrawl's own API URLs.

## 0.4.3 — Raw JSON page — 2026-11-28

- **Fixed:** a raw scrape reply that is JSON (a request body to a JSON API) is returned as the page content instead of being read as the API envelope, which failed output validation.

## 0.4.2 — Raw body response — 2026-11-28

- **Fixed:** `spicrawl_scrape` with a `body` and no `format` returns the raw response instead of failing with `ERR::EXTRACT::FAILED` on JSON APIs. `format` defaults to `html` when a `body` is sent, and to `markdown` otherwise.

## 0.4.1 — Origin check and security headers — 2026-11-28

- **Fixed:** the hosted MCP endpoint validates the `Origin` header, as the MCP transport spec requires against DNS rebinding. A request with no `Origin` (a server-to-server client) is served as before. A browser request is served only from an allowed origin: `http://localhost`, `http://127.0.0.1` and `http://[::1]` on any port, `https://claude.ai`, `https://chatgpt.com`, `https://chat.openai.com`, and `https://spicrawl.com` or any `https` subdomain of it. Any other origin gets `403` with a JSON-RPC error. Add origins with `SPICRAWL_MCP_ALLOWED_ORIGINS`; `*` turns the check off.
- **Fixed:** every response carries `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.

## 0.4.0 — Feedback — 2026-11-28

- **Added:** `spicrawl_feedback` reports a request that failed in a way the agent could not fix, or returned wrong or missing content. Free. A thumbs-down on a charged request refunds its credits, up to a daily cap per account. Offered to every standard key, not to a partner key or the ChatGPT endpoint.
- **Added:** a failed call that Spicrawl can fix carries its request id in the error text, with the call to make to report it. Every failed call's error text names its request id.
- **Added:** the server tells the client at initialize when to report a failed call.
- **Added:** `spicrawl_scrape` sends a request body with `body` (an object or array as JSON, or a string as-is) for `method` POST, PUT, PATCH or DELETE, over a plain fetch. The workspace must have it enabled (ask Support). Not on batch items, and not on the ChatGPT endpoint.
- **Added:** an error the API can correct says so in its text: a `Corrected request:` line with the request as compact JSON, ready to resend.

## 0.3.1 — Brand, webhooks and monitors — 2026-11-25

- **Added:** `spicrawl_brand` returns a site's identity, logo links, icons, colours, fonts, images, video links and socials from one rendered page. Links only, nothing downloaded. Billed like a JavaScript-rendered scrape (3 credits typically); a failed call costs 0. It is offered to every standard key.
- **Added:** eight webhook tools (list, get, create, update, delete, test, rotate the secret, recent deliveries) for a key with the `webhooks` scope. `spicrawl_webhook_create` and `spicrawl_webhook_rotate_secret` return the signing secret once.
- **Added:** eight monitor tools (list, get, create, update, delete, check now, change history, site pages) for a key with the `monitors` scope. A monitor watches a page or a whole site and reports confirmed changes to a webhook endpoint. `spicrawl_monitor_check` spends credits.
- **Changed:** a session's tools follow its key's scopes as well as its partner status. The webhook and monitor tools are not in the keyless tool list or the server card.

## 0.3.0 — 2026-11-23

- **Added:** partner tools for a platform that resells Spicrawl to its own users: account summary and balance; users (list, read, rename, move tier, suspend, reactivate); usage per day and per user; tiers (list, create, update, delete); giving credits to a user. A partner key is offered these and the docs tools; any other key gets the same 27 tools as before. Creating a user is not offered, because its response carries that user's API key.
- **Changed:** a session checks its key once with `GET /v1/key` when it opens. If the answer is missing or late, the session gets the standard tools.

## 0.2.5 — 2026-11-23

- **Changed:** `spicrawl_scrape` with `screenshot: true` turns on `render` itself, instead of failing with ERR::REQUEST::INCOMPATIBLE_FLAGS.

## 0.2.4 — 2026-11-19

- **Changed:** `spicrawl_batch_submit` (and the ChatGPT endpoint's batch tool) take `format` `markdown`, `text` or `html` only, and an item's `response_format` takes the same three. Batch no longer returns the JSON envelope; `spicrawl_scrape` still does.

## 0.2.3 — 2026-11-18

- **Fixed:** per-item errors, warnings and notes in batch results, and a batch job's `error_message` (in status, submit, cancel and list), name tool arguments (`render`, `format`), not REST names such as `js_render`, the same as the top-level ones.

## 0.2.2 — 2026-11-18

- **Fixed:** the batch tools' notes, warnings and errors name their arguments (`render`, `format`), not REST names such as `js_render`, the same as `spicrawl_scrape` already did.
- **Added:** `scroll_pages` on `spicrawl_scrape` (0 to 20, default 0 = off). Before capture the browser scrolls to the bottom up to that many times, stopping once the page stops growing, for infinite-scroll feeds, search results and timelines. It needs full-browser rendering and is priced as full-browser rendering, like `actions`. The ChatGPT endpoint's `spicrawl_scrape` accepts it too.

## 0.2.1 — 2026-11-16

Advice from the API now reaches the agent: `spicrawl_scrape` returns the `X-Note` header and the body's `notes`, including on failed calls.

- **Added:** a scrape's notes come back as `notes` in the JSON, or as `Note:` lines in a text block after a markdown, text or HTML page, so an empty refusal says why. Failed calls add a `Hint:` line to the error text.
- **Changed:** notes name tool arguments (`render`, `format`), not REST names such as `js_render`, like warnings and errors already do.

## 0.2.0 — 2026-11-10

Remote browsers are available: the agent drives a hosted browser, and hands it to a person when a page needs one.

- **Changed:** `spicrawl_browser_connect_url` is no longer "Coming soon" and is always listed, `SPICRAWL_MCP_HIDE_UNAVAILABLE` and the server card included. Its result adds `session_id`.
- **Added:** `spicrawl_browser_live_view` returns a single-use link (`live_view_url`) a person opens to watch the agent's browser and take control of it, for logins, one-time codes and captchas. Links are rebuilt on `SPICRAWL_PUBLIC_BASE_URL`, like the connect URL.
- **Added:** `spicrawl_browser_control` reads who drives the browser (`agent` or `human`), and can hand control over (`takeover`) or take it back (`release`). While a person drives, the agent's input and navigation fail with CDP error `-32001`; reads keep working.

## 0.1.9 — 2026-11-10

Tool descriptions follow three API changes; no argument names or types changed.

- **Changed:** `spicrawl_scrape` with `format: "json"` returns the page's main content as Markdown in `content` (it was raw HTML), plus a new `sections` array of `{level, heading, text}` split on headings. `main_content_only` now defaults on for json as well as markdown. Raw HTML is still `format: "html"`. `spicrawl_batch_submit` `json` is unchanged and still returns the raw HTML document.
- **Added:** `extract` takes a trailing `[]` on a selector to return every match as an array, e.g. `{"titles": ".titleline > a[]"}` or `{"links": "a[]@href"}`. The full form `{"selector": "...", "kind": "list"}` also works. Without `[]` only the first match is returned.
- **Changed:** a plain fetch that gets a near-empty, script-driven page (a bot challenge stub) fails with `ERR::UPSTREAM::CHALLENGE` at 0 credits instead of billing the stub. The `render` description and the README troubleshooting table say how to get past it.

## 0.1.8 — 2026-10-15

Listing copy and keywords; no code changes.

- `package.json`, `server.json` and the Cursor plugin manifest: a search-led description and keywords, so npm search, the MCP Registry and cursor.directory match what people look for.
- README: a first paragraph that answers how to let Claude or Cursor scrape websites, a use cases list, an FAQ and install links for each directory.

## 0.1.7 — 2026-10-13

- Every tool now declares an MCP `outputSchema` and returns matching `structuredContent` next to the same text it always returned, so a client can read fields such as `credits`, `status` and `next_cursor` without parsing text. The schemas follow the API's OpenAPI and are deliberately open: every field but an id is optional, fields the API adds later pass through (`additionalProperties` is true), and values such as a job or session `status` and an `engine` are plain strings with the known values in the description, because a client rejects a result that fails its schema. A test fails if a schema ever uses an enum, a format or a closed object. An error is still a tool error with no `structuredContent`.
- **Changed:** a tool whose payload is not a JSON object now also returns `structuredContent`, as `{ "content": <payload> }` (the shape a non-JSON body already had), because MCP requires an object there and a client enforcing an `outputSchema` refuses a result without one. This covers `spicrawl_docs_read`, `spicrawl_docs_index` and `spicrawl_batch_task_content` when an item's stored payload is a bare string or a JSON array. The text content is unchanged: still the document itself, or the array as JSON.
- `spicrawl_docs_read` and `spicrawl_docs_index` also report `url`, `truncated` and (for a page) `title`, `md_url` and `section` in `structuredContent`.
- `/mcp` answers discovery without an API key, so a directory such as Smithery can list the tools while the key is an optional connection parameter: `initialize`, `ping`, the `initialized` notification and `tools/list` (the same list as the server card). No session is opened and nothing is sent to the API. Every other request, a `tools/call` included, is still `401` and names `x-api-key`; so is a request that sends a malformed key (only a blank key header counts as no key) or names a session id. A session-less `GET` is `405`. Keyed requests, the key check at `initialize` and session pinning are unchanged.
- Tool names are unchanged. Smithery's naming check prefers dot notation, but Claude's API and OpenAI's function calling accept only letters, digits, `_` and `-` in a tool name, so renaming would make the tools unusable in those clients.

## 0.1.6 — 2026-10-13

- `/mcp` now accepts the API key in the forms a gateway such as Smithery can send, because Smithery maps a connection parameter to a header but sends the raw value with no `Bearer ` prefix, and clients often cannot name the source `authorization`. In order: `Authorization: Bearer <key>` (unchanged), a raw `Authorization: <key>` when the whole value is a Spicrawl key, `x-api-key: <key>`, then `api-key: <key>`. The first form that holds a well-formed key wins.
- A key is read from headers only, never from a query parameter, because URLs end up in access logs. A malformed value in any form is still `401`.
- The `401` message mentions `x-api-key` as an alternative; its `WWW-Authenticate` challenge is unchanged. The session pinning, the key check at `initialize` and the server card are unchanged.
- `/chatgpt/mcp` is unchanged: it takes OAuth access tokens only and ignores these headers.
- README: Smithery configuration guidance (header `x-api-key`, or `Authorization` with the raw key).

## 0.1.5 — 2026-10-12

- A static MCP server card at `GET /.well-known/mcp/server-card.json` on the HTTP server, so directories such as Smithery can list the server without a key (`/mcp` answers 401). It carries `serverInfo`, the streamable-http transport, bearer auth and the tool list, generated from the real tool definitions. The tool definitions name no execution engine, so the card is not filtered: it is the `tools/list` of `/mcp` with `SPICRAWL_MCP_HIDE_UNAVAILABLE` on, including the session `engine` tiers (`fetch`, `js`, `browser`). A test fails if the card or any published file ever names one. Public and cacheable for an hour. `/mcp` is unchanged.

Internal engine names no longer appear in the tool definitions, the README or the npm package. Customers see the public rendering tiers (`fetch`, `js`, `browser`) and nothing else.

- **Breaking:** `engine` and its display-mode flag are no longer arguments of `spicrawl_scrape`, and `engine` is no longer an argument of `spicrawl_batch_submit` and `spicrawl_batch_add_items`. The API ignored them (it answers with an `ENGINE_IGNORED` warning), because it chooses the rendering itself. A call that still sends one is refused with an "unknown argument" error; drop it.
- **Breaking:** `engine` on `spicrawl_session_create` and `spicrawl_session_list` now takes the public tiers `fetch`, `js` or `browser`. On create it is optional and fixed for the session's life; leave it out and one is chosen for you.
- **Breaking:** `spicrawl_browser_connect_url` takes `engine` of `browser` (default) or `js`, and no longer takes the display-mode flag: the API chooses it. Its result no longer carries ready-made connect snippets for particular client libraries; use the returned `url` as the browser WebSocket endpoint of any CDP client. The tool is still coming soon.
- Descriptions no longer name an internal engine or a browser library. `format: "pdf"` is described as printed in a full browser, routed there for you (it needs no `render` or `engine`).
- README, the `package.json` keywords and the examples follow.
- A new test fails if the whole `tools/list` output (names, titles, descriptions, schemas) of `/mcp`, with and without `SPICRAWL_MCP_HIDE_UNAVAILABLE`, or of `/chatgpt/mcp`, names an internal engine or browser tooling.

## 0.1.4 — 2026-10-05

The repository moved to https://github.com/OfficialSpicrawl/mcp, and `mcpName` is now `io.github.OfficialSpicrawl/mcp`. No code or tool changes.

## 0.1.3 — 2026-10-01

- `spicrawl_scrape` on the ChatGPT endpoint (`/chatgpt/mcp`) is now annotated `readOnlyHint: true`. That surface only ever sends an HTTP GET with no method, body, headers or actions, so it cannot change anything on a site. On `/mcp` it stays not read-only, because `method` and `actions` can submit forms.
- `spicrawl_batch_results` on the ChatGPT endpoint now returns page content even when it is called before the job is `completed`. The API inlines `result.content` only once the whole job is terminal, while each item reports `succeeded` as soon as it finishes, so a model that read results early got metadata only. A succeeded item without content is now filled from `GET /v1/batch/{id}/tasks/{seq}/content` (at most 25 items and 2 MiB per page). An item that can't be read yet is marked `unavailable`, and one past the size cap is marked `omitted`.

## 0.1.2 — 2026-10-01

- Every tool's MCP annotations are now accurate, and a tool without a `title` and explicit `readOnlyHint`, `destructiveHint` and `openWorldHint` no longer compiles. `spicrawl_scrape` is no longer read-only, because `method` and `actions` can submit forms. `spicrawl_session_release` is destructive, because it purges cookies. Tools confined to your own account are no longer open-world. `test/annotations.test.mjs` pins each value.
- `SPICRAWL_MCP_HIDE_UNAVAILABLE` (off by default) leaves out what is announced but not available yet: `spicrawl_browser_connect_url` is not registered and every "Coming soon" argument is dropped from the schemas.
- Tool descriptions no longer name another product. The scrape description states billing and side effects. A printed PDF's JSON no longer carries the request id.
- A ChatGPT endpoint on the HTTP server, off unless `SPICRAWL_CHATGPT_ENABLED` is on: stateless `POST /chatgpt/mcp` that takes OAuth access tokens only (introspected at `<SPICRAWL_OAUTH_ISSUER>/api/oauth/introspect`, positive answers cached at most 30 s), protected-resource metadata at `/.well-known/oauth-protected-resource/chatgpt/mcp` (and at the root with `SPICRAWL_CHATGPT_ROOT_PRM`), the OpenAI domain challenge at `/.well-known/openai-apps-challenge`, and a restricted six-tool profile with OAuth `securitySchemes` and sanitized results. `/mcp` is unchanged.

## 0.1.1 — 2026-10-01

Documentation and package metadata only; the server and its 25 tools are unchanged.

- README rewritten for npmjs.com: hosted endpoint first, one-click install links for Cursor and VS Code, per-client setup for Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI and Codex, tool tables by group, a "which tool to use" guide, environment variables, self-hosting, FAQ and troubleshooting. Every link is absolute so it works on npm.
- `package.json`: `mcpName` (`io.github.OfficialSpicrawl/mcp`) for the official MCP registry, a new `description` and `keywords`, and `homepage` now points at https://docs.spicrawl.com/agents/mcp.

## 0.1.0 — 2026-10-01

First public release of the Spicrawl MCP server, published to npm as `@spicrawl/mcp` from https://github.com/OfficialSpicrawl/mcp with an npm provenance attestation.

- `npx -y @spicrawl/mcp` runs the stdio server for any MCP client (Claude Code, Claude Desktop, Cursor, VS Code, Codex, …), keyed by `SPICRAWL_API_KEY`. Installed globally, the command is `spicrawl-mcp` (`spicrawl-mcp-server` is an alias).
- `spicrawl-mcp --http` (or `node dist/http.js`) runs the Streamable HTTP server behind the hosted endpoint at https://mcp.spicrawl.com/mcp: per-caller bearer-token auth validated against the API, sessions pinned to the key that opened them, idle-session eviction and a `/healthz` liveness route.
- 25 tools: `spicrawl_scrape`; batch jobs (`spicrawl_batch_submit`, `_list`, `_status`, `_results`, `_task_content`, `_cancel`, `_retry`, `_add_items`, `_close`); browser sessions (`spicrawl_session_create`, `_list`, `_get`, `_context`, `_release`, `_delete`); usage and request history (`spicrawl_usage`, `_usage_summary`, `_usage_reconciliation`, `spicrawl_requests_list`, `spicrawl_request_get`); `spicrawl_browser_connect_url` (coming soon); and the docs (`spicrawl_docs_search`, `_read`, `_index`).
- Tools refuse unknown arguments instead of dropping them, and surface the platform's error codes and guidance.
- Screenshots come back as MCP image blocks and printed pages (`format: "pdf"`) as PDF resource blocks.
- `--version` and `--help`. The version reported to MCP clients and in the `User-Agent` (`spicrawl-mcp/<version>`) is read from package.json.

Previously developed in Spicrawl's private repository as the unpublished `spicrawl-mcp-server` 0.2.0; this is the same server under its public name.

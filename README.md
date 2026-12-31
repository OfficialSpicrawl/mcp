# Spicrawl MCP Server: web scraping for Claude, Cursor and AI agents

To let Claude, Cursor or another AI agent scrape websites, connect the Spicrawl MCP server. Add the hosted endpoint `https://mcp.spicrawl.com/mcp` (or run `npx -y @spicrawl/mcp` locally) with a Spicrawl API key, and the agent can call `spicrawl_scrape` to read any URL as Markdown, text, HTML or JSON. It renders JavaScript pages, extracts structured data, scrapes up to 10,000 URLs in one batch job, takes screenshots and keeps logged-in browser sessions, all as native `spicrawl_*` tools in Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI and Codex. The Free plan is a one-time trial of 1,000 credits.

[![npm version](https://img.shields.io/npm/v/@spicrawl/mcp.svg)](https://www.npmjs.com/package/@spicrawl/mcp)
[![npm downloads](https://img.shields.io/npm/dm/@spicrawl/mcp.svg)](https://www.npmjs.com/package/@spicrawl/mcp)
[![license](https://img.shields.io/npm/l/@spicrawl/mcp.svg)](https://github.com/OfficialSpicrawl/mcp/blob/main/LICENSE)
[![LightNow capabilities](https://lightnow.ai/badge/io.github.OfficialSpicrawl/mcp)](https://lightnow.ai/servers/io.github.OfficialSpicrawl/mcp)
[![CI](https://github.com/OfficialSpicrawl/mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/OfficialSpicrawl/mcp/actions/workflows/ci.yml)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.OfficialSpicrawl%2Fmcp-blue)](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.OfficialSpicrawl/mcp)
[![Glama](https://img.shields.io/badge/Glama-MCP_connector-blue)](https://glama.ai/mcp/connectors/com.spicrawl.mcp)
[![Dify Marketplace](https://img.shields.io/badge/Dify-Marketplace_plugin-blue)](https://marketplace.dify.ai/plugin/spicrawl/spicrawl)
[![Cursor Directory](https://img.shields.io/badge/Cursor-Directory-blue)](https://cursor.directory/plugins/spicrawl)

**[Docs](https://docs.spicrawl.com/agents/mcp)** · **[Get an API key](https://app.spicrawl.com/signup)** · **[TypeScript SDK](https://github.com/OfficialSpicrawl/sdk)** · **[CLI](https://github.com/OfficialSpicrawl/cli)** · **[Agent plugins](https://github.com/OfficialSpicrawl/agent-plugins)** · **[Changelog](https://github.com/OfficialSpicrawl/mcp/blob/main/CHANGELOG.md)**

**Install from:** [npm](https://www.npmjs.com/package/@spicrawl/mcp) · [Smithery](https://smithery.ai/servers/spicrawl/web-scraper) · [Glama](https://glama.ai/mcp/connectors/com.spicrawl.mcp) · [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.OfficialSpicrawl/mcp) · [Dify plugin](https://marketplace.dify.ai/plugin/spicrawl/spicrawl) · [Cursor Directory](https://cursor.directory/plugins/spicrawl)

<p>
  <a href="https://cursor.com/en/install-mcp?name=spicrawl&config=eyJ1cmwiOiJodHRwczovL21jcC5zcGljcmF3bC5jb20vbWNwIiwiaGVhZGVycyI6eyJBdXRob3JpemF0aW9uIjoiQmVhcmVyICR7ZW52OlNQSUNSQVdMX0FQSV9LRVl9In19"><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Add Spicrawl MCP server to Cursor" height="32" /></a>
  <a href="https://vscode.dev/redirect/mcp/install?name=spicrawl&inputs=%5B%7B%22type%22%3A%22promptString%22%2C%22id%22%3A%22spicrawl-api-key%22%2C%22description%22%3A%22Spicrawl%20API%20key%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fmcp.spicrawl.com%2Fmcp%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Binput%3Aspicrawl-api-key%7D%22%7D%7D"><img src="https://img.shields.io/badge/VS_Code-Install_Spicrawl_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="Install Spicrawl MCP server in VS Code" height="32" /></a>
</p>

## Quickstart

1. Create an API key at [app.spicrawl.com](https://app.spicrawl.com/signup). Keys start with `spicrawl_live_` or `spicrawl_test_`.
2. Connect the **hosted endpoint**, `https://mcp.spicrawl.com/mcp` (MCP Streamable HTTP, nothing to install):

   ```bash
   export SPICRAWL_API_KEY=spicrawl_live_...
   claude mcp add --transport http spicrawl https://mcp.spicrawl.com/mcp \
     --header "Authorization: Bearer $SPICRAWL_API_KEY"
   ```

   Codex: `codex mcp add spicrawl --url https://mcp.spicrawl.com/mcp --bearer-token-env-var SPICRAWL_API_KEY`

3. Or run it **locally over stdio** (Node.js 20+), for clients that only launch local servers:

   ```bash
   claude mcp add spicrawl --env SPICRAWL_API_KEY=$SPICRAWL_API_KEY -- npx -y @spicrawl/mcp
   ```

4. Ask your agent: *"Use Spicrawl to read https://example.com/pricing as markdown and list each plan with its price."* It calls `spicrawl_scrape` and gets the page back as Markdown.

Both transports serve the same `spicrawl_*` tools (see [Tools](#tools)): 40 with a standard key, and 18 more with the `webhooks` and `monitors` scopes. Every call runs under your key with the same scopes, limits and credits as a direct API call. A partner key, which a platform that resells Spicrawl holds, is offered the [partner tools](#partner-tools) instead.

## What it does

- **Scrape any URL to Markdown**, text, HTML, a JSON envelope or a printed PDF with one tool, `spicrawl_scrape`. Markdown is the default and strips the page to its main content. `format: "json"` returns that main content as Markdown in `content`, plus `sections` (`{level, heading, text}` split on headings); use `format: "html"` for the raw document. When the API has advice on a call, such as why a page came back empty, it arrives as `notes` in the JSON or as `Note:` lines after the page.
- **Render JavaScript** without asking: `spicrawl_scrape` runs `mode: "auto"` by default. It starts with a plain fetch, then JavaScript rendering, then a full browser, climbing only when the previous step was blocked or empty, and bills only the step that returned the page (fetch 1 credit, JavaScript 1, full browser 2; failures cost 0; [price table](https://docs.spicrawl.com/credits)). Auto only climbs when the plain fetch is blocked or an empty script shell: a page that returns some content but builds the rest with scripts needs `render: true` (1 credit), as does `wait_for`. `render: false` forces a plain fetch. Setting `render`, `stealth`, a `body`, a `session_id` or a POST/PUT/PATCH/DELETE `method` runs as you set it, without auto. Spicrawl chooses the cheapest rung that can do what the request asks.
- **Extract structured data** with a CSS/XPath selector map (`extract`) or from the JSON-LD, OpenGraph, Twitter Card and microdata a page publishes (`autoparse`). A trailing `[]` on a selector returns every match as an array, e.g. `{"titles": ".titleline > a[]"}`; without it only the first match is returned.
- **Drive the page** before capture with 8 typed browser actions: `click`, `fill`, `wait_for`, `wait_for_navigation`, `scroll` (including infinite scroll), `select`, `evaluate` and `screenshot`.
- **Return screenshots and PDFs the model can see**: screenshots arrive as MCP image blocks (up to 5 MB of base64 each) and printed pages as `application/pdf` resource blocks (up to 10 MB).
- **Batch scrape thousands of URLs** as one async job, up to 10,000 items per call, with 9 tools to submit, poll, page through results, retry, cancel and keep a job open so you can append URLs as you discover them.
- **Keep a logged-in browser** with persistent sessions: cookies, storage and a fixed rendering tier reused across scrapes.
- **Read a company's brand** (logos, colours, fonts, socials, hero tagline) from one rendered page with `spicrawl_brand`, and **watch pages for changes** with monitors that notify a signed webhook.
- **Search open job postings** with `spicrawl_jobs_search`: filter by title, location, remote, visa sponsorship, skills and salary, and page through the results. It reads an index of postings, not the job boards.
- **Answer "what did that cost?"** from usage and request-log tools, and **read the Spicrawl docs** from inside the agent.

## Use cases

- **Scrape docs into a RAG knowledge base.** Read documentation pages as clean Markdown with `spicrawl_scrape` (`main_content_only` is on by default for Markdown), or queue up to 10,000 URLs in one `spicrawl_batch_submit` job. Spicrawl returns the Markdown; chunking and embedding are yours. See [the knowledge-base recipe](https://docs.spicrawl.com/use-cases/ai-knowledge-base).
- **Monitor prices.** Pull a product's title, price and availability with an `extract` selector map or `autoparse`, and set `cache: false` for a fresh reading. A plain-fetch or rendered check costs 1 credit (10 on a residential exit). Run it on your own schedule. See [price monitoring](https://docs.spicrawl.com/use-cases/price-monitoring).
- **Extract job postings.** Collect listings from job boards, including infinite-scroll pages (`render: true` with a `scroll` action), as structured fields. See [job postings](https://docs.spicrawl.com/use-cases/job-postings).
- **Read JavaScript-heavy pages.** When a plain fetch is blocked or returns an empty shell, `spicrawl_scrape` already climbs to JavaScript rendering by default (`mode: "auto"`). When a page loads part of its content with scripts, set `render: true` (1 credit).

Check each site's terms and `robots.txt` before you scrape it.

## Which tool to use

- If you need one page's content or data now, use `spicrawl_scrape`.
- If the page is blank or a skeleton, leave `render` unset: the default `mode: "auto"` climbs to JavaScript rendering by itself. If it returns some content but is missing what scripts build, call again with `render: true` (1 credit).
- If you know the page's structure, use `extract` with CSS selectors; if you don't, try `autoparse`.
- If you have more than about 20 URLs, use `spicrawl_batch_submit`, then `spicrawl_batch_status` and `spicrawl_batch_results`.
- If you discover URLs as you go, submit with `open: true`, append with `spicrawl_batch_add_items` and finish with `spicrawl_batch_close`.
- If you must log in first, use `spicrawl_session_create` and pass its `id` as `session_id` to `spicrawl_scrape`.
- If a call failed and you need to know why, use `spicrawl_request_get` with the request id, or `spicrawl_requests_list` with `only_errors`.
- If you need to vet a site and its social profiles, use `spicrawl_audit_start`, then poll `spicrawl_audit_get`.
- If you are unsure of a parameter or an error code, use `spicrawl_docs_search` before guessing.

## Tools

40 tools, grouped by task. A key with the `webhooks` scope is also offered the [webhook tools](#webhooks), and a key with the `monitors` scope the [monitor tools](#monitors). A partner key is offered the [partner tools](#partner-tools) and the docs tools instead. Tools reject unknown arguments, so a misspelt field fails with an error naming it instead of being silently dropped. Every tool sets a `title` and explicit `readOnlyHint`, `destructiveHint` and `openWorldHint` annotations, so a client knows which calls to confirm: `spicrawl_scrape` is not read-only (its `method` and `actions` can submit forms), and `spicrawl_audit_cancel`, `spicrawl_batch_cancel`, `spicrawl_crawl_cancel`, `spicrawl_session_release` and `spicrawl_session_delete` are destructive. Every tool also declares an `outputSchema` and returns matching `structuredContent` beside the same text it always returned, so a client can read fields (`credits`, `status`, `next_cursor`, ...) without parsing text. The schemas list what an agent can rely on and stay open: fields the API adds later pass through, and statuses and tiers are plain strings. A tool that returns a document or a JSON array (`spicrawl_docs_read`, `spicrawl_batch_task_content`) puts it under `content` in `structuredContent`. Full argument reference: [docs.spicrawl.com/agents/mcp](https://docs.spicrawl.com/agents/mcp#tools).

### Scrape a website to Markdown

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_scrape` | Retrieve one URL as `markdown` (default), `text`, `html`, `json` or `pdf`, with optional rendering, extraction, links, screenshots and browser actions. | `url`, `format`, `render`, `mode`, `main_content_only`, `include_tags`, `exclude_tags`, `extract`, `autoparse`, `links`, `screenshot`, `actions`, `wait_for`, `scroll_pages`, `exclude_hidden`, `solve_captcha`, `session_id`, `proxy`, `cache`, `max_cost`, `method`, `custom_headers`, `body` |

To call a site's JSON API or submit a POST form, set `method` to POST, PUT, PATCH or DELETE and pass `body` (a plain fetch, with the workspace's body feature enabled). See [sending a request body](https://docs.spicrawl.com/guides/post-requests).

### Brand

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_brand` | A site's identity, logo links, icons, colours, fonts, images, video links and socials from one rendered page. Links only; nothing is downloaded. Billed as a full-browser render: 8 credits per page read. | `url`, `include`, `pages`, `screenshot` |

### Job search

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_jobs_search` | Search Spicrawl's index of open job postings (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, Breezy, Pinpoint, Personio, Workday, Y Combinator, Wellfound, TechTree, Reddit). Up to 50 per call, newest first; pass `next_cursor` back as `cursor` for more. Each posting has an `apply_url`. 2 credits per call, plus 5 per posting with contacts when `find_contacts` is set. | `title`, `companies`, `posted_within`, `first_seen_within`, `region`, `country`, `workplace`, `visa_sponsorship`, `platforms`, `seniority`, `employment_type`, `skills`, `language`, `salary_min`, `salary_currency`, `status`, `include_description`, `find_contacts`, `limit` (max 50), `cursor` |

### Batch scrape many URLs

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_batch_submit` | Queue many URLs as one async job with shared settings; returns the job with `estimated_credits`. | `urls` or `items`, `render`, `format`, `open`, `max_attempts`, `credit_budget`, `max_cost` |
| `spicrawl_batch_list` | List the project's batch jobs, newest first. | `status`, `limit` (max 200), `cursor` |
| `spicrawl_batch_status` | One job's status and progress. | `job_id` |
| `spicrawl_batch_results` | A page of finished items; works while the job runs. | `job_id`, `status`, `limit` (max 5000), `cursor` |
| `spicrawl_batch_task_content` | The full payload of one item. | `job_id`, `seq` |
| `spicrawl_batch_cancel` | Cancel a job; finished items keep their results. | `job_id` |
| `spicrawl_batch_retry` | Re-queue every failed item. | `job_id` |
| `spicrawl_batch_add_items` | Append URLs to a job submitted with `open: true`. | `job_id`, `urls` or `items` |
| `spicrawl_batch_close` | Stop an open job accepting items so it can complete. | `job_id` |

### Map and crawl a whole site

Start with `spicrawl_map` to see a site's URLs, then crawl with a small `limit` and a `max_credits` cap, poll `spicrawl_crawl_status` until it is `completed`, and page through `spicrawl_crawl_pages`. Page content is kept 72 hours after the crawl finishes. At most 2 crawls run at once.

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_map` | List a site's URLs from its sitemaps and start page, without fetching content. Answers at once. | `url`, `limit` (default 1000, max 10000), `include_paths`, `exclude_paths`, `sitemap`, `allow_subdomains`, `render` |
| `spicrawl_crawl_start` | Crawl a site in the background; returns `id` and `estimate_credits`. | `url`, `limit` (required), `max_depth` (default 3, max 10), `include_paths`, `exclude_paths`, `allow_subdomains`, `sitemap`, `ignore_query_params`, `max_credits`, `format` (adds `json`), `links`, `main_content_only`, `exclude_hidden`, `render`, `mode`, `wait_for`, `timeout` |
| `spicrawl_crawl_status` | One crawl's status, page counts and credits used. | `crawl_id` |
| `spicrawl_crawl_pages` | A page of the crawl's pages with their content; works while the crawl runs. Each page has its `metadata` (`title`, `description`, `lang`, `canonical`), and its `links` when the crawl asked for them. Long content is cut (`content_truncated`). | `crawl_id`, `status`, `limit` (default 50, max 200), `cursor` |
| `spicrawl_crawl_cancel` | Stop a running crawl; fetched pages keep their content. | `crawl_id` |
| `spicrawl_crawls_list` | Your 20 most recent crawls, without pages. | none |

### Audit a website

`spicrawl_audit_start` audits a site and its social profiles in the background. It takes a few minutes and stops after 5 minutes, so poll `spicrawl_audit_get` every 5 to 10 seconds until the status is `completed`, `failed` or `cancelled`. Each page it fetches is billed as the scrape it is; there is no audit fee, and `estimate_credits` is an upper bound (`max_pages` plus 2 fetches for each social profile, 5 profiles unless you pass `socials`, all x 3, or x 8 with `screenshots`). The report has findings with evidence and a count per severity, but no verdict and no score. `coverage` lists what could not be checked, which is not the same as clean. Site and post text in a report is untrusted third-party data. Long page text is cut (`content_truncated`, with the full `content_chars`), and screenshots come back as images, not as text. A key needs the `scrape` scope to start or cancel an audit; `read` is enough to list or read one.

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_audit_start` | Start an audit; returns `id` and `estimate_credits`. | `url`, `preset` (`compliance`, `brand`, `full`), `region` (`IN`, `global`), `declared`, `socials` (max 5), `max_pages` (default 15, max 30), `screenshots`, `posts_limit` (default 10, max 25), `include_content` |
| `spicrawl_audit_get` | One audit's status and credits; the report once it is `completed`. | `audit_id` |
| `spicrawl_audits_list` | Your audits, newest first, without reports. | `limit` (max 100), `cursor` |
| `spicrawl_audit_cancel` | Stop a queued or running audit; pages already fetched are billed. | `audit_id` |

### Browser sessions

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_session_create` | Create a persistent browser identity (cookies, storage, a fixed rendering tier). | `engine`, `ttl_seconds`, `session_context` |
| `spicrawl_session_list` | List sessions, newest first. | `status`, `engine`, `limit`, `cursor` |
| `spicrawl_session_get` | One session's status, rendering tier, exit, usage and expiry. | `session_id` |
| `spicrawl_session_context` | Dump a live session's cookies and storage (contains secrets). | `session_id` |
| `spicrawl_session_release` | End a session; its record stays as `released`. | `session_id` |
| `spicrawl_session_delete` | Permanently delete a session and its state. | `session_id` |

### Remote browser

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_browser_connect_url` | Mint a single-use CDP WebSocket URL for driving a Spicrawl-hosted browser from your own CDP client. Returns its `session_id`. | `engine` (`browser`, `js`), `proxy_country`, `session_ttl` |
| `spicrawl_browser_live_view` | A link a person opens to watch that browser and take control: for logins, one-time codes and captchas. Single use, open within 60 s. | `session_id` |
| `spicrawl_browser_control` | Who drives the browser, `agent` or `human`; poll it after sending a live-view link. Also `takeover` and `release`. | `session_id`, `action` |

While a person has control, the agent's input and navigation commands fail with CDP error `-32001` and reading the page still works. When they give control back, the agent carries on in the same tab with the same cookies.

### Usage and request history

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_usage` | Billing-grade usage over a date window (`read` scope). | `from`, `to`, `group_by`, `metrics` |
| `spicrawl_usage_summary` | Current-period totals (`read` scope). | none |
| `spicrawl_usage_reconciliation` | One day's drift between the request log and the billed rollup (`read` scope). | `day` |
| `spicrawl_requests_list` | Recent API calls with status, error code, rendering tier, latency and credits. | `only_errors`, `status`, `limit`, `all_projects` |
| `spicrawl_request_get` | The full log record of one call. | `id` |

### Feedback

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_feedback` | Report a call that failed in a way the agent could not fix, or returned wrong or missing content. Free. A thumbs-down on a charged call refunds its credits (daily cap per account). Offered to every standard key. | `request_id`, `rating`, `kind`, `impact`, `intent`, `comment` |

A failed call whose error can be fixed by Spicrawl says so in its error text, with the request id and the call to make. Report each problem once.

### Docs

| Tool | What it does | Key parameters |
|---|---|---|
| `spicrawl_docs_search` | Search the Spicrawl docs; an error code also links to its entry. | `query`, `limit` (1-20, default 8) |
| `spicrawl_docs_read` | Read one docs page as Markdown (truncated over 60,000 characters). | `path` |
| `spicrawl_docs_index` | The docs' `llms.txt`: every page with its title and `.md` link. | none |

### Webhooks

Offered to a key with the `webhooks` scope. A webhook endpoint is an HTTPS URL that receives signed notifications for batch jobs and monitors. Each organization may hold 20.

| Tool | What it does | Key parameters | Destructive |
|---|---|---|---|
| `spicrawl_webhooks_list` | Every endpoint, with its health. The secret is never listed. | none | no |
| `spicrawl_webhook_get` | One endpoint's status, failure counts and whether it is enabled. | `webhook_id` | no |
| `spicrawl_webhook_create` | Register an endpoint. Returns the signing secret once; store it. | `url`, `name`, `events`, `format` | no |
| `spicrawl_webhook_update` | Change the URL, name, events or format, or enable or disable. | `webhook_id` and the fields to change | no |
| `spicrawl_webhook_delete` | Delete an endpoint and its delivery history. | `webhook_id` | yes |
| `spicrawl_webhook_test` | Send a signed `ping` to check the receiver. | `webhook_id` | no |
| `spicrawl_webhook_rotate_secret` | Issue a new signing secret; the old one stops verifying. Returned once. | `webhook_id` | no |
| `spicrawl_webhook_deliveries` | Recent deliveries with status, attempts and the last error. | `webhook_id`, `limit` | no |

### Monitors

Offered to a key with the `monitors` scope. A monitor watches one page (`scope` `page`) or every page on a site's exact host (`scope` `site`, with `max_pages`) and reports a change once it is confirmed. Each check bills like the scrape that fetched it.

| Tool | What it does | Key parameters | Destructive |
|---|---|---|---|
| `spicrawl_monitors_list` | Every monitor, with its schedule and whether it is enabled. | none | no |
| `spicrawl_monitor_get` | One monitor's schedule, failures and last run. | `monitor_id` | no |
| `spicrawl_monitor_create` | Start watching a page or a site. The first check is a baseline and reports nothing. | `url`, `scope`, `max_pages`, `selector`, `interval_seconds`, `confirm_checks`, `js_render`, `ignore_patterns`, `webhook_endpoint_id` | no |
| `spicrawl_monitor_update` | Change the interval, selector, endpoint or limits, or re-enable a disabled monitor. `scope` cannot change. | `monitor_id` and the fields to change | no |
| `spicrawl_monitor_delete` | Delete a monitor and its change history. | `monitor_id` | yes |
| `spicrawl_monitor_check` | Check now, fetching the page fresh. Spends credits. | `monitor_id` | no |
| `spicrawl_monitor_changes` | Confirmed changes, newest first, with diffs (or a digest for a site run). | `monitor_id`, `limit` | no |
| `spicrawl_monitor_pages` | The pages a site monitor tracks. | `monitor_id`, `limit`, `cursor` | no |
| `spicrawl_monitors_latest_changes` | Each monitor's latest change with `reviewed_at`; `unreviewed_only` lists what still needs a look. | `unreviewed_only` | no |
| `spicrawl_monitor_review` | Mark a change reviewed (or not, with `reviewed: false`). Defaults to the monitor's newest change. | `monitor_id`, `event_id`, `reviewed` | no |

The webhook and monitor tools are not in the keyless tool list or the server card, because they depend on the key's scopes.

### Coming soon

The schemas accept `ai_extract`, `stealth`, `extract_preset`, `premium_proxy`, `proxy_country` and `sticky_key` ahead of launch. Agents should not send them yet. To list only what works today, set `SPICRAWL_MCP_HIDE_UNAVAILABLE=1` (see [Environment variables](https://github.com/OfficialSpicrawl/mcp#environment-variables)).

### Partner tools

For a platform that resells Spicrawl to its own users. A partner has one workspace per user, one balance of credits shared by all of them, and tiers: named sets of limits given to any number of users. These tools run that account. They are offered only to a partner key (a key with the `partner` scope; it cannot scrape). A partner key is offered these 15 tools and the three docs tools, 18 in all, and no scrape, batch, session or browser tool. Any other key gets the 36 standard tools, plus the webhook tools with a `webhooks` scope and the monitor tools with a `monitors` scope. The partner tools are not in the keyless tool list or the server card.

**Creating a user is not available here.** The call that creates a user's workspace returns that user's API key in plain text, and that key must not pass through an assistant's transcript. Create users from your own server with `PUT /v1/partner/workspaces/{external_user_id}`, as the [partner API reference](https://docs.spicrawl.com/agents/mcp) describes.

Terms used below. The **cap** is the most credits per month a user may take from the balance. **Credits given** are credits moved from the balance to one user; they do not reset and are spent before the balance. A user's requests spend free monthly credits first, then credits given, then the balance up to the cap.

| Tool | What it does | Read-only | Destructive |
|---|---|---|---|
| `spicrawl_partner_summary` | Users, limits, caps and balance in one call. | yes | no |
| `spicrawl_partner_balance` | The balance: credits you can give, and what users spent. | yes | no |
| `spicrawl_partner_users_list` | A page of users, searchable by id prefix, or sorted by balance use. | yes | no |
| `spicrawl_partner_user_get` | One user's status, tier, cap, usage this month and credits given. | yes | no |
| `spicrawl_partner_usage` | Usage for all users, per day or per user, with whole-credit parts. | yes | no |
| `spicrawl_partner_user_usage` | One user's usage per day. | yes | no |
| `spicrawl_partner_tiers_list` | Your tiers and how many users are on each. | yes | no |
| `spicrawl_partner_tier_create` | Create a tier. | no | no |
| `spicrawl_partner_tier_update` | Change a tier's limits, cap or default. | no | no |
| `spicrawl_partner_user_set_tier` | Move a user to another tier. | no | no |
| `spicrawl_partner_user_update` | Set or clear a user's label. | no | no |
| `spicrawl_partner_user_reactivate` | Reactivate a user you suspended. | no | no |
| `spicrawl_partner_give_credits` | Move credits from the balance to one user. Cannot be undone here. | no | yes |
| `spicrawl_partner_tier_delete` | Delete a tier that no user is on. | no | yes |
| `spicrawl_partner_user_suspend` | Stop a user's key within about a minute. | no | yes |

Usage tools return the API's micro-credit fields (`credits_micro`, millionths of a credit) and add whole-credit fields that add up: `credits` = `credits_from_balance` + `credits_given_spent` + `credits_free`.

`spicrawl_partner_give_credits` takes an optional `idempotency_key`. Without one the server generates a key and returns it, so keep it if the call may need a retry: the same key, user and amount moves nothing and reports `applied: false`.

Example flow: *"Show my balance and the five users closest to their cap; give user-42 500 credits."* The assistant calls `spicrawl_partner_balance`, then `spicrawl_partner_users_list` with `sort` set to `wallet_used` and reads the first five against each `wallet_cap`. It then asks you to confirm the 500 credits for user-42 and, once you do, calls `spicrawl_partner_give_credits`.

## Example prompts

- *"Scrape https://example.com/pricing as markdown and summarise the plans."*
- *"Get the product name, price and stock status from this URL."* (`spicrawl_scrape` with `extract` or `autoparse`)
- *"Take a full-page screenshot of https://example.com after the cookie banner is gone."* (`render`, `actions`, `screenshot_fullpage`)
- *"Scrape these 500 URLs and give me each page title."* (`spicrawl_batch_submit`, then `spicrawl_batch_results`)
- *"Why did my last scrape fail?"* (`spicrawl_requests_list` with `only_errors`, then `spicrawl_request_get`)
- *"How many credits have I used this month?"* (`spicrawl_usage_summary`)

## Set up your MCP client

Put your key in `SPICRAWL_API_KEY` and reference it from the config where the client allows, so the key never lands in a committed file.

<details>
<summary><b>Claude Code</b></summary>

Hosted endpoint, stored for you only (add `--scope user` for every project):

```bash
claude mcp add --transport http spicrawl https://mcp.spicrawl.com/mcp \
  --header "Authorization: Bearer $SPICRAWL_API_KEY"
```

To share it with a team, commit `.mcp.json` at the project root. Claude Code expands `${VAR}`, so each teammate's own key is used:

```json
{
  "mcpServers": {
    "spicrawl": {
      "type": "http",
      "url": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer ${SPICRAWL_API_KEY}" }
    }
  }
}
```

Or install the plugin, which bundles the MCP server and the Spicrawl agent skill:

```bash
claude plugin marketplace add OfficialSpicrawl/agent-plugins
claude plugin install spicrawl@spicrawl-plugins
```

Check with `claude mcp list`, or `/mcp` in a session. More: [docs.spicrawl.com/agents/claude-code](https://docs.spicrawl.com/agents/claude-code).

</details>

<details>
<summary><b>Claude Desktop</b></summary>

Claude Desktop's `claude_desktop_config.json` starts local (stdio) servers only, and custom connectors cannot send an `Authorization` header, so run the package locally. The file is at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS and `%APPDATA%\Claude\claude_desktop_config.json` on Windows:

```json
{
  "mcpServers": {
    "spicrawl": {
      "command": "npx",
      "args": ["-y", "@spicrawl/mcp"],
      "env": { "SPICRAWL_API_KEY": "spicrawl_live_..." }
    }
  }
}
```

Restart Claude Desktop after saving.

</details>

<details>
<summary><b>Cursor</b></summary>

Use the **Add to Cursor** button above, or add this to `.cursor/mcp.json` in the project (or `~/.cursor/mcp.json` for every project). Cursor resolves `${env:NAME}` in `url` and `headers`, so start Cursor from an environment where `SPICRAWL_API_KEY` is set:

```json
{
  "mcpServers": {
    "spicrawl": {
      "url": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer ${env:SPICRAWL_API_KEY}" }
    }
  }
}
```

More: [docs.spicrawl.com/agents/cursor](https://docs.spicrawl.com/agents/cursor).

</details>

<details>
<summary><b>VS Code (GitHub Copilot)</b></summary>

Use the **Install in VS Code** button above, or add this to `.vscode/mcp.json`. VS Code uses the `servers` key, and the input variable makes it ask for the key once and store it securely, so the file is safe to commit:

```json
{
  "inputs": [
    { "type": "promptString", "id": "spicrawl-api-key", "description": "Spicrawl API key", "password": true }
  ],
  "servers": {
    "spicrawl": {
      "type": "http",
      "url": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer ${input:spicrawl-api-key}" }
    }
  }
}
```

VS Code does not expand `${env:...}` inside `headers`, so use the input variable. More: [docs.spicrawl.com/agents/github-copilot](https://docs.spicrawl.com/agents/github-copilot).

</details>

<details>
<summary><b>Windsurf (Devin Desktop)</b></summary>

Windsurf is now named Devin Desktop. For the default **Devin Local** agent, add the server in local scope (saved to the gitignored `.devin/mcp_config.local.json`):

```bash
devin mcp add spicrawl https://mcp.spicrawl.com/mcp -H "Authorization: Bearer $SPICRAWL_API_KEY"
```

For the legacy **Cascade** agent, edit `~/.config/devin/mcp_config.json` (`%APPDATA%\devin\mcp_config.json` on Windows). Cascade reads the URL from `serverUrl` and replaces `${env:...}`:

```json
{
  "mcpServers": {
    "spicrawl": {
      "serverUrl": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer ${env:SPICRAWL_API_KEY}" }
    }
  }
}
```

More: [docs.spicrawl.com/agents/windsurf](https://docs.spicrawl.com/agents/windsurf).

</details>

<details>
<summary><b>Gemini CLI</b></summary>

Gemini CLI strips variables whose names contain `KEY`, `TOKEN` or `AUTH` before expanding headers, so export the key under another name:

```bash
export SPICRAWL_MCP_BEARER="$SPICRAWL_API_KEY"
```

Then add to `~/.gemini/settings.json` (or `.gemini/settings.json` for one project). Streamable HTTP uses the `httpUrl` key:

```json
{
  "mcpServers": {
    "spicrawl": {
      "httpUrl": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer $SPICRAWL_MCP_BEARER" }
    }
  }
}
```

Or: `gemini mcp add --scope user --transport http --header 'Authorization: Bearer $SPICRAWL_MCP_BEARER' spicrawl https://mcp.spicrawl.com/mcp`. Run `/mcp` to check. More: [docs.spicrawl.com/agents/gemini-cli](https://docs.spicrawl.com/agents/gemini-cli).

</details>

<details>
<summary><b>Codex</b></summary>

Codex reads the key from the environment each time it connects, so the key never lands in a file:

```bash
codex mcp add spicrawl --url https://mcp.spicrawl.com/mcp --bearer-token-env-var SPICRAWL_API_KEY
```

The equivalent `~/.codex/config.toml` (or `.codex/config.toml` in a trusted project):

```toml
[mcp_servers.spicrawl]
url = "https://mcp.spicrawl.com/mcp"
bearer_token_env_var = "SPICRAWL_API_KEY"
```

Local stdio instead:

```toml
[mcp_servers.spicrawl]
command = "npx"
args = ["-y", "@spicrawl/mcp"]
env = { SPICRAWL_API_KEY = "spicrawl_live_..." }
```

More: [docs.spicrawl.com/agents/codex](https://docs.spicrawl.com/agents/codex).

</details>

<details>
<summary><b>Smithery and other gateways</b></summary>

A gateway that passes a connection parameter through as a header cannot always send `Authorization: Bearer <key>`: Smithery maps a parameter to a header but sends the raw value, with no `Bearer ` prefix, and a client often cannot name its source `authorization`. `/mcp` takes the key in any of these headers:

| Header | Value |
|---|---|
| `x-api-key` | `spicrawl_live_...` (recommended for a gateway) |
| `api-key` | `spicrawl_live_...` |
| `Authorization` | `spicrawl_live_...` (the raw key, no `Bearer `), or `Bearer spicrawl_live_...` |

In Smithery, make the API key a connection parameter, map it to the `x-api-key` header, and mark it secret. Or map it to `Authorization` and send the raw key; the server accepts that when the whole value is a Spicrawl key.

The key can be left optional in the connection schema (no `required`): `initialize`, `ping` and `tools/list` on `/mcp` answer without a key, with the same tool list as the server card, so a directory can list the tools. Every tool call still needs a valid key and is refused with `401` otherwise; no session is opened and nothing is billed or read without one. Say in the parameter's description that it is needed to run any tool.

If more than one is sent, the first that holds a well-formed key wins, in the order `Authorization: Bearer`, raw `Authorization`, `x-api-key`, `api-key`. A key in the query string is **not** read, because URLs end up in access logs. `/chatgpt/mcp` takes OAuth access tokens only and accepts none of these.

</details>

<details>
<summary><b>Any other MCP client</b></summary>

| Setting | Value |
|---|---|
| Transport | Streamable HTTP |
| URL | `https://mcp.spicrawl.com/mcp` |
| Header | `Authorization: Bearer <your key>` (or `x-api-key: <your key>`) |

A stdio-only client runs `npx -y @spicrawl/mcp` with `SPICRAWL_API_KEY` in its environment. The server accepts API keys only, not OAuth. Setup pages for more clients (OpenCode, Zed, JetBrains, Cline, Goose and others): [docs.spicrawl.com/agents/mcp](https://docs.spicrawl.com/agents/mcp).

</details>

## Environment variables

| Variable | Default | Used by | Purpose |
|---|---|---|---|
| `SPICRAWL_API_KEY` | none (required) | stdio | Your API key. The HTTP server ignores it and uses each caller's bearer token. |
| `SPICRAWL_BASE_URL` | `https://api.spicrawl.com` (stdio), `http://127.0.0.1:8080` (HTTP) | both | The Spicrawl API the tools call. |
| `SPICRAWL_PUBLIC_BASE_URL` | `SPICRAWL_BASE_URL` | both | The API as the end user reaches it, used only in URLs handed back. |
| `SPICRAWL_DOCS_URL` | `https://docs.spicrawl.com` | both | Docs base URL for the docs tools. Your key is never sent there. |
| `SPICRAWL_DOCS_HOST` | none | both | Legacy: an origin whose docs are at `/docs`. Read only when `SPICRAWL_DOCS_URL` is unset. |
| `SPICRAWL_MCP_ADDR` | `127.0.0.1:8090` | HTTP | Listen address, `host:port`. |
| `SPICRAWL_MCP_SESSION_IDLE_MS` | `1800000` (30 min) | HTTP | Idle MCP sessions are dropped after this long. |
| `SPICRAWL_MCP_ALLOWED_ORIGINS` | none | HTTP | Extra exact origins a browser may send to `/mcp` and `/chatgpt/mcp`, comma-separated (e.g. `https://app.example.com`). Requests with no `Origin` header are always accepted. The defaults are `localhost`, `127.0.0.1` and `[::1]` over `http`, `claude.ai`, `chatgpt.com`, `chat.openai.com`, and `spicrawl.com` with its `https` subdomains; any other origin gets `403`. `*` turns the check off. |
| `SPICRAWL_MCP_HIDE_UNAVAILABLE` | off | both | `1`, `true`, `yes` or `on` leaves out what is announced but not available yet: every argument marked "Coming soon" is dropped from the schemas (`ai_extract`, `stealth`, `extract_preset`, `premium_proxy`, `proxy_country`, `sticky_key`, and the session `rotate_ip`, `region_pool` and `fingerprint`). Read when the server starts a session, so restart the process after changing it. The keyless `tools/list` and the server card behave as if it were always on. |
| `SPICRAWL_CHATGPT_ENABLED` | off | HTTP | `1`, `true`, `yes` or `on` turns on the [ChatGPT endpoint](#chatgpt-endpoint-oauth). Off, `/chatgpt/mcp`, its metadata and the OpenAI challenge all answer `404`. |
| `SPICRAWL_CHATGPT_RESOURCE` | `https://mcp.spicrawl.com/chatgpt/mcp` | HTTP | The OAuth resource identifier. Tokens must be issued for exactly this `aud`; the metadata is published at `/.well-known/oauth-protected-resource` + its path. |
| `SPICRAWL_OAUTH_ISSUER` | `https://app.spicrawl.com` | HTTP | The authorization server, listed in the metadata. Tokens are introspected at `<issuer>/api/oauth/introspect`. |
| `SPICRAWL_OAUTH_INTROSPECT_SECRET` | none | HTTP | This server's bearer secret at the introspection endpoint. Unset, every token is answered `503`. |
| `SPICRAWL_CHATGPT_ROOT_PRM` | off | HTTP | Also serve the metadata at the root `/.well-known/oauth-protected-resource`. Off by default because `/mcp` takes API keys and must not advertise OAuth. |
| `SPICRAWL_OPENAI_APPS_CHALLENGE` | none | HTTP | The OpenAI domain-verification token served at `/.well-known/openai-apps-challenge`. |
| `SPICRAWL_OPENAI_APPS_CHALLENGE_FILE` | none | HTTP | A file holding that token (surrounding whitespace and the trailing newline are dropped). Read when `SPICRAWL_OPENAI_APPS_CHALLENGE` is unset. |

With no docs variable set, a server pointed at a self-hosted API reads that API's own docs at `<SPICRAWL_PUBLIC_BASE_URL or SPICRAWL_BASE_URL>/docs`.

## Self-hosted server

To use a self-hosted Spicrawl server, set two environment variables:

```bash
export SPICRAWL_BASE_URL=http://127.0.0.1:8080   # your server's address
export SPICRAWL_API_KEY=spicrawl_self_...        # your server's key
```

A `spicrawl_self_` key is never sent to the hosted API: without your server's address the MCP server refuses it.

Over HTTP (`--http`), set `SPICRAWL_BASE_URL` on the MCP server; each caller sends the `spicrawl_self_` key as the bearer token.

With a `spicrawl_self_` key, the tools available are `spicrawl_scrape`, `spicrawl_map`, `spicrawl_crawl_start`, `spicrawl_crawl_status`, `spicrawl_crawl_pages`, `spicrawl_crawl_cancel`, `spicrawl_crawls_list` and `spicrawl_requests_list` (always empty on a self-hosted server). The other tools are not listed, and calling one returns an error.

## Self-host the MCP server over HTTP

The hosted endpoint runs this package's Streamable HTTP server. To run your own:

```bash
SPICRAWL_MCP_ADDR=127.0.0.1:8090 \
SPICRAWL_BASE_URL=https://api.spicrawl.com \
npx -y @spicrawl/mcp --http
```

- `SPICRAWL_BASE_URL` **defaults to `http://127.0.0.1:8080`** in HTTP mode (a Spicrawl API on the same host), not to the public API. Set it to `https://api.spicrawl.com` to front the public API.
- MCP is served at `POST`/`GET`/`DELETE /mcp`; liveness at `GET /healthz` (no auth).
- `GET /.well-known/mcp/server-card.json` (no auth, `Cache-Control: public, max-age=3600`) is a static server card for directories such as Smithery that cannot scan `/mcp` without a key: `serverInfo`, the transport, bearer auth and the tool list. The tools are read from the same definitions as `tools/list`, as if `SPICRAWL_MCP_HIDE_UNAVAILABLE` were on: every tool, without the arguments marked "Coming soon".
- Without any key, `/mcp` answers only discovery: `initialize`, `ping`, the `initialized` notification and `tools/list` (the same tool list as the server card; no `Mcp-Session-Id` is issued and nothing is sent upstream). Any other request, a `tools/call` included, is `401`, as is a request that sends a malformed key or names a session. A session-less `GET` is `405`.
- Each caller sends their own key as `Authorization: Bearer spicrawl_live_...`, or, for a gateway that cannot send the `Bearer ` prefix, as a raw `Authorization: spicrawl_live_...`, `x-api-key` or `api-key` header (see "Smithery and other gateways" above; never a query parameter). The key is checked against the API before a session opens (`401` if refused, `503` with `Retry-After` if the API cannot be reached), and a session is pinned to the key that opened it.
- The server speaks plain HTTP. Put it behind TLS before sending keys across a network.

### ChatGPT endpoint (OAuth)

The same process can serve a second, restricted MCP endpoint for ChatGPT apps. It is off unless `SPICRAWL_CHATGPT_ENABLED` is on, and `/mcp` is unchanged either way.

| Route | What it does |
|---|---|
| `POST /chatgpt/mcp` | MCP Streamable HTTP, **stateless**: no `Mcp-Session-Id`, a fresh server per request, JSON responses. Other methods answer `405`. |
| `GET /.well-known/oauth-protected-resource/chatgpt/mcp` | Protected-resource metadata (RFC 9728): `resource`, `authorization_servers` (the issuer), `scopes_supported: ["scrape","batch","monitors","read"]`, `resource_documentation`. |
| `GET /.well-known/oauth-protected-resource` | The same document, only with `SPICRAWL_CHATGPT_ROOT_PRM`. |
| `GET /.well-known/openai-apps-challenge` | The verification token as `text/plain`, exact bytes, no trailing newline; `404` when none is configured. |

Authentication takes OAuth access tokens (`spicrawl_oat_…`) only:

- No token: `401` with `WWW-Authenticate: Bearer resource_metadata="https://mcp.spicrawl.com/.well-known/oauth-protected-resource/chatgpt/mcp", scope="scrape batch monitors read"`.
- A bad, inactive, expired or wrong-audience token, or an API key (`spicrawl_live_…`/`spicrawl_test_…`, never accepted here): the same `401` plus `error="invalid_token", error_description="…"`.
- A tool call the token's scopes do not cover: `403` with `error="insufficient_scope"`. `spicrawl_scrape`, `spicrawl_map` and the audit tools need `scrape`; the batch and crawl tools need `batch`; the monitor tools need `monitors`; the usage, request history and webhook tools need `read`; `spicrawl_feedback` and the docs tools need only a valid token. The challenge lists the scopes the token already has plus the missing one. A token that was granted only `scrape batch` keeps working for every tool it could call before; the first call to a monitor or `read` tool asks for the missing permission.
- The authorization server unreachable or refusing this server's secret: `503` with `Retry-After`.

Each token is checked with `POST <issuer>/api/oauth/introspect` (`Authorization: Bearer <SPICRAWL_OAUTH_INTROSPECT_SECRET>`, form body `token=…`). Only `active: true` with `aud` equal to the resource is accepted. A positive answer is cached by the token's SHA-256 for at most 30 seconds and never past its `exp`. Tools run upstream under the `api_key` the introspection returns; neither it nor the token is logged. If the API refuses that key mid-call, the tool returns an error whose `_meta["mcp/www_authenticate"]` carries a fresh `invalid_token` challenge, and the token is dropped from the cache.

The endpoint lists 44 tools, each with explicit `readOnlyHint`/`destructiveHint`/`openWorldHint`, a title, and `securitySchemes: [{type: "oauth2", scopes: [...]}]` (also in `_meta.securitySchemes`):

| Tool | Scopes | Arguments |
|---|---|---|
| `spicrawl_scrape` | `scrape` | `url` (http/https only), `format` (`markdown`/`text`/`html`/`json`), `render` (unset: Spicrawl picks the rendering; `true` forces JavaScript rendering; `false` a plain fetch), `main_content_only`, `include_tags`, `exclude_tags`, `links`, `extract` (CSS selectors), `autoparse`, `wait_for`, `scroll_pages` (render, costs as a full browser), `exclude_hidden`, `cache`, `cache_ttl`, `max_cost` (default 5). Always an HTTP GET. |
| `spicrawl_brand` | `scrape` | `url`, `include`, `pages`. No screenshots. |
| `spicrawl_jobs_search` | `scrape` | The `/mcp` arguments except `find_contacts` (contact lookup is not offered here). Postings come back without `people`. |
| `spicrawl_batch_submit` | `batch` | `urls` (1 to 25), `format`, `render`, `main_content_only`, `exclude_hidden`, `open`, `max_cost`, `credit_budget` (default 50). |
| `spicrawl_batch_status` | `batch` | `job_id`. |
| `spicrawl_batch_results` | `batch` | `job_id`, `status`, `limit` (default 25, max 100), `cursor`. |
| `spicrawl_batch_list`, `spicrawl_batch_cancel` | `batch` | As on `/mcp`: `status`, `limit`, `cursor`; `job_id`. |
| `spicrawl_batch_add_items` | `batch` | `job_id`, `urls` (1 to 25), for a job started with `open`. |
| `spicrawl_batch_close`, `spicrawl_batch_retry` | `batch` | `job_id`. A retry spends credits. |
| `spicrawl_batch_task_content` | `batch` | `job_id`, `seq`. |
| `spicrawl_map` | `scrape` | As on `/mcp`. |
| `spicrawl_crawl_start` | `batch` | The `/mcp` arguments except `mode`. `limit` is at most 100 (default 10) and `max_credits` defaults to 50. |
| `spicrawl_crawl_status`, `spicrawl_crawl_cancel` | `batch` | `crawl_id`. |
| `spicrawl_crawl_pages` | `batch` | `crawl_id`, `status`, `limit` (default 25, max 100), `cursor`. Long content is cut, as on `/mcp`. |
| `spicrawl_crawls_list` | `batch` | none. |
| `spicrawl_audit_start` | `scrape` | The `/mcp` arguments except `screenshots`. `max_pages` keeps the API default (15); `estimate_credits` is `max_pages` plus 2 fetches for each social profile (5 unless you pass `socials`), all x 3. |
| `spicrawl_audit_get`, `spicrawl_audit_cancel` | `scrape` | `audit_id`. The report comes back without screenshots. |
| `spicrawl_audits_list` | `scrape` | `limit`, `cursor`. |
| `spicrawl_monitors_list`, `spicrawl_monitor_get` | `monitors` | `monitor_id`. |
| `spicrawl_monitor_create` | `monitors` | The `/mcp` arguments except `webhook_endpoint_id`. `max_pages` is at most 100. A monitor keeps spending credits until it is paused or deleted. |
| `spicrawl_monitor_update` | `monitors` | The `/mcp` arguments except `webhook_endpoint_id`. `enabled: false` pauses it. |
| `spicrawl_monitor_delete`, `spicrawl_monitor_check` | `monitors` | `monitor_id`. A check spends credits. |
| `spicrawl_monitor_changes` | `monitors` | `monitor_id`, `limit`, `cursor`. |
| `spicrawl_monitor_pages` | `monitors` | `monitor_id`, `limit`, `cursor`. |
| `spicrawl_monitors_latest_changes` | `monitors` | `unreviewed_only`. |
| `spicrawl_monitor_review` | `monitors` | `monitor_id`, `event_id`, `reviewed`. |
| `spicrawl_usage` | `read` | `from`, `to`, `group_by` (`day`, `engine`, `feature`), `metrics`. No grouping by API key or project. |
| `spicrawl_usage_summary` | `read` | none. |
| `spicrawl_usage_reconciliation` | `read` | `day`. |
| `spicrawl_requests_list`, `spicrawl_request_get` | `read` | `all_projects`, `limit` (max 100), `status`, `only_errors`, `before`, `before_id`; `id`. No proxy or timing details. |
| `spicrawl_webhooks_list`, `spicrawl_webhook_get`, `spicrawl_webhook_deliveries` | `read` | `webhook_id`, `limit`. Read-only; a receiver's `url` is cut to its origin. |
| `spicrawl_feedback` | none | As on `/mcp`; `request_id` is a request's `id` from `spicrawl_requests_list`. |
| `spicrawl_docs_search`, `spicrawl_docs_read`, `spicrawl_docs_index` | none | As on `/mcp`. |

Not offered here, because the login server has no permission for them yet: creating, changing, testing and deleting webhooks, sessions, and the remote browser.

`spicrawl_scrape` is read-only here, unlike on `/mcp`: this endpoint only sends a GET, with no `method`, body, headers or `actions`. `spicrawl_batch_submit`, `spicrawl_crawl_start`, `spicrawl_audit_start`, `spicrawl_monitor_create` and `spicrawl_monitor_check` are not read-only, because they start work that spends credits. The cancel tools and `spicrawl_monitor_delete` are destructive. Monitors take no webhook here, so read changes with `spicrawl_monitor_changes` or `spicrawl_monitors_latest_changes`.

`spicrawl_batch_results` fills in the content of a succeeded item that the results page lists without it, which happens while the job is still finishing, from `GET /v1/batch/{id}/tasks/{seq}/content`. It fetches at most 25 items and 2 MiB per page. An item that can't be read yet comes back `unavailable`, and one past the size cap `omitted`.

Every other argument is refused, not dropped. Results keep the content, the site's status and the credits charged; org, key and project ids, proxy details and storage references are left out, and scrape and batch results carry no request ids. Monitor and usage replies keep the times that are the data (when a change was seen, the next check, when the allowance resets).

Installed globally (`npm install -g @spicrawl/mcp`), the command is `spicrawl-mcp` (alias `spicrawl-mcp-server`), with `--http`, `--version` and `--help`.

## FAQ

### Which MCP server scrapes JavaScript sites?
The Spicrawl MCP server does. Call `spicrawl_scrape` with no rendering options: the default `mode: "auto"` starts with a plain fetch and moves up to JavaScript rendering, then a full browser, only when needed, and the page comes back as finished Markdown, text, HTML or JSON. Set `render: true` (1 credit) when a page loads part of its content with scripts, and add `wait_for` with a CSS selector for content that appears late. Spicrawl picks the rendering for each request and bills the tier that served it (`fetch`, `js` or `browser`, reported as `engine` in the JSON result); there is no argument to choose it.

### How do I give Claude web access?
Connect the Spicrawl MCP server to Claude with an API key. In Claude Code:

```bash
claude mcp add --transport http spicrawl https://mcp.spicrawl.com/mcp \
  --header "Authorization: Bearer $SPICRAWL_API_KEY"
```

Claude can then read any URL you give it by calling `spicrawl_scrape`. Spicrawl reads pages by URL; it is not a search engine. For Claude Desktop, see the install answer below.

### Is there a free tier?
Yes. The Free plan is a one-time trial of 1,000 credits; it does not refill. With the default `mode: "auto"`, a fetch costs 1 credit, JavaScript rendering 1 and a full browser 2; a forced `render: true` costs 1 and full-browser features (screenshots, PDFs, `actions`) 8. Failed requests cost 0, and a cache hit is billed at the same price as the fetch that stored it. When your credits run out, calls fail with `ERR::LIMIT::QUOTA_EXCEEDED` until you have a paid plan with credits left. See [Credits](https://docs.spicrawl.com/credits).

### Does it handle bot-protected pages?
Only with your own proxy. Pass it in `proxy` (an `http://` URL; residential proxies work best). When a site answers with a Cloudflare managed challenge, Spicrawl detects it, moves the request to full-browser rendering on the same proxy exit and returns the real page, for 8 credits. If every step is challenged you get `ERR::UPSTREAM::CHALLENGE` and pay 0. Success is likely, not guaranteed, and Spicrawl does not solve CAPTCHAs. On the default shared pool a challenged page returns that error. See [Scrape Cloudflare-protected pages](https://docs.spicrawl.com/guides/cloudflare).

### How do I install it in Cursor or Claude Desktop?
**Cursor:** click **Add to Cursor** above, or add this to `.cursor/mcp.json` and start Cursor with `SPICRAWL_API_KEY` set:

```json
{
  "mcpServers": {
    "spicrawl": {
      "url": "https://mcp.spicrawl.com/mcp",
      "headers": { "Authorization": "Bearer ${env:SPICRAWL_API_KEY}" }
    }
  }
}
```

**Claude Desktop** starts local (stdio) servers only, so run the package. Add this to `claude_desktop_config.json` and restart the app:

```json
{
  "mcpServers": {
    "spicrawl": {
      "command": "npx",
      "args": ["-y", "@spicrawl/mcp"],
      "env": { "SPICRAWL_API_KEY": "spicrawl_live_..." }
    }
  }
}
```

Get a key at [app.spicrawl.com](https://app.spicrawl.com/signup). Steps for Claude Code, VS Code, Windsurf, Gemini CLI and Codex are under [Set up your MCP client](#set-up-your-mcp-client).

### Can it crawl a whole website?
Yes. Call `spicrawl_map` to list its URLs, then `spicrawl_crawl_start` with a small `limit` and a `max_credits` cap, and read the pages with `spicrawl_crawl_pages`. To scrape only some of the URLs, send the ones you picked to `spicrawl_batch_submit`.

## Other questions

### Is there a hosted Spicrawl MCP server?
Yes: `https://mcp.spicrawl.com/mcp`, MCP Streamable HTTP, authenticated with `Authorization: Bearer <API key>`, so there is nothing to install.

### Does it support OAuth?
Not on `/mcp`: it accepts Spicrawl API keys only, so turn OAuth off for it in clients that try it on a `401`. The separate [ChatGPT endpoint](#chatgpt-endpoint-oauth) at `/chatgpt/mcp` takes OAuth access tokens only, when the operator turns it on.

### Should I use the MCP server, the SDK or the CLI?
Use the MCP server when an AI agent should call Spicrawl as tools. Use [`@spicrawl/sdk`](https://github.com/OfficialSpicrawl/sdk) in your own TypeScript or JavaScript code, [`@spicrawl/cli`](https://github.com/OfficialSpicrawl/cli) in a terminal or shell script, and the [REST API](https://docs.spicrawl.com/quickstart) from any other language.

## Troubleshooting

| Symptom | Fix |
|---|---|
| HTTP `401` or "Unauthorized: send your Spicrawl API key" | The header is missing, or the key is malformed, unknown, revoked or expired. Check that the variable is set in the environment the client started from. A gateway that cannot send `Bearer ` can use an `x-api-key` header; a key in the URL is never read. |
| The header contains a literal `${SPICRAWL_API_KEY}` | The client did not expand it. Use `${VAR}` in Claude Code, `${env:VAR}` in Cursor, `${input:id}` in VS Code, `bearer_token_env_var` in Codex. |
| HTTP `503` with `Retry-After` on connect | The server could not reach the API to check your key. Retry; your key is fine. |
| `ERR::AUTH::INSUFFICIENT_SCOPE` from a `spicrawl_usage*` tool | Grant the key the `read` scope in the dashboard. |
| `ERR::LIMIT::QUOTA_EXCEEDED` (HTTP 402) | The monthly credit allowance is used up. Not retryable until it resets. |
| `ERR::UPSTREAM::CHALLENGE` at 0 credits | A plain fetch got a near-empty, script-driven page (a bot challenge stub), so nothing was billed. Retry without `render` (the default `mode: "auto"` climbs past it on its own), or pass your own `proxy`. |
| "Unknown argument" on `spicrawl_scrape` | Use the tool's names: `render`, not `js_render`; `format`, not `response_format`. |
| Tools do not appear | Restart the client, and check the config key (`servers` in VS Code, `mcpServers` elsewhere). |
| `npx` not found (stdio) | Install Node.js 20 or later. |

`curl -i https://mcp.spicrawl.com/mcp` without a key answers `401`: the endpoint is reachable.

## Related packages

- [`@spicrawl/sdk`](https://github.com/OfficialSpicrawl/sdk): the official TypeScript SDK for the Spicrawl API.
- [`@spicrawl/cli`](https://github.com/OfficialSpicrawl/cli): the Spicrawl command-line interface.
- [OfficialSpicrawl/agent-plugins](https://github.com/OfficialSpicrawl/agent-plugins): plugins that bundle this server and the Spicrawl skill for Claude Code, Codex, Cursor, Gemini CLI and more.

## Links

- Documentation: [docs.spicrawl.com/agents/mcp](https://docs.spicrawl.com/agents/mcp)
- Docs for LLMs: [docs.spicrawl.com/llms.txt](https://docs.spicrawl.com/llms.txt)
- Dashboard and API keys: [app.spicrawl.com](https://app.spicrawl.com)
- Issues: [github.com/OfficialSpicrawl/mcp/issues](https://github.com/OfficialSpicrawl/mcp/issues)
- Security: [SECURITY.md](https://github.com/OfficialSpicrawl/mcp/blob/main/SECURITY.md). Never commit an API key; revoke a leaked one at [app.spicrawl.com](https://app.spicrawl.com).

## Publishing to the MCP Registry

[`server.json`](./server.json) lists both the npm/stdio package and the hosted
Streamable HTTP endpoint under `io.github.OfficialSpicrawl/mcp`. API keys are
requested from the person installing the server; no key belongs in the manifest.

The existing `release` workflow publishes to the MCP Registry **after** its npm
job succeeds, on pushes to `main` or manual runs from `main`. Registry authentication
uses GitHub OIDC (`id-token: write`), so it needs no new secret, device login or DNS
record. The npm release keeps using the existing `NPM_TOKEN` secret.

For a release, run `npm version --no-git-tag-version X.Y.Z`, update the changelog,
and submit the changes to `main`. The npm version hook synchronizes both versions
in `server.json`. If you edit `package.json` by hand, run `npm run registry:sync`.
CI checks the manifest against its official `$schema` with Ajv and rejects name
or version drift before npm publication. To run that check locally:

```bash
npm ci
npm run registry:validate
# Offline: pass a downloaded copy of the exact server.json $schema URL.
npm run registry:validate -- /path/to/server.schema.json
```

The registry job checks that the published npm package has the matching `mcpName`
before publishing. An existing registry version is skipped; lookup failures stop
the job. To retry a registry failure or list the already-published current npm
version, run the `release` workflow on `main` again. Use a new version for metadata
changes to an existing listing. The publisher binary is pinned and its download
is checked against the release checksums; update its version in `release.yml`
when upgrading the CLI.

Verify publication at
<https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.OfficialSpicrawl/mcp>.
The workflow must be merged into `OfficialSpicrawl/mcp` before OIDC can publish
that namespace. Fork pull requests validate and test, but never run the registry job.

Official references: [publishing quickstart](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx),
[GitHub Actions](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/github-actions.mdx),
and [remote servers](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/remote-servers.mdx).

## License

[Apache-2.0](https://github.com/OfficialSpicrawl/mcp/blob/main/LICENSE)

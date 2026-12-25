import { z } from "zod";
import { API_ARG_NAMES, EXCLUDE_HIDDEN, loose, run, type RegisterTools } from "./common.js";

export const crawlPath = (id: string) => `/v1/crawl/${encodeURIComponent(id)}`;

/** Appends a query string built from the defined entries of `q`. */
export function withQuery(path: string, q: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
  const s = params.toString();
  return s ? `${path}?${s}` : path;
}

/** A page's content is cut to this many characters, and one result page carries at most CONTENT_BUDGET in all. */
const PAGE_CONTENT_CHARS = 20_000;
const CONTENT_BUDGET = 400_000;

/**
 * Keeps one page of crawl pages readable, the way batch results are: a long `content` is
 * cut to a prefix and marked `content_truncated` (with its full `content_chars`), and once
 * the page's size budget is spent the rest are marked `content_omitted`. Both mean: read
 * that URL with spicrawl_scrape, or ask for a smaller `limit`.
 */
export function shapePages(data: unknown): unknown {
  if (!data || typeof data !== "object" || !Array.isArray((data as { data?: unknown }).data)) return data;
  let budget = CONTENT_BUDGET;
  for (const page of (data as { data: unknown[] }).data) {
    if (!page || typeof page !== "object") continue;
    const p = page as Record<string, unknown>;
    if (typeof p.content !== "string") continue;
    const full = p.content.length;
    if (budget <= 0) {
      delete p.content;
      p.content_omitted = true;
      p.content_chars = full;
      continue;
    }
    const keep = Math.min(full, PAGE_CONTENT_CHARS, budget);
    budget -= keep;
    if (keep < full) {
      p.content = p.content.slice(0, keep);
      p.content_truncated = true;
      p.content_chars = full;
    }
  }
  return data;
}

export const crawlId = z.string().min(1).describe("The crawl id returned by spicrawl_crawl_start or spicrawl_crawls_list.");
const count = (d: string) => z.number().optional().describe(d);

const crawl = loose({
  id: z.string().describe("Crawl id. Pass it as `crawl_id` to the other spicrawl_crawl_* tools."),
  status: z
    .string()
    .describe("running, completed, cancelled or failed. Keep polling while running; stop at any other value. `failed` means no page succeeded (see `error`)."),
  url: z.string().optional().describe("The start URL."),
  created_at: z.string().optional(),
  finished_at: z.string().nullish().describe("Null while the crawl runs."),
  counts: loose({
    discovered: count("Every stored page."),
    queued: count("Waiting or being fetched."),
    done: count("Fetched, with content."),
    failed: count("Could not be fetched."),
    duplicate: count("Fetched, but the content matched a done page."),
    skipped_robots: count("Disallowed by robots.txt."),
    out_of_scope: count("Links skipped by the path or host rules (never stored)."),
    over_budget: count("Left unfetched when max_credits was reached."),
    cancelled: count("Still queued when the crawl was cancelled."),
  })
    .optional()
    .describe("Pages by status."),
  truncated: z.boolean().optional().describe("More pages were found than `limit` allows."),
  credits_used: count("Credits spent on fetched pages so far."),
  error: z.string().nullish().describe("Why the crawl failed or stopped early, for example `robots.txt unreachable`."),
});

export const pageStatus = z.enum(["queued", "fetching", "done", "failed", "duplicate", "skipped_robots", "over_budget", "cancelled"]);

export const MAP_DESCRIPTION =
  "List the URLs of a site without fetching their content (sitemaps plus the start page's links). Answers at once. " +
  "Use it FIRST to see what a site holds, to choose `include_paths` for a crawl, or to pick URLs for `spicrawl_batch_submit`. " +
  "Returns `{ url, links: [{ url, lastmod?, source }], total, truncated, complete, credits_charged }`. " +
  "`source` is `sitemap`, `links` (the start page) or `start` (the start URL, when no sitemap lists it). " +
  "`truncated` means more URLs matched than `limit`; `complete` is false when a sitemap could not be read, the site has none (only one level of links then) or `sitemap` is `skip`. " +
  "Each discovery fetch is billed as an ordinary scrape.";

export const CRAWL_START_DESCRIPTION =
  "Crawl a site in the background and keep every page's content for 72 hours. Returns at once with `{ id, status, url, estimate_credits }`. " +
  "Call `spicrawl_map` first to see the site, and start SMALL: a low `limit` and a `max_credits` cap (a hard cap; queued pages become over_budget). " +
  "Then poll `spicrawl_crawl_status` until status is `completed`, `cancelled` or `failed`, and page through the content with `spicrawl_crawl_pages` " +
  "(pages can be read while it runs). `estimate_credits` is `limit` x the price of one page (2 by default or with `mode: \"auto\"`, otherwise 1), a worst case, not a charge. " +
  "With neither `render` nor `mode`, each page is fetched plainly and rendered only when that is blocked, nearly empty or an empty app shell, billed at the step that returned it (1 or 2 credits); `render: false` keeps the plain fetch at 1. " +
  "Only 2 crawls may run at once (a third is CONFLICT). robots.txt is always honoured. " +
  "For a list of URLs you already have, use `spicrawl_batch_submit` instead.";

export const CRAWL_STATUS_DESCRIPTION =
  "Return one crawl's status, page counts and credits spent. Poll this after `spicrawl_crawl_start` (every few seconds) until status is " +
  "`completed`, `cancelled` or `failed`, then read the content with `spicrawl_crawl_pages`. `failed` with `error` means no page succeeded. A `completed` crawl can also carry `error`, when `max_credits` bought no page. " +
  "Page content is deleted 72 hours after the crawl finishes; the counts stay. NOT_FOUND means no such crawl.";

export const CRAWL_PAGES_DESCRIPTION =
  "Return a page of a crawl's pages in discovery order: `{ data: [{ url, depth, status, reason, target_status, credits, content, metadata, finished_at }], next_cursor }`. " +
  "`content` is present only on `done` pages and only for 72 hours after the crawl finishes. Each page has its `metadata` (`title`, `description`, `lang`, `canonical`). A crawl started with `links` also has `links` (absolute URLs) on each done page. Pass `next_cursor` back as `cursor` until it is null. " +
  "Use `status: \"done\"` to skip failures. A long page's content is cut (`content_truncated`, with the full `content_chars`) and, once a result page's size budget is spent, " +
  "left out (`content_omitted`): use a smaller `limit`, or read that URL with `spicrawl_scrape`. Works while the crawl runs.";

export const CRAWL_CANCEL_DESCRIPTION =
  "Stop a running crawl. Pages still queued become `cancelled` and are not billed; a fetch already under way finishes and is billed. " +
  "Pages already fetched keep their content. Cannot be undone. A crawl that already ended answers CONFLICT and is unchanged. Returns the crawl.";

export const CRAWLS_LIST_DESCRIPTION =
  "List your 20 most recent crawls, newest first, with status and counts but no pages. Not paginated. Use it to find a crawl id again; " +
  "read a crawl's content with `spicrawl_crawl_pages`.";

export const MAP_INPUT = {
  url: z.string().url().describe("The site's start URL (http or https)."),
  limit: z.number().int().min(1).max(10000).optional().describe("Most URLs to return (default 1000, max 10000)."),
  include_paths: z.array(z.string()).optional().describe("Keep only paths matching one of these patterns; `*` matches any characters. The start URL is always kept."),
  exclude_paths: z.array(z.string()).optional().describe("Drop paths matching these patterns. Wins over include_paths."),
  sitemap: z
    .enum(["include", "skip", "only"])
    .optional()
    .describe("`include` (default) reads sitemaps and the start page's links; `skip` reads only links; `only` reads only sitemaps."),
  allow_subdomains: z.boolean().optional().describe("Also keep subdomains of the start host (default false)."),
  render: z.boolean().optional().describe("`js_render` for the start page. Unset: fetched plainly, and rendered only if that is blocked or comes back empty, billed at the step that returned it. true always renders it; false never does."),
};

export const CRAWL_START_INPUT = {
  url: z.string().url().describe("The start URL (http or https)."),
  limit: z.number().int().min(1).describe("Most pages to discover. Required; at most your plan's maximum (100 Free, 1,000 Starter, 10,000 Pro and Enterprise)."),
  max_depth: z.number().int().min(0).max(10).optional().describe("Link hops from the start URL (default 3, max 10). Sitemap URLs count as depth 1."),
  include_paths: z.array(z.string()).optional().describe("Crawl only paths matching these patterns (`*` matches any characters). The start URL is always crawled."),
  exclude_paths: z.array(z.string()).optional().describe("Skip paths matching these patterns. Wins over include_paths."),
  allow_subdomains: z.boolean().optional().describe("Also crawl subdomains of the start host (default false)."),
  sitemap: z
    .enum(["include", "skip", "only"])
    .optional()
    .describe("`include` (default) seeds from sitemaps and follows links; `skip` ignores sitemaps; `only` crawls the sitemap URLs and follows no links."),
  ignore_query_params: z.boolean().optional().describe("Treat URLs that differ only in the query string as one page (default false)."),
  max_credits: z.number().int().min(1).optional().describe("Hard cap on credits the crawl may spend (unset: no cap). Set it."),
  format: z.enum(["markdown", "html", "text", "json"]).optional().describe("Content format of every page (`response_format`, default markdown)."),
  links: z.boolean().optional().describe("Also return each done page's links: `links` on the page, absolute URLs."),
  main_content_only: z.boolean().optional().describe("Strip each page to its main article."),
  render: z.boolean().optional().describe("`js_render` for each page. Unset (with no `mode`): rendered only when the plain fetch is blocked, nearly empty or an empty app shell (1 or 2 credits). true always renders; false keeps the plain fetch (1 credit)."),
  mode: z.string().optional().describe("Same as `mode` on spicrawl_scrape."),
  exclude_hidden: z.boolean().optional().describe(EXCLUDE_HIDDEN),
  wait_for: z.string().optional().describe("CSS selector to wait for before capturing each page."),
  timeout: z.number().int().min(0).optional().describe("Milliseconds the `wait_for` wait may take (sent as `wait_for_timeout`); not a limit on the whole fetch."),
};

export const CRAWL_PAGES_INPUT = {
  crawl_id: crawlId,
  status: pageStatus.optional().describe("Only pages in this status."),
  limit: z.number().int().min(1).max(200).optional().describe("Pages per call (default 50, max 200)."),
  cursor: z.string().optional().describe("`next_cursor` from a previous call, verbatim."),
};

/** The POST /v1/map body for a spicrawl_map call. */
export function mapBody({ render, ...rest }: { render?: boolean; [k: string]: unknown }): Record<string, unknown> {
  const body: Record<string, unknown> = { ...rest };
  if (render !== undefined) body.js_render = render;
  return body;
}

/** The POST /v1/crawl body for a spicrawl_crawl_start call: the page options nest under `scrape_options` with their API names. */
export function crawlStartBody({ format, links, main_content_only, exclude_hidden, render, mode, wait_for, timeout, ...rest }: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = { ...rest };
  const opts: Record<string, unknown> = {};
  if (format !== undefined) opts.response_format = format;
  if (links !== undefined) opts.links = links;
  if (main_content_only !== undefined) opts.main_content_only = main_content_only;
  if (exclude_hidden !== undefined) opts.exclude_hidden = exclude_hidden;
  if (render !== undefined) opts.js_render = render;
  if (mode !== undefined) opts.mode = mode;
  if (wait_for !== undefined) opts.wait_for = wait_for;
  if (timeout !== undefined) opts.timeout = timeout;
  if (Object.keys(opts).length) body.scrape_options = opts;
  return body;
}

export const registerCrawlTools: RegisterTools = (server, client) => {
  // spicrawl_map — POST /v1/map
  server.registerTool(
    "spicrawl_map",
    {
      title: "Map a site's URLs",
      description: MAP_DESCRIPTION,
      inputSchema: MAP_INPUT,
      outputSchema: loose({
        url: z.string().describe("The start URL, normalised."),
        links: z
          .array(
            loose({
              url: z.string(),
              lastmod: z.string().optional().describe("The sitemap's lastmod, when it has one."),
              source: z.string().optional().describe("sitemap, links or start."),
            }),
          )
          .describe("The start URL first, then every kept URL."),
        total: count("Entries in `links`."),
        truncated: z.boolean().optional().describe("More URLs matched than `limit`."),
        complete: z.boolean().optional().describe("Every sitemap was read; false when one failed or the site has none."),
        credits_charged: count("Credits the discovery fetches cost."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => run(() => client.request("POST", "/v1/map", mapBody(input)), undefined, API_ARG_NAMES),
  );

  // spicrawl_crawl_start — POST /v1/crawl
  server.registerTool(
    "spicrawl_crawl_start",
    {
      title: "Start a site crawl",
      description: CRAWL_START_DESCRIPTION,
      inputSchema: CRAWL_START_INPUT,
      outputSchema: loose({
        id: z.string().describe("Pass it as `crawl_id` to the other spicrawl_crawl_* tools."),
        status: z.string().optional().describe("running."),
        url: z.string().optional(),
        estimate_credits: count("Upper bound on the cost: limit x the price of one page."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => run(() => client.request("POST", "/v1/crawl", crawlStartBody(input)), undefined, API_ARG_NAMES),
  );

  // spicrawl_crawl_status — GET /v1/crawl/{id}
  server.registerTool(
    "spicrawl_crawl_status",
    {
      title: "Check a crawl's status",
      description: CRAWL_STATUS_DESCRIPTION,
      inputSchema: { crawl_id: crawlId },
      outputSchema: crawl,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ crawl_id }) => run(() => client.request("GET", crawlPath(crawl_id)), undefined, API_ARG_NAMES),
  );

  // spicrawl_crawl_pages — GET /v1/crawl/{id}/pages
  server.registerTool(
    "spicrawl_crawl_pages",
    {
      title: "Read a crawl's pages",
      description: CRAWL_PAGES_DESCRIPTION,
      inputSchema: CRAWL_PAGES_INPUT,
      outputSchema: loose({
        data: z
          .array(
            loose({
              url: z.string(),
              depth: count("Link hops from the start URL."),
              status: z.string().optional().describe(pageStatus.options.join(", ") + "."),
              reason: z.string().nullish().describe("Why the page is failed or skipped."),
              target_status: z.number().nullish().describe("The site's HTTP status."),
              credits: count("Credits this page cost."),
              content: z.string().optional().describe("The page in the crawl's format; only on done pages. A prefix when content_truncated."),
              content_truncated: z.boolean().optional().describe("`content` is only a prefix of content_chars characters."),
              content_omitted: z.boolean().optional().describe("No content was included because this result page's size budget was spent."),
              content_chars: count("Full length of the content in characters, when truncated or omitted."),
              links: z.array(z.string()).optional().describe("Absolute URLs found on the page; only when the crawl was started with `links`."),
              metadata: z.record(z.unknown()).optional().describe("Page metadata: `title`, `description`, `lang` and `canonical` when the page has them. `content_truncated` is true when the API capped the content at 1 MiB."),
              finished_at: z.string().nullish(),
            }),
          )
          .describe("The crawl's pages."),
        next_cursor: z.string().nullish().describe("Pass back as `cursor` for the next page; null on the last page."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ crawl_id, status, limit, cursor }) =>
      run(async () => shapePages(await client.request("GET", withQuery(`${crawlPath(crawl_id)}/pages`, { status, limit, cursor }))), undefined, API_ARG_NAMES),
  );

  // spicrawl_crawl_cancel — POST /v1/crawl/{id}/cancel
  server.registerTool(
    "spicrawl_crawl_cancel",
    {
      title: "Cancel a crawl",
      description: CRAWL_CANCEL_DESCRIPTION,
      inputSchema: { crawl_id: crawlId },
      outputSchema: crawl,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ crawl_id }) => run(() => client.request("POST", `${crawlPath(crawl_id)}/cancel`), undefined, API_ARG_NAMES),
  );

  // spicrawl_crawls_list — GET /v1/crawl
  server.registerTool(
    "spicrawl_crawls_list",
    {
      title: "List recent crawls",
      description: CRAWLS_LIST_DESCRIPTION,
      inputSchema: {},
      outputSchema: loose({ data: z.array(crawl).describe("Crawls, newest first (empty when there are none).") }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => run(() => client.request("GET", "/v1/crawl"), undefined, API_ARG_NAMES),
  );
};

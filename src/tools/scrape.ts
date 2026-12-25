import { z } from "zod";
import { API_ARG_NAMES, COMING_SOON, EXCLUDE_HIDDEN, PAGE_WARNINGS, availableOnly, loose, run, type RegisterTools } from "./common.js";
import { attachScreenshots } from "./screenshots.js";
import { attachPdf } from "./pdf.js";
import { ActionsSchema, toApiActions } from "./actions.js";

export const registerScrapeTools: RegisterTools = (server, client, { hideUnavailable }) => {
// ---------------------------------------------------------------------------
// spicrawl_scrape — retrieve, render, and extract one URL
// ---------------------------------------------------------------------------

const ScrapeInput = {
  url: z.string().url().describe("The absolute URL to retrieve."),
  render: z
    .boolean()
    .optional()
    .describe(
      "Leave this out for normal pages and for blocked pages: the platform climbs by itself (`mode=auto`: a plain fetch, then JavaScript rendering, then a full browser, only when the plain fetch is blocked or an empty script shell) and bills only the step that returned the page. " +
        "Set `true` when a page loads part of its content with scripts, or when you need `wait_for`: it forces JavaScript rendering (1 credit) and does not climb further on a bot check. `false` forces a plain fetch with no escalation.",
    ),
  format: z
    .enum(["markdown", "text", "html", "json", "pdf"])
    .optional()
    .describe(
      "Output format. 'markdown' (default for a page) is best for feeding to an LLM; with a `body` the default is 'html', the raw response, because API answers are usually JSON. 'html' returns the raw document; " +
        "'json' returns the main content as markdown in `content` plus `sections` ([{level, heading, text}], split on headings); " +
        "'pdf' prints the page in a full browser (routed there for you) and returns the file as a resource content block.",
    ),
  main_content_only: z
    .boolean()
    .optional()
    .describe(
      "Strip the page to its main article, dropping nav/footer/aside. Defaults on for markdown and json.",
    ),
  include_tags: z
    .array(z.string())
    .optional()
    .describe("CSS selectors to KEEP (everything else is dropped)."),
  exclude_tags: z
    .array(z.string())
    .optional()
    .describe("CSS selectors to remove (e.g. ['nav','.ad','#cookie'])."),
  exclude_hidden: z.boolean().optional().describe(EXCLUDE_HIDDEN),
  solve_captcha: z
    .boolean()
    .optional()
    .describe("Solve captcha widgets embedded in the page before `actions` run. Uses full-browser rendering and costs as such, plus 5 credits for a solve. Turns off `mode=auto`."),
  links: z
    .boolean()
    .default(false)
    .describe("Also return the page's discovered links as an absolute, de-duplicated list."),
  extract: z
    .record(z.any())
    .optional()
    .describe(
      'Selector-based extraction: a map of field -> CSS/XPath selector, e.g. {"title":"h1","price":".amount"}. Returns structured `data`. ' +
        'A trailing `[]` returns every match as an array, e.g. {"titles":".titleline > a[]","links":"a[]@href"}; without it only the first match is returned. ' +
        'The full form {"selector":"...","kind":"list"} also works. Precise and cheap when you know the page structure.',
    ),
  ai_extract: z
    .object({
      prompt: z.string().optional().describe("Describe the data to pull, in plain language."),
      schema: z.record(z.any()).optional().describe("Optional JSON schema for typed output."),
    })
    .strict() // closed set: an unknown key here is refused, like a top-level one
    .optional()
    .describe(
      COMING_SOON +
        "Model-driven extraction: describe what you want and let a model find it, no selectors. Refused with ERR::INTERNAL::UNAVAILABLE until it launches; use `extract` or `autoparse`.",
    ),
  screenshot: z.boolean().default(false).describe("Capture a screenshot. Turns on `render`, since a screenshot needs a browser."),
  impersonate: z
    .boolean()
    .optional()
    .describe(
      "Fetch tier only: present a real browser's TLS/JA3 + HTTP/2 fingerprint to clear passive bot gates. On by default; set false to send a plain client handshake.",
    ),
  premium_proxy: z
    .boolean()
    .default(false)
    .describe(COMING_SOON + "Use a residential exit from Spicrawl's managed pool instead of datacenter. Until then, pass your own `proxy`."),
  proxy_country: z
    .string()
    .length(2)
    .optional()
    .describe(COMING_SOON + "ISO-3166 alpha-2 country for a managed-pool exit, lowercase (e.g. 'us', 'de')."),
  proxy: z
    .string()
    .optional()
    .describe("Your own proxy URL to egress through. Takes precedence over the pool; no surcharge."),
  cache: z
    .boolean()
    .optional()
    .describe("Serve a recent cached result if fresh (on by default). A hit is billed at the same price as the fetch that stored it: the cache saves time, not credits. Set false only when you need live data."),
  cache_ttl: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Max age in seconds of a cached copy to accept (0 forces a fresh fetch; capped at 48h). Freshness only: a hit is billed like a fetch."),
  wait: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Milliseconds to wait after load before capturing (render only)."),
  scroll_pages: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe(
      "Before capture, scroll to the bottom up to this many times, stopping once the page stops growing: loads infinite-scroll feeds, search results and timelines. Needs full-browser rendering and costs as such (like `actions`). Default 0 (off); typical value 3-10.",
    ),
  // --- The rest of POST /v1/scrape, under the API's own names (passed through).
  mode: z.enum(["auto"]).optional().describe("Routing mode. `auto` is the default when you set none of `render`, `stealth`, `body`, `session_id` or a non-read `method`: no need to set it. The platform climbs fetch -> JavaScript rendering -> full browser only when the plain fetch is blocked or an empty script shell, billing only the rung that worked (1, 1, 2 credits). A page that returns some content but builds the rest with scripts needs `render: true`. Cannot be combined with `render` or `stealth`."),
  stealth: z.boolean().optional().describe(COMING_SOON + "Stealth mode: render in a full browser hardened against bot detection. Default false."),
  method: z
    .string()
    .optional()
    .describe(
      "HTTP method sent to the target: GET (default), HEAD, OPTIONS, or POST, PUT, PATCH, DELETE with `body`. Anything but GET, HEAD or OPTIONS can change state on the target site: use it only when the user asks.",
    ),
  custom_headers: z
    .record(z.string())
    .optional()
    .describe("Extra request headers sent to the target, e.g. {\"Accept-Language\":\"de\"}. With a string `body`, set Content-Type here."),
  body: z
    .union([z.record(z.any()), z.array(z.any()), z.string()])
    .optional()
    .describe(
      "Request body for a POST, PUT, PATCH or DELETE `method`, over a plain fetch (no render, actions or screenshots). " +
        "Use it to call a site's JSON or GraphQL API, submit a POST search form, or reach a JSON-RPC/MCP endpoint. " +
        "An object or array is sent as JSON; a string is sent as-is. Up to 64 KB. The workspace must have it enabled. " +
        "With a `body` and no `format`, the response comes back raw (format html), since API answers are usually JSON.",
    ),
  session_id: z
    .string()
    .optional()
    .describe("Run inside a session from spicrawl_session_create: same exit IP and browser state (cookies, localStorage) across calls."),
  sticky_key: z.string().optional().describe(COMING_SOON + "Reuse the same managed-pool exit for every request carrying this key, without a session."),
  proxy_verify: z.boolean().optional().describe("Verify `proxy` is reachable before using it."),
  wait_for: z.string().optional().describe("CSS selector to wait for before capturing (render only)."),
  wait_for_timeout: z.number().int().min(0).optional().describe("Max milliseconds to wait for `wait_for`."),
  block_resources: z
    .array(z.string())
    .optional()
    .describe("Resource types the browser should not load, e.g. [\"fonts\",\"media\",\"images\"] (render only). Faster and cheaper."),
  actions: ActionsSchema.optional(),
  screenshot_fullpage: z.boolean().optional().describe("Capture the whole page, not just the viewport."),
  screenshot_selector: z.string().optional().describe("Capture only the element matching this CSS selector."),
  screenshot_format: z.string().optional().describe("Screenshot image format."),
  screenshot_quality: z.number().int().min(1).max(100).optional().describe("Screenshot quality 1-100 (lossy formats)."),
  autoparse: z
    .boolean()
    .optional()
    .describe("Return the structured data the page publishes about itself (JSON-LD, OpenGraph, Twitter Card, microdata). No selectors; survives redesigns."),
  extract_preset: z.string().optional().describe(COMING_SOON + "A named extraction preset instead of an inline `extract` map; any value fails today. Put the rules in `extract`."),
  network_capture: z
    .object({
      urls: z.array(z.string()).optional().describe("URL patterns of the page's own requests to record."),
      resource_types: z.array(z.string()).optional().describe("Resource types to record, e.g. [\"xhr\",\"fetch\"]."),
      include_bodies: z.boolean().optional().describe("Include response bodies."),
      max_body_bytes: z.number().int().optional().describe("Per-response body cap."),
      max_responses: z.number().int().optional().describe("Cap on recorded responses."),
    })
    .strict() // closed set: an unknown key here is refused, like a top-level one
    .optional()
    .describe("Record the API responses the PAGE fetched while rendering — often cleaner JSON than the DOM. Render only."),
  parse_pdf: z.boolean().optional().describe("Turn a PDF target into text/markdown (default true). false refuses PDFs."),
  max_cost: z.number().int().min(0).optional().describe("Refuse (rather than run) a request that would cost more than this many credits."),
  original_status: z.boolean().optional().describe("Return the target's own HTTP status instead of 200 for a successful scrape."),
  allowed_status_codes: z
    .array(z.number().int())
    .optional()
    .describe("Target statuses to treat as success instead of an error (e.g. [404] to capture a not-found page)."),
};

// What spicrawl_scrape returns (ScrapeEnvelope in the API's OpenAPI). Every field is
// optional and the object is open: a markdown/text/html scrape is just `{ content }`, a
// PDF carries `pdf` instead of `content`, and a result the schema rejected would be
// reported as a tool error AFTER the credits were charged, so nothing here is strict.
const ScrapeOutput = loose({
  sections: z
    .array(loose({ level: z.number().optional(), heading: z.string().optional(), text: z.string().optional() }))
    .nullish()
    .describe("With format=json: the main-content markdown split at its headings."),
  content: z.string().optional().describe("The page in the requested format (markdown, text or html); absent for a PDF."),
  url: z.string().optional().describe("The requested URL."),
  final_url: z.string().optional().describe("URL after redirects; may be empty."),
  status: z.number().optional().describe("The target site's HTTP status (not this call's). Anything but 200/404/410 is charged 0."),
  credits: z.number().optional().describe("Credits charged for this call."),
  engine: z.string().optional().describe("Rendering tier that produced the page: fetch, js or browser."),
  proxy_source: z.string().optional().describe("Whose exit carried the request: pool, custom or direct."),
  truncated: z.boolean().optional().describe("The target body exceeded the size cap and was cut."),
  headers: z.record(z.string()).nullish().describe("The target's response headers."),
  warnings: z.array(z.string()).nullish().describe("Advisories about the call, e.g. an ignored option."),
  notes: z.array(z.string()).nullish().describe("Advice on this call: why a page was refused or came back empty, and what to change. Also sent as the X-Note header."),
  data: z.record(z.unknown()).nullish().describe("Output of `extract` or `autoparse`."),
  empty_fields: z.array(z.string()).nullish().describe("`extract` rules that matched nothing: usually a broken selector."),
  links: z.array(z.string()).nullish().describe("The page's links, absolute and de-duplicated, when `links` was set."),
  screenshots: z
    .array(loose({
      label: z.string().optional(),
      format: z.string().optional(),
      size_bytes: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      attached_as: z.string().optional().describe("Which image content block holds this screenshot."),
      not_attached: z.string().optional().describe("Why the image is not attached, and how to get it."),
    }))
    .nullish()
    .describe("Metadata of each screenshot; the images are separate image content blocks."),
  network: z.array(z.record(z.unknown())).nullish().describe("Responses the page fetched, when `network_capture` was set."),
  pdf: loose({
    content_type: z.string().optional(),
    size_bytes: z.number().optional(),
    attached_as: z.string().optional().describe("Which resource content block holds the PDF."),
    not_attached: z.string().optional().describe("Why the PDF is not attached, and how to get it."),
  }).optional().describe("Present for format=pdf: the file itself is a resource content block."),
  diagnostics: z.record(z.unknown()).nullish().describe("Which rendering tiers were tried, after an escalation."),
});

/** Arguments passed to the API unchanged: the tool uses the REST name. */
const PASSTHROUGH = [
  "mode", "stealth", "method", "custom_headers", "body", "session_id", "sticky_key",
  "proxy_verify", "wait_for", "wait_for_timeout", "block_resources", "screenshot_fullpage",
  "screenshot_selector", "screenshot_format", "screenshot_quality", "autoparse", "extract_preset",
  "network_capture", "parse_pdf", "max_cost", "original_status", "allowed_status_codes", "scroll_pages",
  "exclude_hidden", "solve_captcha",
] as const;

// What the description says about the one argument that only exists while it is not hidden.
const aiExtractNote = hideUnavailable ? "" : " (a natural-language `ai_extract` is coming soon)";
const aiExtractKey = hideUnavailable ? "" : "`ai_extract`, ";

server.registerTool(
  "spicrawl_scrape",
  {
    title: "Scrape a URL",
    description:
      "Retrieve a web page and return its content as markdown (default), text, HTML, a JSON envelope, or a printed PDF. " +
      "Handles the fetch vs. browser decision, charset decoding, and PDF-to-text for you. " +
      "By default it runs `mode=auto`: a plain fetch first, then JavaScript rendering, then a full browser when the site blocks the request or returns an empty script page, billing only the step that returned the page. " +
      "Leave `render` unset for normal and blocked pages: auto climbs by itself. Set `render: true` (1 credit) when a page loads part of its content with scripts, or when you need `wait_for`; it forces JavaScript rendering with no climbing on a bot check. " +
      "A page that already has text and adds more by script is returned as fetched: pass `render: true` to get the rest. " +
      "A `body`, a `session_id`, `stealth`, `solve_captcha`, `render` or a POST/PUT/PATCH/DELETE `method` runs as you set it, without auto. " +
      "Do not scrape Spicrawl's own API (for example /v1/jobs/search) with this tool: use the dedicated tool for that API where this server offers one. " +
      `Optionally extract structured data with CSS selectors (\`extract\`) or \`autoparse\`${aiExtractNote}, ` +
      "return discovered `links`, take a `screenshot`, or scope the DOM with `include_tags`/`exclude_tags`. " +
      "Each successful call is billed in credits (a failure costs 0). " +
      "Results are cached by default, and a cache hit is billed like the fetch that stored it (the cache saves time, not credits); set `cache=false` for time-sensitive pages. " +
      "With the defaults it only reads the page. A `method` other than GET, HEAD or OPTIONS, and the `actions` that click, fill or run scripts on the page, " +
      "can change state on the target site: set them only when the user asks for that. " +
      "`body` sends a request body with POST, PUT, PATCH or DELETE over a plain fetch; the workspace must have it enabled. " +
      "For markdown, text and HTML it returns `{ content }`. With `format: \"json\"`, or when " +
      `\`extract\`, ${aiExtractKey}\`autoparse\`, \`links\`, \`screenshot\` or \`network_capture\` is set, it returns the JSON envelope: ` +
      "`content`, the site's `status`, `credits`, `engine` (the rendering tier: `fetch`, `js` or `browser`), `warnings` and `data` for extraction. " +
      "Screenshots come back as image content blocks; each `screenshots` entry in the JSON keeps its metadata and says which block holds it. " +
      "A PDF comes back as a resource content block, with its size, the rendering tier and the credits in the JSON. " +
      PAGE_WARNINGS,
    inputSchema: availableOnly(ScrapeInput, hideUnavailable),
    outputSchema: ScrapeOutput,
    // Not read-only, whatever the default call does: `method` accepts POST/PUT/PATCH/DELETE
    // and `actions` can click, fill and run scripts on the target page, so a call can submit
    // a form or write to a third-party site (a write-style outbound action). Not marked
    // destructive: a plain call is additive. Open-world: any public URL.
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  async (input) => {
    // A body usually calls a JSON API, which cannot be rendered as markdown: default to the raw response.
    const format = input.format ?? (input.body !== undefined ? "html" : "markdown");
    const params: Record<string, unknown> = { url: input.url, response_format: format };
    // A screenshot needs a browser, so it turns rendering on rather than failing with INCOMPATIBLE_FLAGS.
    if (input.render || input.screenshot) params.js_render = true;
    // The API splits the markdown into `sections` only when asked to.
    if (format === "json") params.sections = true;
    // Default to mode=auto: a hand-picked plain fetch or js_render gets blocked by bot checks that the
    // escalating ladder clears, and auto bills only the rung that served. The API refuses mode=auto with
    // js_render/stealth; a body is a plain fetch, a session keeps its own rendering and a write method is
    // not escalated, so any of those (or an explicit render:false) keeps the caller's choice.
    const readOnly = !input.method || ["GET", "HEAD", "OPTIONS"].includes(input.method.toUpperCase());
    if (input.mode === undefined && input.render === undefined && !input.screenshot && !input.stealth && !input.solve_captcha &&
        input.body === undefined && !input.session_id && readOnly) params.mode = "auto";
    if (input.main_content_only !== undefined) params.main_content_only = input.main_content_only;
    if (input.include_tags?.length) params.include_tags = input.include_tags;
    if (input.exclude_tags?.length) params.exclude_tags = input.exclude_tags;
    if (input.links) params.links = true;
    if (input.extract) params.extract = input.extract;
    if (input.ai_extract) params.ai_extract = input.ai_extract;
    if (input.screenshot) params.screenshot = true;
    if (input.impersonate !== undefined) params.impersonate = input.impersonate;
    if (input.premium_proxy) params.premium_proxy = true;
    if (input.proxy_country) params.proxy_country = input.proxy_country;
    if (input.proxy) params.proxy = input.proxy;
    if (input.cache !== undefined) params.cache = input.cache;
    if (input.cache_ttl !== undefined) params.cache_ttl = input.cache_ttl;
    if (input.wait !== undefined) params.wait = input.wait;
    if (input.actions?.length) params.actions = toApiActions(input.actions);
    for (const k of PASSTHROUGH) {
      const v = (input as Record<string, unknown>)[k];
      if (v !== undefined) params[k] = v;
    }
    // Screenshots become image blocks and a PDF a resource block, in that order.
    const attach = (data: unknown) => {
      const shots = attachScreenshots(data);
      const pdf = attachPdf(shots.data, input.url, shots.blocks.length);
      return { data: pdf.data, blocks: [...shots.blocks, ...pdf.blocks] };
    };
    return run(() => client.scrape(params), attach, API_ARG_NAMES);
  },
);
};

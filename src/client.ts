/**
 * Thin client over the Spicrawl REST API.
 *
 * Every MCP tool ultimately calls one of these methods. The client owns three
 * things the tools should not each re-implement: authentication (the caller's
 * API key as a bearer token), the base URL, and turning the platform's RFC 7807
 * problem envelope into an actionable Error the agent can act on rather than a
 * bare HTTP status.
 */

import { createRequire } from "node:module";

/**
 * This package's version, read from package.json so the User-Agent, the MCP
 * server's advertised version and the published package cannot drift. The
 * path is relative to the compiled file (dist/client.js), and package.json
 * ships with every npm package regardless of `files`.
 */
export const PACKAGE_VERSION: string = (
  createRequire(import.meta.url)("../package.json") as { version: string }
).version;

/**
 * Sent on every API call. The API classifies the client surface from it
 * (cli / mcp / sdk / other) and records it on each request-log row, so MCP
 * traffic is countable. The product token must stay `spicrawl-mcp/`.
 */
export const USER_AGENT = `spicrawl-mcp/${PACKAGE_VERSION}`;

/** The public Spicrawl API; set SPICRAWL_BASE_URL for a self-hosted or local stack. */
const DEFAULT_BASE_URL = "https://api.spicrawl.com";
const DEFAULT_TIMEOUT_MS = 120_000;
/**
 * Where the public docs live when nothing in the environment says otherwise:
 * the root of their own host. llms.txt and the API's error doc_url links point
 * here, and spicrawl_docs_read only reads URLs on the docs origin.
 */
const DEFAULT_DOCS_URL = "https://docs.spicrawl.com";

const trimURL = (s: string | undefined) => (s ?? "").trim().replace(/\/+$/, "");
/**
 * The hosted docs site is never an API: a public base pointed at it would hand out
 * browser links that answer 404, so the public API is used instead.
 */
const apiBase = (base: string) =>
  URL.canParse(base) && new URL(base).host === new URL(DEFAULT_DOCS_URL).host ? DEFAULT_BASE_URL : base;
/** An origin that serves the docs under /docs (a self-hosted API, the legacy SPICRAWL_DOCS_HOST). */
const underDocs = (origin: string) => (origin.endsWith("/docs") ? origin : `${origin}/docs`);

/**
 * The docs base URL from the environment, no trailing slash; page paths are
 * appended to it directly (`<base>/errors`, `<base>/llms.txt`):
 *
 *   1. SPICRAWL_DOCS_URL, the full base (`https://docs.spicrawl.com`, or
 *      `http://host:8080/docs` on a self-hosted deployment);
 *   2. SPICRAWL_DOCS_HOST + `/docs`, the legacy origin-only setting, which keeps
 *      its old meaning so an existing env file does not silently change;
 *   3. a self-hosted API (SPICRAWL_PUBLIC_BASE_URL, else SPICRAWL_BASE_URL) +
 *      `/docs`, where every deployment serves its own docs;
 *   4. https://docs.spicrawl.com, also when that API is the public one.
 *
 * Read from the raw environment, not the client's baseURL, so a stdio server
 * with no base URL set points at the public docs rather than localhost.
 */
export function docsBaseFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const url = trimURL(env.SPICRAWL_DOCS_URL);
  if (url) return url;
  const host = trimURL(env.SPICRAWL_DOCS_HOST);
  if (host) return underDocs(host);
  const api = trimURL(env.SPICRAWL_PUBLIC_BASE_URL || env.SPICRAWL_BASE_URL);
  if (api && api.toLowerCase() !== DEFAULT_BASE_URL) return underDocs(api);
  return DEFAULT_DOCS_URL;
}

/**
 * Marks the `{ content }` wrapper of a non-JSON body (markdown, text, html), so a tool
 * can tell it from a JSON object. A symbol: JSON.stringify and Object.keys skip it, so
 * it never reaches a tool result.
 */
export const TEXT_BODY = Symbol("textBody");

/**
 * The X-Note header as one note. fetch exposes only the joined value, so a repeated
 * header (`", "`-joined) cannot be split again without breaking sentences that contain
 * commas; it stays one string.
 */
function headerNotes(headers: Headers): string[] {
  const note = headers.get("x-note");
  return note ? [note] : [];
}

/**
 * The `X-Spicrawl-Notice` header: one line about the caller's own account. It is treated as
 * untrusted text: terminal escapes and anything but printable ASCII are dropped, and it is
 * cut at 300 characters. "" means there is nothing to show.
 */
export function cleanNotice(raw: string | null): string {
  return (raw ?? "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .slice(0, 300)
    .trim();
}

/** The RFC 7807 problem shape every Spicrawl error uses. */
interface Problem {
  code?: string;
  title?: string;
  detail?: string;
  status?: number;
  retryable?: boolean;
  target_status?: number | null;
  doc_url?: string;
  /** The request id of the failed call; error bodies always carry it. */
  request_id?: string;
  /** Present when the failure is one a report to Spicrawl can fix (see spicrawl_feedback). */
  feedback_url?: string;
  /** Advice on why the request failed and what to change (string array). */
  notes?: string[];
  /** The caller's request corrected (method added, a browser flag removed, `headers` renamed). Resendable as is. */
  fix?: unknown;
  diagnostics?: { hint?: string };
}

/** A failed request, carrying the platform's own error code and guidance. */
export class ILayerError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly docUrl?: string;
  /** The failed call's request id: the body's `request_id`, else the X-Request-Id header. */
  readonly requestId?: string;
  /** Set when the failure is reportable with spicrawl_feedback. */
  readonly feedbackUrl?: string;
  /** Advice from the API about this failure (the body's `notes`, else X-Note). */
  readonly notes: string[];
  /** `diagnostics.hint`, the API's one-line advice on what to change. */
  readonly hint?: string;
  /** The API's corrected request, when it can say one (the body's `fix`). */
  readonly fix?: unknown;

  constructor(status: number, problem: Problem, fallback: string, headerRequestId?: string, reportable = false) {
    const detail = problem.detail || problem.title || fallback;
    super(detail);
    this.name = "ILayerError";
    this.code = problem.code || `HTTP_${status}`;
    this.status = problem.status ?? status;
    this.retryable = problem.retryable ?? status >= 500;
    this.docUrl = problem.doc_url;
    this.requestId = problem.request_id || headerRequestId || undefined;
    this.feedbackUrl = reportable ? problem.feedback_url || undefined : undefined;
    this.notes = Array.isArray(problem.notes) ? problem.notes.filter((n) => typeof n === "string") : [];
    this.hint = problem.diagnostics?.hint || undefined;
    this.fix = problem.fix ?? undefined;
  }
}

export interface ClientConfig {
  baseURL?: string;
  /**
   * The API base URL as the MCP's USERS reach it, for URLs handed back to them
   * (the browser tool's CDP URL). Differs from baseURL when the MCP talks to
   * the API over loopback. Defaults to baseURL.
   */
  publicBaseURL?: string;
  apiKey: string;
  timeoutMs?: number;
  /**
   * The public docs base (`https://docs.spicrawl.com`, `http://host:8080/docs`)
   * the docs tools read from. Defaults to docsBaseFromEnv(). The API key is
   * never sent there.
   */
  docsBaseURL?: string;
  /** X-Forwarded-For for every API call: the hosted server's caller (forwardedFor in httputil.ts). */
  forwardedFor?: string;
}

/** Per-call options for {@link ILayerClient.request}. */
export interface RequestOptions {
  /** Called with the response headers before the body is read (a raw scrape's status and credits travel there). */
  onHeaders?: (headers: Headers) => void;
  /** Overrides the client's timeout for this call (the session's key check asks within 5 s). */
  timeoutMs?: number;
  /**
   * A scrape whose reply is the page itself (markdown, text, html): a completed scrape's body is
   * never parsed, so a JSON page is content, not the API envelope. A platform problem still is.
   */
  rawContent?: boolean;
}

export class ILayerClient {
  readonly baseURL: string;
  /** Base URL for URLs returned to the caller; never used for upstream calls. */
  readonly publicBaseURL: string;
  /** The caller's key. Read by tools that hand out URLs carrying it (browser). */
  readonly apiKey: string;
  /** Public docs base, e.g. https://docs.spicrawl.com; no trailing slash. */
  readonly docsBaseURL: string;
  private readonly timeoutMs: number;
  private readonly forwardedFor?: string;
  /**
   * Set by the server that registered spicrawl_feedback (registerFeedbackTools). Only then
   * does a failure carry feedbackUrl, so a surface without the tool never tells an agent to call it.
   */
  feedbackTools = false;
  private readonly seenNotices = new Set<string>();
  private notice = "";

  constructor(config: ClientConfig) {
    if (!config.apiKey) {
      throw new Error(
        "SPICRAWL_API_KEY is required. Set it to an Spicrawl API key (spicrawl_live_...) in the MCP server's environment.",
      );
    }
    this.baseURL = (config.baseURL || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.publicBaseURL = apiBase((config.publicBaseURL || this.baseURL).replace(/\/+$/, ""));
    this.apiKey = config.apiKey;
    this.docsBaseURL = (config.docsBaseURL || docsBaseFromEnv()).replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.forwardedFor = config.forwardedFor;
  }

  /**
   * The account notice of an earlier answer, unless its kind was already returned: texts that
   * differ only in their numbers (a running count) are one kind.
   */
  takeNotice(): string | undefined {
    const notice = this.notice;
    this.notice = "";
    const kind = notice.replace(/\d[\d,]*/g, "#");
    if (!notice || this.seenNotices.has(kind)) return undefined;
    this.seenNotices.add(kind);
    return notice;
  }

  /** POST /v1/scrape — retrieve, render, and extract one URL. */
  async scrape(params: Record<string, unknown>): Promise<unknown> {
    return this.request("POST", "/v1/scrape", params, { rawContent: scrapeIsRaw(params) });
  }

  /** Any REST call. Tools for newer endpoints use this directly. */
  async request(
    method: string,
    path: string,
    body?: Record<string, unknown>,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseURL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(this.forwardedFor ? { "X-Forwarded-For": this.forwardedFor } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          `Request to ${path} timed out after ${timeoutMs} ms. A render or batch may need a longer timeout, or the API at ${this.baseURL} is unreachable.`,
        );
      }
      throw new Error(
        `Could not reach the Spicrawl API at ${this.baseURL}${path}: ${
          err instanceof Error ? err.message : String(err)
        }. Check SPICRAWL_BASE_URL and that the server is running.`,
      );
    } finally {
      clearTimeout(timer);
    }
    // Kept until a tool result takes it, so it travels beside the result and never inside it.
    this.notice = cleanNotice(response.headers.get("x-spicrawl-notice")) || this.notice;
    options.onHeaders?.(response.headers);

    // A PDF (`response_format=pdf`) is bytes: read as text it would be corrupted.
    if (response.ok && mediaType(response) === "application/pdf") return pdfPayload(response);

    const text = await response.text();
    let parsed: unknown;
    if (options.rawContent && text && response.headers.get("x-engine") !== null && !isPlatformProblem(response, text)) {
      // A completed scrape's page, whatever it looks like (a JSON API's reply included).
      parsed = { content: text, [TEXT_BODY]: true };
    } else {
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        // Not JSON: a scrape body (markdown/text/html) — or, on an error, a
        // gateway's page, which the check below still reports as a failure.
        parsed =
          response.ok || response.headers.get("x-engine") !== null ? { content: text, [TEXT_BODY]: true } : { detail: text };
      }
    }
    // X-Note advice travels beside the body. A body's own `notes` wins; otherwise the
    // header's note is put on the object, so an empty refusal still explains itself.
    const note = headerNotes(response.headers);
    if (note.length && typeof parsed === "object" && parsed !== null && !Array.isArray((parsed as Problem).notes)) {
      (parsed as Problem).notes = note;
    }

    // A non-2xx status is only an error when the body is a platform problem.
    // With `original_status` the API relays the target's own status (a 404
    // page the caller allowed via `allowed_status_codes`) on a SUCCESSFUL
    // scrape, and that content must reach the agent, not be reported as a
    // failure.
    // A completed scrape always carries X-Engine; a gateway's error page does not.
    const relayedTargetStatus = response.headers.get("x-engine") !== null;
    const isProblem =
      typeof parsed === "object" && parsed !== null && typeof (parsed as Problem).code === "string";
    if (!response.ok && (isProblem || !relayedTargetStatus)) {
      throw new ILayerError(
        response.status,
        parsed as Problem,
        `Request failed with HTTP ${response.status}`,
        response.headers.get("x-request-id") ?? undefined,
        this.feedbackTools,
      );
    }
    return parsed;
  }
}

/** Envelope-forcing options: with any of these set, the API answers with the JSON envelope whatever the format. */
const ENVELOPE_KEYS = ["extract", "ai_extract", "autoparse", "links", "screenshot", "network_capture", "extract_preset"];

/** True when a scrape's reply is the page itself: a non-json format and nothing that forces the envelope. */
export function scrapeIsRaw(params: Record<string, unknown>): boolean {
  const f = params.response_format;
  return f !== undefined && f !== "json" && !ENVELOPE_KEYS.some((k) => params[k]);
}

/**
 * A platform problem: an RFC 7807 body (application/problem+json), or JSON whose `code`
 * is an `ERR::` code. Only these are the API's envelope; any other reply is the page.
 */
function isPlatformProblem(response: Response, text: string): boolean {
  if (mediaType(response) === "application/problem+json") return true;
  try {
    const code = (JSON.parse(text) as Problem | null)?.code;
    return typeof code === "string" && code.startsWith("ERR::");
  } catch {
    return false;
  }
}

/** The response's media type, lowercase, without parameters. */
function mediaType(response: Response): string {
  return (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * A `response_format=pdf` scrape answers with the file itself, and the envelope's
 * fields as headers. The bytes come back base64 under `pdf`, with those fields
 * beside it, for the scrape tool to hand over as a resource block (tools/pdf.ts).
 */
async function pdfPayload(response: Response): Promise<Record<string, unknown>> {
  const bytes = Buffer.from(await response.arrayBuffer());
  const header = (name: string) => response.headers.get(name) ?? undefined;
  const number = (name: string) => {
    const v = header(name);
    return v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined;
  };
  const out: Record<string, unknown> = {
    pdf: { content_type: "application/pdf", size_bytes: bytes.length, encoding: "base64", data: bytes.toString("base64") },
  };
  const notes = headerNotes(response.headers);
  if (notes.length) out.notes = notes;
  const fields: Record<string, unknown> = {
    engine: header("x-engine"),
    status: number("x-target-status"),
    credits: number("x-credits-charged"),
    final_url: header("x-final-url"),
    // X-Request-Id is left out on purpose: a diagnostic identifier the caller did not ask for.
  };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) out[k] = v;
  return out;
}

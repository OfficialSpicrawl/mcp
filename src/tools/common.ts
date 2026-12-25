import { z } from "zod";
import { ILayerClient, ILayerError, TEXT_BODY } from "../client.js";
import type { SpicrawlMcpServer } from "../server.js";

/** How the server was asked to present itself; every tools module receives the same value. */
export interface ToolOptions {
  /**
   * Leave out what is announced but not available yet (SPICRAWL_MCP_HIDE_UNAVAILABLE):
   * the browser tool, and every argument marked {@link COMING_SOON}.
   */
  hideUnavailable: boolean;
}

/** Every tools module exports one of these; server.ts calls them all. */
export type RegisterTools = (server: SpicrawlMcpServer, client: ILayerClient, options: ToolOptions) => void;

/**
 * Leads the description of an argument for a feature that is not available yet (the
 * docs' "Coming soon" badge). The schema still accepts it, so nothing breaks the day it
 * ships; the words tell an agent not to send it now.
 */
export const COMING_SOON = "Coming soon: not available yet, do not send. ";

/**
 * A tool's argument shape without the arguments marked {@link COMING_SOON}, when
 * `hide` is set; the shape itself otherwise. The marker is the one source of truth for
 * "not available yet", so a new coming-soon argument is hidden by writing its description
 * the way every other one is.
 *
 * The return type stays the full shape on purpose: handlers read the hidden arguments
 * as optional and see `undefined`, exactly as when a caller leaves them out.
 */
export function availableOnly<T extends z.ZodRawShape>(shape: T, hide: boolean): T {
  if (!hide) return shape;
  return Object.fromEntries(
    Object.entries(shape).filter(([, schema]) => !schema.description?.startsWith(COMING_SOON)),
  ) as T;
}

/** What the warnings about a page's content mean, for the tools whose results carry them. */
export const PAGE_WARNINGS =
  "Warnings to act on: `PAGE_INCOMPLETE` (returned, but it looks like an error screen, a loading placeholder or untranslated text keys: " +
  "try again with `render: true`), `PAGE_FALLBACK` (a later try returned less text or a broken page, so the earlier, fuller page was " +
  "returned: check it has what you need), `PAGE_MOSTLY_HIDDEN` (`exclude_hidden` removed most of the text: retry without it).";

export const EXCLUDE_HIDDEN =
  "Drop text a visitor cannot see (the `hidden` attribute or inline styles; stylesheet or script hiding is not detected). Default false. " +
  "Applies to markdown, text and json.";

/**
 * A tool result that carries an object for the tool's `outputSchema`: `data` is the
 * structuredContent, and `text` (default: `data` as pretty JSON) is the text block
 * older clients read, so the two always describe the same result.
 */
export function structured(data: Record<string, unknown>, text?: string) {
  return {
    content: [{ type: "text" as const, text: text ?? JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

/**
 * An output schema's object: the fields we know, and any others the API adds. Output
 * schemas describe what an agent can rely on, not a closed list, so a new API field
 * never fails a call (a bare raw shape would advertise `additionalProperties: false`).
 * Declare each field `.optional()`/`.nullish()` unless the API always sends it.
 */
export const loose = <T extends z.ZodRawShape>(shape: T) => z.object(shape).passthrough();

export type ImageBlock = { type: "image"; data: string; mimeType: string };

/** A file handed to the model host whole, such as a printed PDF (an MCP embedded resource). */
export type ResourceBlock = { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

/** A payload with some of its parts lifted out into image or resource blocks. */
export type Attached = { data: unknown; blocks: (ImageBlock | ResourceBlock)[] };

/**
 * Wraps a tool body so any ILayerError becomes an actionable MCP error result.
 *
 * `attach` lets a tool lift binary parts (screenshots, a PDF) out of the payload
 * into image or resource blocks placed after the text; the shaping below then
 * applies to what is left, so a tool that passes none behaves exactly as before.
 */
export async function run(
  fn: () => Promise<unknown>,
  attach?: (data: unknown) => Attached,
  argNames?: Record<string, string>,
  showRequestId = true,
) {
  const rename = (text: string) => (argNames ? renameArgs(text, argNames) : text);
  try {
    const attached = attach ? attach(await fn()) : { data: await fn(), blocks: [] as Attached["blocks"] };
    const { data, blocks } = attached;
    if (argNames && isPlainObject(data) && Array.isArray(data.warnings)) {
      data.warnings = data.warnings.map((w) => (typeof w === "string" ? rename(w) : w));
    }
    // A batch job's failure reason, on the job itself and on each job of a listing.
    if (argNames && isPlainObject(data) && typeof data.error_message === "string") {
      data.error_message = rename(data.error_message);
    }
    if (argNames && isPlainObject(data) && Array.isArray(data.batches)) {
      for (const job of data.batches) {
        if (isPlainObject(job) && typeof job.error_message === "string") job.error_message = rename(job.error_message);
      }
    }
    // Notes: advice about the call (X-Note, or the body's `notes`), renamed like warnings.
    // They stay in structuredContent in every case. A document keeps its first block as it
    // was and gets the notes as a `Note:` block after it. An empty result has no document,
    // so its first block is the notes.
    const obj = isPlainObject(data) ? data : undefined;
    const textBody = obj !== undefined && (obj as Record<PropertyKey, unknown>)[TEXT_BODY] === true;
    // The client's marker is read once and removed: a symbol key would fail the SDK's
    // structuredContent check.
    if (obj) delete (obj as Record<PropertyKey, unknown>)[TEXT_BODY];
    const notes = obj && Array.isArray(obj.notes) ? obj.notes.filter(isString).map(rename) : [];
    if (obj && notes.length) obj.notes = notes;
    if (obj && notes.length && (textBody || Object.keys(obj).length === 1)) {
      const { notes: _notes, ...doc } = obj;
      const noteText = { type: "text" as const, text: notes.map((n) => `Note: ${n}`).join("\n") };
      const empty = Object.keys(doc).length === 0 || (textBody && doc.content === "");
      if (empty) return { content: [noteText, ...blocks], structuredContent: obj };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(doc, null, 2) }, ...blocks, noteText],
        structuredContent: obj,
      };
    }
    // MCP requires structuredContent to be a JSON object; an array, string or
    // null there makes the client reject the whole result (-32602). Some
    // endpoints (a batch item's stored payload, a docs page) return exactly
    // those, so they travel as `{ content: <payload> }` in structuredContent
    // (the shape a non-JSON body already has) while the text stays the payload
    // itself. Every tool declares an outputSchema, and the SDK refuses a
    // successful result that lacks structuredContent.
    if (isPlainObject(data)) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }, ...blocks],
        structuredContent: data,
      };
    }
    // A string is usually markdown or HTML: stringifying it would hand the agent
    // one quoted line of escaped newlines instead of the document.
    const text = typeof data === "string" ? data : (JSON.stringify(data, null, 2) ?? "");
    return {
      content: [{ type: "text" as const, text }, ...blocks],
      structuredContent: { content: data ?? null } as Record<string, unknown>,
    };
  } catch (err) {
    // The hint: diagnostics.hint, else the notes joined; skipped when the message already says it.
    const hint = err instanceof ILayerError ? (err.hint ?? (err.notes.length ? err.notes.join(" ") : undefined)) : undefined;
    // The API's corrected request, as compact JSON the agent can resend (names renamed below like the rest).
    const fix = err instanceof ILayerError && err.fix !== undefined ? `\nCorrected request: ${correctedRequest(err.fix)}` : "";
    const message =
      err instanceof ILayerError
        ? `${err.code}: ${err.message}${err.retryable ? " (retryable — the same request may succeed on a retry)" : ""}${fix}${
            err.docUrl ? `\nSee ${err.docUrl}` : ""
          }${hint && !err.message.includes(hint) ? `\nHint: ${hint}` : ""}${showRequestId ? requestIdLine(err) : ""}${feedbackHint(err)}`
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      isError: true,
      content: [{ type: "text" as const, text: rename(message) }],
    };
  }
}

/** The failed call's request id, unless the message already names it. */
function requestIdLine(err: ILayerError): string {
  return err.requestId && !err.message.includes(err.requestId) ? `\nRequest ID: ${err.requestId}` : "";
}

/**
 * The reporting hint for a failure the API marks reportable (it carries feedback_url).
 * Only a failure with a request id gets it, since the report needs that id.
 */
function feedbackHint(err: ILayerError): string {
  if (!err.feedbackUrl || !err.requestId) return "";
  return (
    `\nReport this to Spicrawl so it gets fixed: call spicrawl_feedback with request_id "${err.requestId}" ` +
    "and what you were trying to get (once per task; a charged request is refunded)."
  );
}

function isString(v: unknown): v is string {
  return typeof v === "string";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * API parameter names the batch and scrape tools expose under other argument
 * names. Pass it as `run`'s arg-name map so errors, warnings and notes say the
 * tool's names.
 */
export const API_ARG_NAMES: Record<string, string> = { js_render: "render", response_format: "format" };

/**
 * Rewrite API parameter names to the tool's argument names, as whole
 * identifiers only: `js_render` becomes `render`, but `js_render_budget` or a
 * URL containing the word is left alone.
 */
export function renameArgs(text: string, names: Record<string, string>): string {
  let out = text;
  for (const [api, arg] of Object.entries(names)) {
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_/.-])${api}(?![A-Za-z0-9_])`, "g"), arg);
  }
  return out;
}

/** Compact JSON of the API's fix; a big `body` (up to 64 KB) is replaced by its size once the line passes 2000 chars. */
export function correctedRequest(fix: unknown): string {
  const json = JSON.stringify(fix);
  if (json.length <= 2000 || typeof fix !== "object" || fix === null || !("body" in fix)) return json;
  const body = (fix as { body: unknown }).body;
  const n = Buffer.byteLength(typeof body === "string" ? body : JSON.stringify(body));
  return JSON.stringify({ ...fix, body: `<your body, ${n} bytes>` });
}

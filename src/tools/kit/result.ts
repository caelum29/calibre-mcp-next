// Builders for ToolResult. Handlers return errors as results, never throw them: the model
// reads `message` and decides its next step from it and from `code`. Each builder also hands the
// Server log the call's outcome facts out of band (#120): they never reach the client.
import type { ToolOutcome } from "../../domain/diagnosis/tool-call.js";
import type { ErrorCode } from "../../domain/kernel/error-codes.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { ImageBlock, InputRequiredResult, ResourceBlock, ToolResult } from "./types.js";

/** What a tool states about its call for the `tool call` line: the Library ID it resolved, the Book ids it acted on. */
export interface OutcomeFacts {
  libraryId?: string | undefined;
  bookIds?: readonly number[] | undefined;
  /** The failed read that left a successful search without publication years (#976). */
  yearsFailure?: ErrorCode | undefined;
}

// Keyed by the result object, so the facts travel with it to ToolCallInterceptor and are never serialised.
const outcomes = new WeakMap<ToolResult | InputRequiredResult, ToolOutcome>();

/** A success: `text` for the model, `structuredContent` for clients that read it, `facts` for the log only. */
export function toolOk(text: string, structuredContent: JsonObject, facts: OutcomeFacts = {}): ToolResult {
  return withOutcome({ content: [{ type: "text", text }], structuredContent }, facts);
}

/** A success with images after its text: an app-only Widget tool's covers (#24). */
export function toolOkWithImages(
  text: string,
  structuredContent: JsonObject,
  images: { images: ImageBlock[]; facts?: OutcomeFacts },
): ToolResult {
  return toolOkWithBlocks(text, structuredContent, { blocks: images.images, facts: images.facts });
}

/** A success with a file's bytes after its text: the Reader's chunk of a PDF (ADR-0051). */
export function toolOkWithResource(
  text: string,
  structuredContent: JsonObject,
  resource: { resource: ResourceBlock; facts?: OutcomeFacts },
): ToolResult {
  return toolOkWithBlocks(text, structuredContent, { blocks: [resource.resource], facts: resource.facts });
}

/** A success with images and embedded files after its text, for a Widget's app-only tool (#716). */
export function toolOkWithBlocks(
  text: string,
  structuredContent: JsonObject,
  after: { blocks: (ImageBlock | ResourceBlock)[]; facts?: OutcomeFacts | undefined },
): ToolResult {
  return withOutcome({ content: [{ type: "text", text }, ...after.blocks], structuredContent }, after.facts ?? {});
}

/** A failure the model reads as `[code] message`; the log takes `code` from here, never from the text. */
export function toolError(code: ErrorCode, message: string, facts: OutcomeFacts = {}): ToolResult {
  return withOutcome({ content: [{ type: "text", text: `[${code}] ${message}` }], isError: true }, facts, code);
}

/**
 * A failure whose code and message `structuredContent` carries too (#960), for the one case a ticket
 * asked it of: every other failure is the text alone.
 */
export function toolErrorInBothChannels(
  { code, retryable }: { code: ErrorCode; retryable: boolean },
  message: string,
  facts: OutcomeFacts,
): ToolResult {
  const result: ToolResult = {
    content: [{ type: "text", text: `[${code}] ${message}` }],
    structuredContent: { error: { code, message, retryable } },
    isError: true,
  };
  return withOutcome(result, facts, code);
}

/** A question for the human (ADR-0034), with the call's facts for the Server log. */
export function inputRequiredWith(result: InputRequiredResult, facts: OutcomeFacts): InputRequiredResult {
  return withOutcome(result, facts);
}

/** The outcome facts the builder recorded for `result`; none for a result no builder made. */
export function outcomeOf(result: ToolResult | InputRequiredResult): ToolOutcome {
  return outcomes.get(result) ?? {};
}

function withOutcome<R extends ToolResult | InputRequiredResult>(
  result: R,
  facts: OutcomeFacts,
  errorCode?: ErrorCode,
): R {
  const outcome: ToolOutcome = {};
  if (errorCode !== undefined) outcome.errorCode = errorCode;
  if (facts.libraryId !== undefined) outcome.libraryId = facts.libraryId;
  if (facts.bookIds !== undefined) outcome.bookIds = facts.bookIds;
  if (facts.yearsFailure !== undefined) outcome.yearsFailure = facts.yearsFailure;
  outcomes.set(result, outcome);
  return result;
}

/**
 * The Library ID a failed call had resolved, as its error value carries it: a use-case stamps every
 * failure after it resolved the Library (#138), and the LibraryResolver stamps a library info failure
 * with the Library the call's Cursor is bound to (#193). A library_not_found names only what the call
 * asked for, and an invalid_cursor a Cursor the call refused: neither is a resolved Library.
 */
export function failedLibraryId(error: { code: ErrorCode; libraryId?: string | null }): string | undefined {
  if (error.code === "library_not_found") return undefined;
  // A refused Cursor is one the call did not act on: its Library may not be the call's.
  if (error.code === "invalid_cursor") return undefined;
  return error.libraryId ?? undefined;
}

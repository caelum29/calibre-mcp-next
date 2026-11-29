// Builders for ToolResult. Handlers return errors as results, never throw them: the model
// reads `message` and decides its next step from it and from `code`. Each builder also hands the
// Server log the call's outcome facts out of band (#120): they never reach the client.
import type { ToolOutcome } from "../../domain/diagnosis/tool-call.js";
import type { ErrorCode } from "../../domain/kernel/error-codes.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { ToolResult } from "./types.js";

/** What a tool states about its call for the `tool call` line: the Library ID it resolved, the Book ids it acted on. */
export interface OutcomeFacts {
  libraryId?: string | undefined;
  bookIds?: readonly number[] | undefined;
}

// Keyed by the result object, so the facts travel with it to ToolCallInterceptor and are never serialised.
const outcomes = new WeakMap<ToolResult, ToolOutcome>();

/** A success: `text` for the model, `structuredContent` for clients that read it, `facts` for the log only. */
export function toolOk(text: string, structuredContent: JsonObject, facts: OutcomeFacts = {}): ToolResult {
  return withOutcome({ content: [{ type: "text", text }], structuredContent }, facts);
}

/** A failure the model reads as `[code] message`; the log takes `code` from here, never from the text. */
export function toolError(code: ErrorCode, message: string, facts: OutcomeFacts = {}): ToolResult {
  return withOutcome({ content: [{ type: "text", text: `[${code}] ${message}` }], isError: true }, facts, code);
}

/** The outcome facts the builder recorded for `result`; none for a result no builder made. */
export function outcomeOf(result: ToolResult): ToolOutcome {
  return outcomes.get(result) ?? {};
}

function withOutcome(result: ToolResult, facts: OutcomeFacts, errorCode?: ErrorCode): ToolResult {
  const outcome: ToolOutcome = {};
  if (errorCode !== undefined) outcome.errorCode = errorCode;
  if (facts.libraryId !== undefined) outcome.libraryId = facts.libraryId;
  if (facts.bookIds !== undefined) outcome.bookIds = facts.bookIds;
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

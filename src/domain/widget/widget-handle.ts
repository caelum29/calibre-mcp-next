// The Handle a Widget resolves (ADR-0012, GLOSSARY): the Library and ranked Book ids the model saw. Stub for the RED commit of #24.
import type { Result } from "../kernel/result.js";

/** What a Handle's signature needs; the Signer port (src/app/ports/runtime.ts) has this shape. */
export interface HandleSigner {
  sign(payload: string): string;
  verify(payload: string, signature: string): boolean;
}

/** What a Widget handle names. */
export interface WidgetHandle {
  libraryId: string;
  bookIds: number[];
  label: string | null;
}

/** A Handle this server did not issue, or one changed since. */
export interface InvalidHandle {
  code: "invalid_handle";
}

/** The signed Handle of `what`. */
export function issueWidgetHandle(
  _signer: HandleSigner,
  _what: { libraryId: string; bookIds: readonly number[]; label?: string | undefined },
): string {
  throw new Error("not implemented");
}

/** What a Handle names, once its signature and shape check out. */
export function readWidgetHandle(_signer: HandleSigner, _token: string): Result<WidgetHandle, InvalidHandle> {
  throw new Error("not implemented");
}

/** The text line that carries a Handle. */
export function widgetHandleLine(_handle: string): string {
  throw new Error("not implemented");
}

/** The Handle a result text carries; undefined when it has none. */
export function widgetHandleOfText(_text: string): string | undefined {
  throw new Error("not implemented");
}

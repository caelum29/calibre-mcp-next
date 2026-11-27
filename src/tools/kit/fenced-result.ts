// The one builder of a tool result that carries Book text (#117, GLOSSARY "Untrusted fence"):
// one fresh nonce per result, and the same fence in the text and in structuredContent (ADR-0010).
import type { NonceSource } from "../../app/ports/runtime.js";
import type { UntrustedFence } from "../../domain/book-text/untrusted-fence.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { OutcomeFacts } from "./result.js";
import type { ToolResult } from "./types.js";

/** Puts one piece of Book text inside the result's Untrusted fence. */
export type WrapBookText = (text: string) => string;

/** What a tool says about a result that carries Book text; the builder does the fencing. */
export interface FencedResult<T> {
  /** The text channel, written with the result's fence. */
  text: (fence: UntrustedFence) => string;
  /** The result's data, before its Book text is fenced. */
  data: T;
  /** `data` with each Book-text part passed through `wrap`; a part it skips reaches the client bare. */
  fenceData: (data: T, wrap: WrapBookText) => JsonObject;
  /** For the Server log only, as `toolOk` takes them. */
  facts?: OutcomeFacts;
}

/** A success whose Book text sits in one fresh Untrusted fence, in both channels. */
export function fencedToolOk<T>(_nonces: NonceSource, _result: FencedResult<T>): ToolResult {
  throw new Error("not implemented");
}

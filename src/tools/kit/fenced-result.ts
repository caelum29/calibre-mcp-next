// The one builder of a tool result that carries Book text (#117, GLOSSARY "Untrusted fence"):
// one fresh nonce per result, and the same fence in the text and in structuredContent (ADR-0010).
import type { NonceSource } from "../../app/ports/runtime.js";
import { untrustedFence, type UntrustedFence } from "../../domain/book-text/untrusted-fence.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { toolOkWithBlocks, type OutcomeFacts } from "./result.js";
import type { ImageBlock, ResourceBlock, ToolResult } from "./types.js";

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
  /** The blocks after the text: a Widget tool's files, or a cover the model asked for (#474); their Book text passed through `wrap`. */
  blocks?: (wrap: WrapBookText) => (ImageBlock | ResourceBlock)[];
  /** For the Server log only, as `toolOk` takes them. */
  facts?: OutcomeFacts;
}

/** A success whose Book text sits in one fresh Untrusted fence, in both channels. */
export function fencedToolOk<T>(nonces: NonceSource, result: FencedResult<T>): ToolResult {
  // One nonce per result: Book text cannot know it, and both channels must name the same fence.
  const fence = untrustedFence(nonces.nonce());
  // structuredContent is fenced too: some clients show the model only that channel (#99).
  const wrap: WrapBookText = (text) => fence.wrap(text);
  return toolOkWithBlocks(result.text(fence), result.fenceData(result.data, wrap), {
    blocks: result.blocks?.(wrap) ?? [],
    facts: result.facts,
  });
}

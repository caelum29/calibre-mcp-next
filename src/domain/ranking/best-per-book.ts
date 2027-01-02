// Which Chunk stands for a Book when several Books are searched, for both halves (calibre-mcp #605):
// its best body Chunk, and only without one its best other Chunk.
import type { ScoredChunk } from "./hits.js";
import type { Scored } from "./tie-order.js";

/**
 * One Chunk per Book, best first by `order`, down to the `k`-th Book that body text stands for. A Book
 * without body text keeps its place among them and takes none of the `k`: search puts it after every
 * body Book, so counting it would push a body Book out. At least one Book is given, also for k < 1.
 */
export function bestPerBook<C extends ScoredChunk>(
  _chunks: Iterable<C>,
  _order: (a: Scored, b: Scored) => number,
  _k: number,
): C[] {
  throw new Error("not implemented");
}

// Which Chunk stands for a Book when several Books are searched, for both halves (calibre-mcp #605):
// its best body Chunk, and only without one its best other Chunk.
import type { ScoredChunk } from "./hits.js";
import { isBody } from "./rules/matter-tier.js";
import type { Scored } from "./tie-order.js";

/**
 * One Chunk per Book, best first by `order`, down to the `k`-th Book that body text stands for. A Book
 * without body text keeps its place among them and takes none of the `k`: search puts it after every
 * body Book, so counting it would push a body Book out. At least one Book is given, also for k < 1.
 */
export function bestPerBook<C extends ScoredChunk>(
  chunks: Iterable<C>,
  order: (a: Scored, b: Scored) => number,
  k: number,
): C[] {
  const body = new Map<number, C>();
  const other = new Map<number, C>();
  for (const chunk of chunks) {
    const best = isBody(chunk) ? body : other;
    const held = best.get(chunk.bookId);
    if (held === undefined || order(chunk, held) < 0) best.set(chunk.bookId, chunk);
  }
  const ranked = [...new Map([...other, ...body]).values()].toSorted(order);
  const last = ranked.filter(isBody)[Math.max(1, k) - 1];
  return last === undefined ? ranked : ranked.slice(0, ranked.indexOf(last) + 1);
}

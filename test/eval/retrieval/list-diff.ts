// The top-10 list diff: every list of a Baseline must be answered exactly, same hits in the same order.
// It catches a move that Hit@1 cannot see, and an improvement too, so a gain is frozen before it counts.

import type { Mode } from "./ranking.js";

/** The hits one query ranked in one mode, best first, as keys: a Book id, a span or a Figure. */
export interface RankedList {
  id: string;
  kind: string;
  mode: Mode;
  retrieved: readonly string[];
}

/** `mode/id`: the key a list is matched by. */
export const listKey = (mode: Mode, id: string): string => `${mode}/${id}`;

function change(base: RankedList, now: RankedList | undefined, topK: number): string | undefined {
  const name = `${listKey(base.mode, base.id)} (${base.kind})`;
  if (now === undefined) return `${name}: MISSING`;
  const was = base.retrieved.slice(0, topK);
  const is = now.retrieved.slice(0, topK);
  const length = Math.max(was.length, is.length);
  const at = Array.from({ length }, (_, rank) => rank).find((rank) => was[rank] !== is[rank]);
  if (at === undefined) return undefined;
  return `${name}: top-${topK} changed at rank ${at + 1}: ${was[at] ?? "(end)"} → ${is[at] ?? "(end)"}`;
}

/** Compares each Baseline list with the current one; `drops` names every list that changed. */
export function evaluateListDiff(
  current: readonly RankedList[],
  baseline: readonly RankedList[],
  topK: number,
): { pass: boolean; drops: string[] } {
  const now = new Map(current.map((list) => [listKey(list.mode, list.id), list]));
  const drops = baseline.flatMap((base) => change(base, now.get(listKey(base.mode, base.id)), topK) ?? []);
  return { pass: drops.length === 0, drops };
}

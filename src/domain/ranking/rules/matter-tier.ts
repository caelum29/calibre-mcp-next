// Where a hit's Matter kind places it. Body text comes first. Strong matter (an index, a copyright page,
// contents) is never worth a rerank pair and comes last. Weak matter (a preface, a bibliography) may hold
// an answer, so it is reranked.
import { BODY_KIND, isStrongMatter } from "../../outline/matter-kind.js";
import type { Hit, ScoredChunk } from "../hits.js";

/** True for body text, and without a Matter kind. */
export const isBody = ({ matter = BODY_KIND }: ScoredChunk): boolean => matter === BODY_KIND;

/** True for matter that takes no rerank pair. */
export const isStrong = ({ matter = BODY_KIND, text }: Hit): boolean => isStrongMatter(matter, text);

/** The items whose hit `first` holds for, then the others, each part in its order. */
export function placeFirst<H extends Hit, T extends { hit: H }>(items: readonly T[], first: (hit: H) => boolean): T[] {
  return [...items.filter(({ hit }) => first(hit)), ...items.filter(({ hit }) => !first(hit))];
}

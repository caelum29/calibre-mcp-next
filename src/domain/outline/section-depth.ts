// How deep an Outline goes (#127): declared once here, read by the section placement, the Outline's
// hint text and the outline tool's maxLevel limit.
import type { Limit } from "../kernel/limit.js";

/** Deepest section level an Outline holds, 1 = top level; deeper entries are sub-sub-sections nobody navigates by. */
export const MAX_SECTION_LEVEL = 4;

/** The levels an outline lists: down to MAX_SECTION_LEVEL, chapters and their sections by default. */
export const SECTION_LEVEL_LIMIT = { max: MAX_SECTION_LEVEL, default: 2, min: 1 } as const satisfies Limit;

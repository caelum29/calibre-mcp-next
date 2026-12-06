// How deep an Outline goes (#127): declared once here, read by the section placement, the Outline's
// hint text and the outline tool's maxLevel limit.

/** Deepest section level an Outline holds, 1 = top level; deeper entries are sub-sub-sections nobody navigates by. */
export const MAX_SECTION_LEVEL = 4;

/** RED stub (#385). */
export const SECTION_LEVEL_LIMIT = { max: Number.NaN, default: Number.NaN };

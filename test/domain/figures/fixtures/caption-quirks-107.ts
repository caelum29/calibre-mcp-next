// Page snippets for the Caption quirks of calibre-mcp #107. The text is invented; each keeps the shape of the
// pdftotext output that showed the quirk: line breaks, lengths, punctuation and capitals. `expected` is what
// the scan must find.

/** One page of extracted text plus the captions a correct scan finds on it. */
export interface CaptionQuirkFixture {
  /** Book id and page, in Artem's library, whose shape the snippet keeps. */
  source: string;
  page: string;
  expected: { label: string; text: string }[];
}

/**
 * Item 2 — mid-clause truncation (book 175, p.36). The caption wraps; the scan kept only
 * its first line ("…while our cat watches the"). Continuation starts lowercase.
 */
export const WRAPPED_CAPTION: CaptionQuirkFixture = {
  source: "175 p.36",
  page: [
    "Notes for rainy Sundays",
    "",
    "Figure 1-1: Grandmother counts jars of plum jam while our cat watches the",
    "window for sparrows.",
    "",
    "1.3.2 Who Ate All Those Pancakes?",
  ].join("\n"),
  expected: [
    {
      label: "1-1",
      text: "Grandmother counts jars of plum jam while our cat watches the window for sparrows.",
    },
  ],
};

/**
 * Item 2 — wrapped caption followed by body text with NO blank line between (book 175,
 * p.40). Joining must stop at the caption's terminal period, not swallow the paragraph.
 */
export const WRAPPED_CAPTION_THEN_BODY: CaptionQuirkFixture = {
  source: "175 p.40",
  page: [
    "0",
    "",
    "Figure 1-3: Nine wet umbrellas",
    "drying upstairs.",
    "Nobody remembers whose boots these are, but Uncle Petro claims they squeak whenever snow is near TEN_BELOW.",
  ].join("\n"),
  expected: [{ label: "1-3", text: "Nine wet umbrellas drying upstairs." }],
};

/**
 * Item 1 — empty caption that is an in-text reference (book 175, p.837). The referring
 * sentence wrapped past a blank line, so the #116 previous-line guard sees "" and passes
 * "Figure 12-32." (the `.` ends the sentence). The real caption follows on the same page.
 */
export const LABEL_ONLY_REFERENCE: CaptionQuirkFixture = {
  source: "175 p.837",
  page: [
    "bake_rolls never begins before sunrise, because our oven needs two hours; you can see why in",
    "",
    "Figure 12-32.",
    "bake_rolls",
    "warm_oven",
    "",
    "Figure 12-32: Sleepy bakers waiting for bake_rolls.",
    "Someone always remembers warm_oven too late, so __warm_oven burns two trays of buns. Our",
  ].join("\n"),
  expected: [{ label: "12-32", text: "Sleepy bakers waiting for bake_rolls." }],
};

/**
 * Item 1 — empty caption that is a real figure (book 175, p.767): a narrow side-column
 * caption whose text starts on the line after the label.
 */
export const LABEL_THEN_TEXT_COLUMN: CaptionQuirkFixture = {
  source: "175 p.767",
  page: ["B", "", "Figure 12-2:", "Ladder-trained", "pear trees.", "1 Mostly green ones, hand-picked at dusk"].join(
    "\n",
  ),
  expected: [{ label: "12-2", text: "Ladder-trained pear trees." }],
};

/**
 * Item 3 — body-text false positive that steals a raster (book 610, p.586). "(см." ends in
 * a period, so the #116 guard passes the wrapped reference "рис. 11.10) или…"; per-page
 * in-order pairing then gives the page's only raster to it, and the real caption below
 * falls to page-render. Text opening on `)` is the referring sentence, never a caption.
 * U+F076 is a Wingdings separator glyph the publisher puts between label and text.
 */
export const RU_REFERENCE_STEALS_RASTER: CaptionQuirkFixture = {
  source: "610 p.586",
  page: [
    "бабушка каждое утро кормит семерых рыжих котов у колодца (см.",
    "рис. 11.10) или просит соседа принести им немного теплого молока",
    "и вчерашней каши.",
    "ДОЖДЬ",
    "",
    "Рис. 11.10  Семеро рыжих котов ждут завтрака",
    "",
  ].join("\n"),
  expected: [{ label: "11.10", text: "Семеро рыжих котов ждут завтрака" }],
};

/**
 * Item 3 (control sample) — RU in-text reference at a page top after a running header
 * (book 503, p.172): lowercase "рис." followed by lowercase prose. RU captions start
 * capitalized; the #116 guard can't see across the page break.
 */
export const RU_REFERENCE_AT_PAGE_TOP: CaptionQuirkFixture = {
  source: "503 p.172",
  page: [
    "171",
    "",
    "рис. 3.18 никто не заметил, зато старый трамвай нашли сразу:",
    "он стоял за пекарней и тихо звенел под снегом, пока все искали",
  ].join("\n"),
  expected: [],
};

/**
 * Item 5 — two-line bare label (book 165, p.81; OCR'd scan, every figure looks like this).
 * No separator on the label line, so no pattern matches and the book reports 0 figures.
 * Caption text is Title Case, so continuation can't rely on a lowercase start.
 */
export const BARE_LABEL_BLOCK: CaptionQuirkFixture = {
  source: "165 p.81",
  page: [
    "NE",
    "",
    "Figure 2.10",
    "Nobody Washes Woollen Socks on Tuesdays While Our Seven Red Cats Sleep Inside That Tin Bathtub, Dreaming",
    "About the GRAND (GR) Soup Contest.",
    "",
  ].join("\n"),
  expected: [
    {
      label: "2.10",
      text: "Nobody Washes Woollen Socks on Tuesdays While Our Seven Red Cats Sleep Inside That Tin Bathtub, Dreaming About the GRAND (GR) Soup Contest.",
    },
  ],
};

/** Item 5 — Title Case continuation after a dangling "of" (book 165, p.46). */
export const BARE_LABEL_TITLE_CASE_WRAP: CaptionQuirkFixture = {
  source: "165 p.46",
  page: ["Figure 1.12", "Nobody Could Catch One Stubborn Goat With a Weight of", "Stone n = 3.", ""].join("\n"),
  expected: [{ label: "1.12", text: "Nobody Could Catch One Stubborn Goat With a Weight of Stone n = 3." }],
};

/**
 * Item 1 / 5 — a genuinely label-only figure (book 45, p.255, RU): the label sits under
 * the diagram with no caption text at all. It is still a Figure (the label anchors it),
 * so it stays captioned with empty text — the listing must say so instead of a blank cell.
 */
export const LABEL_ONLY_FIGURE: CaptionQuirkFixture = {
  source: "45 p.255",
  page: ["Причал", "", "Рис. 7.2", "", "СЕВЕР", "маяк"].join("\n"),
  expected: [{ label: "7.2", text: "" }],
};

/**
 * Item 5 guard — a bare label followed by a lowercase line is a wrapped reference or a
 * diagram inner label, not a caption head (book 175, p.1070: "…is shown in\n\nFigure 18-3.").
 */
export const LABEL_THEN_DIAGRAM_LABEL: CaptionQuirkFixture = {
  source: "175 p.1070",
  page: [
    "count_goats often loses one goat near Kasia's barn, which explains that empty bucket in",
    "",
    "Figure 18-3.",
    "count_goats",
    "Goat asleep upon our roof",
  ].join("\n"),
  expected: [],
};

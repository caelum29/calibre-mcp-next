// Caption-line detection tests, ported from the Old server. Its lines came from real books; these are
// invented ones of the same shape.

import { describe, expect, it } from "vitest";
import {
  matchCaptionElement,
  matchCaptionLine,
  scanCaptions,
  splitPages,
} from "../../../src/domain/figures/captions.js";
// oxlint-disable-next-line import/no-namespace -- the test iterates every fixture export
import * as quirks from "./fixtures/caption-quirks-107.js";

describe("matchCaptionLine", () => {
  it("matches O'Reilly dot captions", () => {
    expect(matchCaptionLine("Figure 1-1. Seventeen penguins waiting politely near a late tram")).toEqual({
      label: "1-1",
      text: "Seventeen penguins waiting politely near a late tram",
    });
  });

  it("matches No Starch colon captions", () => {
    expect(matchCaptionLine("Figure 1-2: Grandfather hides chocolate behind his dictionaries.")).toEqual({
      label: "1-2",
      text: "Grandfather hides chocolate behind his dictionaries.",
    });
  });

  it("matches dotted numbering and Fig. abbreviation", () => {
    expect(matchCaptionLine("Figure 2.4. Harvest crew rotation")?.label).toBe("2.4");
    expect(matchCaptionLine("Fig. 3: Basket layout")?.label).toBe("3");
  });

  it("matches RU captions, including the no-space Nikolskiy style", () => {
    expect(matchCaptionLine("Рис. 15.7. Схема движения паромов")).toEqual({
      label: "15.7",
      text: "Схема движения паромов",
    });
    expect(matchCaptionLine("рис.15.7")?.label).toBe("15.7");
    expect(matchCaptionLine("Рисунок 3. Архитектура")?.label).toBe("3");
  });

  it("tolerates the pdftotext form feed before a page-first caption", () => {
    expect(matchCaptionLine("\fFigure 1-1: Three snails racing before breakfast")?.label).toBe("1-1");
  });

  it("rejects in-text references (no separator after the number)", () => {
    expect(matchCaptionLine("harbour. Figure 1-1 explains why nobody slept.")).toBeNull();
    expect(matchCaptionLine("Figure 1-2 shows nine wet hats.")).toBeNull();
  });

  it("rejects Table and Listing captions (they label text, not rasters)", () => {
    expect(matchCaptionLine("Table 2-1. Signal definitions")).toBeNull();
    expect(matchCaptionLine("Listing 3-2. A folded paper boat")).toBeNull();
  });

  it("rejects mid-sentence lines that merely start with Figure", () => {
    const wrapped = `Figure 1. ${"x".repeat(300)}`;
    expect(matchCaptionLine(wrapped)).toBeNull();
  });
});

describe("scanCaptions", () => {
  it("assigns 1-based pages from form-feed breaks, in document order", () => {
    const text = ["intro page", "prose\nFigure 1-1. First\nMore prose.", "Figure 1-2: Second"].join("\f");
    expect(scanCaptions(text)).toEqual([
      { page: 2, label: "1-1", text: "First" },
      { page: 3, label: "1-2", text: "Second" },
    ]);
  });

  it("splitPages keeps empty pages so numbering stays aligned", () => {
    expect(splitPages("a\f\fb")).toEqual(["a", "", "b"]);
  });
});

describe("wrapped in-text references (#116)", () => {
  const wrappedRef = "Figure 2.10. Our youngest goat won every prize at Kasia's FAIR again";
  const runOn = "nobody believed her story until they saw that goat wearing a paper crown with";

  it("rejects a caption-shaped line whose previous line's sentence runs on", () => {
    expect(matchCaptionLine(wrappedRef, runOn)).toBeNull();
  });

  it("rejects when the previous line breaks on a hyphenation mark", () => {
    expect(
      matchCaptionLine(wrappedRef, "because Aunt Olena had already promised those mittens to young wood¬"),
    ).toBeNull();
  });

  it("keeps captions after a blank line or terminal punctuation", () => {
    expect(matchCaptionLine(wrappedRef, "")?.label).toBe("2.10");
    expect(matchCaptionLine(wrappedRef, "…before anyone woke up. Nobody ate soup that morning.")?.label).toBe("2.10");
  });

  it("keeps captions after a short diagram inner label (RU false-rejection case)", () => {
    expect(matchCaptionLine("Рис. 2.3. Два пингвина ждут последнего трамвая", "смотритель")?.label).toBe("2.3");
  });

  it("scanCaptions applies the guard with real page context", () => {
    const page = [runOn, wrappedRef, "", "Figure 2.11. Nine umbrellas drying near a stove"].join("\n");
    expect(scanCaptions(page)).toEqual([{ page: 1, label: "2.11", text: "Nine umbrellas drying near a stove" }]);
  });

  it("does not apply the guard when no context is supplied (EPUB blocks)", () => {
    expect(matchCaptionLine(wrappedRef)?.label).toBe("2.10");
  });
});

describe("Manning double-space captions (probe #77)", () => {
  it("keeps the dotted label whole when a wide gap separates it from the text", () => {
    expect(matchCaptionLine("Figure 4.1  Two foxes borrow our wheelbarrow again")).toEqual({
      label: "4.1",
      text: "Two foxes borrow our wheelbarrow again",
    });
  });

  it("still rejects single-space in-text references (Manning mis-parse case)", () => {
    expect(matchCaptionLine("Figure 2.12 displays nine wet umbrellas")).toBeNull();
  });

  it("rejects a wide gap followed by lowercase (reference shape, not a caption)", () => {
    expect(matchCaptionLine("Figure 2.12  displays nine wet umbrellas")).toBeNull();
  });
});

describe("matchCaptionElement", () => {
  it("should accept the separator-less form", () => {
    expect(matchCaptionElement("Figure 4.1 Daily ferry loop")).toEqual({ label: "4.1", text: "Daily ferry loop" });
  });

  it("should reject a block over 300 chars", () => {
    expect(matchCaptionElement(`Figure 1.1 ${"x".repeat(300)}`)).toBeNull();
  });
});

describe("caption quirks on real pages (#107)", () => {
  for (const [name, fixture] of Object.entries(quirks)) {
    it(`should_scan_${name}_like_${fixture.source.replaceAll(/\W+/g, "_")}`, () => {
      const found = scanCaptions(fixture.page).map(({ label, text }) => ({ label, text }));
      expect(found).toEqual(fixture.expected);
    });
  }
});

describe("caption continuation (#107)", () => {
  it("should_stop_joining_at_an_unpunctuated_caption_followed_by_a_capitalized_paragraph", () => {
    expect(
      scanCaptions("Figure 1-1. Seventeen penguins waiting politely\nThe next paragraph starts here.")[0]?.text,
    ).toBe("Seventeen penguins waiting politely");
  });

  it("should_mark_a_caption_cut_on_a_dangling_word_with_an_ellipsis", () => {
    const page = [
      "Figure 1-5: Dancing with tired elephants. Our band plays",
      "boats in a",
      "loop and the",
      "next one and the",
      "last one.",
    ].join("\n");
    expect(scanCaptions(page)[0]?.text.endsWith("the…")).toBe(true);
  });

  it("should_join_a_RU_word_break_without_the_hyphen", () => {
    expect(scanCaptions("Рис. 10.9. Схема фона-\nрей и причалов")[0]?.text).toBe("Схема фонарей и причалов");
  });

  it("should_keep_an_EN_compound_dash_when_joining", () => {
    expect(scanCaptions("Figure 3-1: A sugar-\nfree cake for Grandfather.")[0]?.text).toBe(
      "A sugar-free cake for Grandfather.",
    );
  });

  it("should_reject_a_period_ended_label_whose_sentence_ran_on_past_a_blank_line", () => {
    const page = ["Somebody left a wet umbrella next to our piano, as you can see in", "", "Figure 3-34.", ""].join(
      "\n",
    );
    expect(scanCaptions(page)).toEqual([]);
  });

  it("should_strip_a_private_use_separator_glyph", () => {
    expect(matchCaptionLine("Рис. 1.1 \uf076 Отдаленно расположенные причалы")?.text).toBe(
      "Отдаленно расположенные причалы",
    );
  });

  it("should_reject_caption_text_opening_on_closing_punctuation", () => {
    expect(matchCaptionLine("рис. 11.10) или просит соседа принести")).toBeNull();
  });
});

describe("stray label-only heads (#107)", () => {
  it("should_drop_a_label_only_head_whose_label_has_a_real_caption_elsewhere", () => {
    const text = ["Рис. 7.2", "", "prose"].join("\n") + "\f" + "Рис. 7.2. Схема причалов";
    expect(scanCaptions(text)).toEqual([{ page: 2, label: "7.2", text: "Схема причалов" }]);
  });

  it("should_drop_label_only_heads_on_a_list_of_figures_page", () => {
    // a back-of-book index: topic / label / page number
    const page = [
      "Anchor rope lengths",
      "",
      "Figure 13-6",
      "",
      "218",
      "",
      "Anchor winch operation",
      "",
      "Figure 13-7",
      "",
      "222",
      "",
      "Figure 30-9",
      "",
      "Figure 13-1",
      "",
    ].join("\n");
    expect(scanCaptions(page)).toEqual([]);
  });

  it("should_keep_a_label_only_figure_without_a_captioned_twin", () => {
    expect(scanCaptions(["HEAD", "", "Figure 1.2", "", "Pier 2 lantern"].join("\n"))).toEqual([
      { page: 1, label: "1.2", text: "" },
    ]);
  });
});

describe("block captions under a bare label (#107)", () => {
  it.each([
    ["a page number", "23"],
    ["a back-of-book index entry", "Ручное управление 371,385,510"],
    ["an image id", "F07KD05"],
    ["a sidebar admonition", "ПРИМЕЧАНИЕ Рычаг winch.releaseAnchorChain() работает"],
    ["a lone word", "Lanterns”)"],
  ])("should_not_take_%s_as_caption_text", (_kind, line) => {
    expect(scanCaptions(["Figure 2.3", line, ""].join("\n"))[0]?.text).toBe("");
  });

  it("should_not_join_prose_after_a_short_title_line", () => {
    const page = [
      "Figure 8-1",
      "Pockets of Coat",
      "Kasia keeps nine buttons, two keys and one very old biscuit there",
      "Coat<Button, Biscuit> mine;",
    ].join("\n");
    expect(scanCaptions(page)[0]?.text).toBe("");
  });

  it("should_keep_label_only_when_body_prose_follows_the_label", () => {
    // the label sits under the diagram, the paragraph resumes right after
    const page = [
      "Chief Penguin",
      "",
      "Figure 2-3",
      "Nobody told Kasia that her parrot could sing three whole operas",
      "before breakfast; afterwards it usually sleeps until",
      "somebody brings grapes (green ones, never red.)",
      "More text follows here.",
    ].join("\n");
    expect(scanCaptions(page)).toEqual([{ page: 1, label: "2-3", text: "" }]);
  });

  it("should_not_take_a_figure_reference_as_the_caption_text", () => {
    const page = [
      "Glasshouse",
      "",
      "Figure 2-2",
      "Figure 2-3 shows our parrot asleep on a warm radiator",
      "with one eye open, because Kasia still has grapes",
      "Near a radiator",
    ].join("\n");
    expect(scanCaptions(page)[0]).toEqual({ page: 1, label: "2-2", text: "" });
  });
});

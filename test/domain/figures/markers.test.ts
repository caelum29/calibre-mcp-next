// Figure marker tests, ported from the Old server. Lines that came from real books are invented ones of the same shape.
import { describe, it, expect } from "vitest";
import { formatMarker, indexedFigureCaption, injectFigureMarkers } from "../../../src/domain/figures/markers.js";
import type { FigureEntry, FigureInventory } from "../../../src/domain/figures/inventory.js";

function inv(entries: Partial<FigureEntry>[]): FigureInventory {
  const full = entries.map((e, i) => ({
    index: i,
    page: 1,
    captioned: true,
    source: "raster" as const,
    ...e,
  }));
  const figures = full.filter((e) => e.captioned);
  return {
    entries: full,
    pageCount: 3,
    scanned: false,
    counts: {
      figures: figures.length,
      uncaptioned: full.length - figures.length,
      pageRender: 0,
    },
  };
}

describe("formatMarker", () => {
  it("includes the page for pdf", () => {
    expect(formatMarker({ index: 12, page: 47, caption: "Figure 2.1 — Bread path" }, "pdf")).toBe(
      '[image #12: page 47, "Figure 2.1 — Bread path"]',
    );
  });
  it("omits the page for epub (spine ordinals mean nothing to a reader)", () => {
    expect(formatMarker({ index: 3, page: 2, caption: "Figure 2.1 — Bread path" }, "epub")).toBe(
      '[image #3: "Figure 2.1 — Bread path"]',
    );
  });
  it("truncates a runaway caption", () => {
    const marker = formatMarker({ index: 0, page: 1, caption: "x".repeat(500) }, "pdf");
    expect(marker.length).toBeLessThan(160);
    expect(marker).toContain("…");
  });
});

describe("injectFigureMarkers — placement", () => {
  const pdfText = "Intro line\ntext before\nFigure 2.1. Bread path through the harbour\nmore text\f" + "Second page\n";

  it("places the marker on its own line above the caption line", () => {
    const out = injectFigureMarkers(pdfText, inv([{ label: "2.1", caption: "Bread path through the harbour" }]), "pdf");
    expect(out.text).toContain('[image #0: page 1, "Figure 2.1. Bread path through the harbour"]\nFigure 2.1.');
  });

  it("reports the marker offset pointing at the marker in the NEW text", () => {
    const out = injectFigureMarkers(pdfText, inv([{ label: "2.1", caption: "Bread path through the harbour" }]), "pdf");
    const m = out.markers[0]!;
    expect(out.text.slice(m.charOffset, m.charOffset + 9)).toBe("[image #0");
  });

  it("uses the matched caption line verbatim as the marker caption", () => {
    const out = injectFigureMarkers(pdfText, inv([{ label: "2.1", caption: "Bread path through the harbour" }]), "pdf");
    expect(out.markers[0]!.caption).toBe("Figure 2.1. Bread path through the harbour");
  });

  it("falls back to the page boundary when the caption is not in the text (pdf)", () => {
    const text = "page one text\fpage two text\nno captions here\n";
    const out = injectFigureMarkers(text, inv([{ label: "9.9", caption: "Missing diagram", page: 2 }]), "pdf");
    expect(out.unplaced).toBe(0);
    const m = out.markers[0]!;
    expect(out.text.slice(m.charOffset - 1, m.charOffset)).toBe("\f");
  });

  it("reports unplaced instead of guessing when nothing matches (epub has no pages)", () => {
    const out = injectFigureMarkers(
      "plain text, no captions",
      inv([{ label: "1.1", caption: "Ghost figure" }]),
      "epub",
    );
    expect(out.unplaced).toBe(1);
    expect(out.text).toBe("plain text, no captions");
  });

  it("skips uncaptioned entries entirely", () => {
    const out = injectFigureMarkers(pdfText, inv([{ captioned: false }]), "pdf");
    expect(out.markers).toHaveLength(0);
    expect(out.text).toBe(pdfText);
  });

  it("matches an emphasis-wrapped markdown caption (ebook-convert epub output)", () => {
    const text = "chapter text\n*Figure 12.1 – Coastal timetable of the ferry*\nmore\n";
    const out = injectFigureMarkers(text, inv([{ label: "12.1", caption: "Coastal timetable of the ferry" }]), "epub");
    expect(out.markers).toHaveLength(1);
    expect(out.text).toContain('[image #0: "Figure 12.1 – Coastal timetable of the ferry"]\n*Figure 12.1');
  });

  it("matches a heading+bold markdown caption (`##### **Figure 1.1** Text`, an epub shape)", () => {
    const text = "prose\n##### **Figure 4.1** Daily ferry loop\nmore prose\n";
    const out = injectFigureMarkers(text, inv([{ label: "4.1", caption: "Daily ferry loop" }]), "epub");
    expect(out.markers[0]?.caption).toBe("Figure 4.1 Daily ferry loop");
  });

  it("matches labels across separator variants (2-1 in inventory vs 2.1 in text)", () => {
    const text = "Figure 2.1. Bread path\n";
    const out = injectFigureMarkers(text, inv([{ label: "2-1", caption: "Bread path" }]), "pdf");
    expect(out.markers).toHaveLength(1);
  });

  it("ignores a bare in-text reference and anchors on the real caption line", () => {
    const text = "Figure 3.4 shows the layout in detail, as discussed.\nsome prose\nFigure 3.4. The harbour layout\n";
    const out = injectFigureMarkers(text, inv([{ label: "3.4", caption: "The harbour layout" }]), "pdf");
    expect(out.text.indexOf("[image #0")).toBeGreaterThan(out.text.indexOf("some prose"));
  });

  it("keeps document order for duplicate labels (greedy forward matching)", () => {
    const text = "Figure 1.1. First diagram\nmiddle\nFigure 1.1. Second diagram\n";
    const out = injectFigureMarkers(
      text,
      inv([
        { label: "1.1", caption: "First diagram" },
        { label: "1.1", caption: "Second diagram", index: 1 },
      ]),
      "pdf",
    );
    expect(out.markers.map((m) => m.index)).toEqual([0, 1]);
    expect(out.markers[0]!.charOffset).toBeLessThan(out.markers[1]!.charOffset);
  });

  it("two markers shift later offsets correctly", () => {
    const text = "Figure 1.1. Alpha\nfiller\nFigure 1.2. Beta\n";
    const out = injectFigureMarkers(
      text,
      inv([
        { label: "1.1", caption: "Alpha" },
        { label: "1.2", caption: "Beta", index: 1 },
      ]),
      "pdf",
    );
    for (const m of out.markers) {
      expect(out.text.slice(m.charOffset, m.charOffset + 8)).toBe(`[image #`);
    }
    expect(out.text.indexOf("[image #1")).toBe(out.markers[1]!.charOffset);
  });

  it("returns text untouched for an inventory with no captioned figures", () => {
    const out = injectFigureMarkers("hello", inv([]), "pdf");
    expect(out).toEqual({ text: "hello", markers: [], unplaced: 0, insertions: [] });
  });

  it("matches a RU caption line", () => {
    const text = "текст главы\nРис. 15.7. Схема движения паромов\n";
    const out = injectFigureMarkers(text, inv([{ label: "15.7", caption: "Схема движения паромов" }]), "pdf");
    expect(out.markers[0]!.caption).toBe("Рис. 15.7. Схема движения паромов");
  });
});

describe("injectFigureMarkers — escaped caption text (book 929)", () => {
  // ebook-convert escapes markdown specials in txt output; the inventory caption is clean
  // HTML text. A paren inside the first 30 chars used to break the head containment check.
  it("matches a caption whose parens are backslash-escaped in the extracted text", () => {
    const text = "Intro\n###### *Figure 7-6. *Tide chart structure \\(conceptual\\)\nbody\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "7-6", caption: "Tide chart structure (conceptual)" }]),
      "epub",
    );
    expect(out.unplaced).toBe(0);
    expect(out.text).toContain("[image #0:");
  });
});

describe("injectFigureMarkers — italic caption with a bold label (#101)", () => {
  // ebook-convert renders <p class="caption"><i><b>Figure 1.1:</b> Text</i></p> as
  // `***Figure 1.1:** Text*` — the outer italic `*` left at line start hid every caption.
  const text = "prose\n***Figure 1.1:** Colours of morning harbour*\nmore prose\n";

  it("should place the marker above the caption line", () => {
    const out = injectFigureMarkers(text, inv([{ label: "1.1", caption: "Colours of morning harbour" }]), "epub");
    expect(out.text).toContain('[image #0: "Figure 1.1: Colours of morning harbour"]\n***Figure 1.1:**');
  });

  it("should still ignore an italic in-text reference (`\\(*Figure 1.2*\\)`)", () => {
    const ref = "Grandfather collects old clocks \\(*Figure 1.2*\\) and fog horns\n";
    const out = injectFigureMarkers(ref, inv([{ label: "1.2", caption: "Grandfather collects old clocks" }]), "epub");
    expect(out.unplaced).toBe(1);
  });
});

describe("injectFigureMarkers — separator-less heading caption (#101)", () => {
  // <h5>Figure 1.1 Text</h5> → `##### Figure 1.1 Text`: no `.`/`:`, a single space.
  it("should place a plain heading caption", () => {
    const text = "prose\n##### Figure 1.1 Nine geese marching home through fresh snow\nmore\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "1.1", caption: "Nine geese marching home through fresh snow" }]),
      "epub",
    );
    expect(out.markers).toHaveLength(1);
  });

  it("should place a fully bold heading caption", () => {
    const text = "prose\n##### **Figure 1.1 Nine geese wearing one hat.**\nmore\n";
    const out = injectFigureMarkers(text, inv([{ label: "1.1", caption: "Nine geese wearing one hat." }]), "epub");
    expect(out.markers[0]?.caption).toBe("Figure 1.1 Nine geese wearing one hat.");
  });

  it("should not relax the separator for a non-heading prose line", () => {
    const text = "Figure 1.1 shows nine geese marching home\n";
    const out = injectFigureMarkers(text, inv([{ label: "1.1", caption: "shows nine geese marching" }]), "epub");
    expect(out.unplaced).toBe(1);
  });
});

describe("injectFigureMarkers — markdown debris inside captions (#101)", () => {
  it("should treat an escaped underscore as literal text, not an emphasis edge", () => {
    const text = "*Figure 14-1: Grandmother never trusts that squeaky tie\\_knot handle*\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "14-1", caption: "Grandmother never trusts that squeaky tie_knot handle" }]),
      "epub",
    );
    expect(out.markers).toHaveLength(1);
  });

  it("should strip inline-code debris that pushed a long heading caption past the length guard", () => {
    // the line of <h5><b>Figure 4.5 … chess: <code>Northmost</code>, …</b></h5>
    const text =
      "##### **Figure 4.5 Two goats who \\(some evenings\\) play chess: ****`Northmost`****, our champion, and ****`Mill`****, who cheats. Last winter ****`Northmost`**** lost a hat to ****`Mill`****, so ****`Northmost`**** hid every pawn. Now ****`Mill`**** plays with buttons, and nobody tells ****`Northmost`**** why.**\n";
    const caption =
      "Two goats who (some evenings) play chess: Northmost, our champion, and Mill, who cheats. Last winter Northmost lost a hat to Mill, so Northmost hid every pawn. Now Mill plays with buttons, and nobody tells Northmost why.";
    const out = injectFigureMarkers(text, inv([{ label: "4.5", caption }]), "epub");
    expect(out.markers).toHaveLength(1);
  });

  it("should match a caption whose <br/>-joined credit sits on the next txt line", () => {
    const text = "***Figure 7.3:** Harbour screenshot  \nSource: www.example.com*\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "7.3", caption: "Harbour screenshotSource: www.example.com" }]),
      "epub",
    );
    expect(out.markers).toHaveLength(1);
  });

  it("should not prefix-match a too-short line caption", () => {
    const text = "Figure 7.3: Harbour\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "7.3", caption: "Harbour screenshotSource: www.example.com" }]),
      "epub",
    );
    expect(out.unplaced).toBe(1);
  });
});

describe("injectFigureMarkers — inline code and bold-paragraph captions (#101)", () => {
  it("should not read underscores inside inline code as emphasis", () => {
    const text = "###### Figure 3-15. Soup under our `painted_new_wooden` table\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "3-15", caption: "Soup under our painted_new_wooden table" }]),
      "epub",
    );
    expect(out.markers).toHaveLength(1);
  });

  it("should place a separator-less caption styled as a wholly bold paragraph", () => {
    const text = "Figure 2.1 shows our kitchen.\n**Figure 2.1 Spoons, forks, one ladder.**  \n";
    const out = injectFigureMarkers(text, inv([{ label: "2.1", caption: "Spoons, forks, one ladder." }]), "epub");
    expect(out.markers[0]?.caption).toBe("Figure 2.1 Spoons, forks, one ladder.");
  });
});

describe("PDF caption lines (#107)", () => {
  it("should_anchor_an_identifier_caption_without_reading_underscores_as_emphasis", () => {
    const text = "\fprose\nFigure 2-9: Kittens asleep on rope_spool, anchor_chain, or any\nwooden winch.\n";
    const caption = "Kittens asleep on rope_spool, anchor_chain, or any wooden winch.";
    const out = injectFigureMarkers(text, inv([{ label: "2-9", caption }]), "pdf");
    expect(out.markers[0]?.charOffset).toBe(text.indexOf("Figure 2-9"));
  });

  it("should_anchor_a_wrapped_caption_whose_first_line_is_short", () => {
    const text = "\fprose\nРис. 3.1 \uf076 Пингвин,\nпотерявший билет на ТРАМВАЙ\n";
    const caption = "Пингвин, потерявший билет на ТРАМВАЙ";
    const out = injectFigureMarkers(text, inv([{ label: "3.1", caption }]), "pdf");
    expect(out.markers[0]?.charOffset).toBe(text.indexOf("Рис. 3.1"));
  });
});

describe("bare-label captions (#107)", () => {
  it("should_anchor_the_marker_on_a_label_only_line_whose_next_line_is_the_caption", () => {
    const text = "prose\nFigure 2.10\nWashing of Hats, Scarves, and Very Old Woollen Socks\nmore\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "2.10", caption: "Washing of Hats, Scarves, and Very Old Woollen Socks on Tuesdays." }]),
      "epub",
    );
    expect(out.text.indexOf("[image #0")).toBe("prose\n".length);
  });

  it("should_not_anchor_on_a_label_only_line_followed_by_unrelated_text", () => {
    const text = "prose\nFigure 12-32.\nbake_rolls\nlater\nFigure 12-32: Sleepy bakers waiting for bake_rolls.\n";
    const out = injectFigureMarkers(
      text,
      inv([{ label: "12-32", caption: "Sleepy bakers waiting for bake_rolls." }]),
      "epub",
    );
    expect(out.markers[0]?.charOffset).toBe(text.indexOf("Figure 12-32:"));
  });
});

const entry = (label: string, caption?: string) => ({ label, ...(caption === undefined ? null : { caption }) });

describe("indexedFigureCaption (#428)", () => {
  it("joins the printed head with the full inventory caption", () => {
    expect(indexedFigureCaption("Fig. 1. Single-mast boat", entry("1", "Single-mast boat rigging"))).toBe(
      "Fig. 1. Single-mast boat rigging",
    );
  });

  it("matches the label canonically across separator styles", () => {
    expect(indexedFigureCaption("Fig. 2-1. Foo", entry("2.1", "Foo bar baz"))).toBe("Fig. 2-1. Foo bar baz");
    expect(indexedFigureCaption("Figure 2.1: Foo", entry("2-1", "Foo bar baz"))).toBe("Figure 2.1: Foo bar baz");
  });

  it("keeps a Cyrillic head with its colon separator", () => {
    expect(indexedFigureCaption("Рис. 11.10: Схема", entry("11.10", "Схема вогнів порту"))).toBe(
      "Рис. 11.10: Схема вогнів порту",
    );
  });

  it("keeps a spaced-dash separator", () => {
    expect(indexedFigureCaption("Figure 12.1 – Coastal", entry("12.1", "Coastal timetable"))).toBe(
      "Figure 12.1 – Coastal timetable",
    );
  });

  it("joins a label-first page-fallback marker", () => {
    expect(indexedFigureCaption("1-1. The ferry", entry("1-1", "The ferry route"))).toBe("1-1. The ferry route");
  });

  it("falls back when the label is only a prefix of the printed one (`1` vs `11`)", () => {
    expect(indexedFigureCaption("Fig. 11. Foo", entry("1", "Foo bar"))).toBe("Fig. 11. Foo");
  });

  it("falls back when the label is only part of a dotted label (`1` vs `1.1`)", () => {
    expect(indexedFigureCaption("Figure 1.1 Foo", entry("1", "Foo bar"))).toBe("Figure 1.1 Foo");
  });

  it("falls back when the marker carries no label", () => {
    expect(indexedFigureCaption("Overview of the pipeline", entry("3", "Overview of the pipeline stages"))).toBe(
      "Overview of the pipeline",
    );
  });

  it("falls back when the inventory has no caption text or no entry", () => {
    expect(indexedFigureCaption("Figure 3. Third", entry("3"))).toBe("Figure 3. Third");
    expect(indexedFigureCaption("Figure 3. Third", undefined)).toBe("Figure 3. Third");
  });
});

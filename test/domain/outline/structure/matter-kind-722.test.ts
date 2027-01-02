// #722: index pages stored as body. pdftotext wraps index entries over several lines, so many
// lines end without a page locator and the old prose guard read the page as prose. The chunks are
// invented, in the shapes book 888 showed: an outline "Index" section near the end of the text.

import { describe, expect, it } from "vitest";
import { classifyChunk } from "../../../../src/domain/outline/structure/matter-kind.js";

const TEXT_LENGTH = 600_000;
const place = (charStart: number, heading: string) => ({
  position: charStart / TEXT_LENGTH,
  inFront: false,
  titles: [heading],
});

// @574000: index entries wrapped over several lines ("orchard walls" / "brick compared with …").
const INDEX_WRAPPED_574000 =
  '\forchard walls\nbrick compared with dry stone for\nshelter, 12\nrepairing after a hard frost, 14, 19\nowls (barn), providing nest boxes under the\neaves for them,\n27\npacking fruit in straw, 31-33\n"Keeping an Orchard Through Winter" (a\nparish pamphlet),\n8\npears\nchoosing a sunny aspect for wall-trained\nforms, 40\nripening indoors on slatted trays, 41-42\nsee also quinces\n.netting, hanging it before the birds arrive, 55\nperry, pressing and straining, 61-64\npests\ncodling moth\ntrapping with bands of folded sacking\nround the trunk, 70\nwasps drawn by fallen fruit and what to\ndo about it,\n72-75\nwoolly aphid, 77\nplanting distances for half-standard\ntrees, 80\npollination partners\nflowering groups explained with a chart,\n84-86\nbees kept at the orchard edge, 88\npruning knives, honing, 90\n\n118\n\n|\n\nIndex\n\nP\n\n';

// @582000: wrapped sub-entries across a page break.
const INDEX_WRAPPED_582000 =
  "quince jelly, straining overnight through\nmuslin, 93\nrainwater butts beside the potting shed, 95\nrootstocks\ndwarfing kinds suited to a small and\nwindy plot,\n97-99\nvigorous kinds for grazed meadows, 101\nroot pruning a tree that will not bear,\n102\nrussets, keeping quality of, 104\nscab, clearing fallen leaves to limit,\n106\nscions\ncutting and labelling them in midwinter\nfor spring grafting,\n108\n\n\fsecateurs, oiling after wet work, 110\nshelter belts\nhazel and hawthorn planted on the side\nfacing the wind,\n112-114\nstaking young trees for their first three\nyears, 116\nstone fruit\nfan training against a south wall,\n118-120\nprotecting early blossom with old\ncurtains on cold nights,\n121\nthinning the crop after the June drop,\n123\nties that will not cut into bark, 125\nwhip and tongue grafting, 127-129\n\nQ\n\n";

// @596000: the last chunk that starts in the Index section runs into "About the Author".
const ABOUT_THE_AUTHOR_596000 =
  "\fAbout the Author\nIris Moor grew up beside her grandmother's plum trees and has spent most of her working life\nlooking after old orchards for parish councils, schools, and a walled garden that opens to\nthe public on summer weekends. She teaches grafting every March, when the\nvillage hall fills with knives, raffia and strong tea.\nBefore she took to fruit she repaired clocks, which may explain her patience with\ntrees that take seven years to answer a question. She writes a short column\nfor a gardening society and keeps a notebook for every tree she has planted.\nShe lives with two dogs and more jars than she can label. Readers who\nfind a mistake are warmly asked to tell her.\n\nColophon\nThe fruit drawn on the cover of this handbook is a medlar, an old relative of the apple that is picked late and eaten soft. It was\ncommon in farmhouse gardens for a long time and then nearly forgotten.\nThe drawing was made with a dip pen from a branch cut in the author's own garden.\nThe handbook was set in a plain serif face, with headings in small capitals\nand tables in a narrow face so that long variety names fit on one line.\nPrinting was done on uncoated paper that takes pencil notes well,\nbecause a book about orchards should be written in.\n\n";

// @520000: a body chapter past 0.85 whose text cites a page ("page 112") and carries page footers.
const BODY_PAGE_CITES_520000 =
  'yield_per_tree = total_weight / tree_count\n)\n\nTable 4-2 lists what one row of young trees gave over three autumns.\n\n97\n\n|\n\nChapter 4: Weighing the Harvest\n\n[image #7: page 112, "Table 4-2. Crates filled by each tree in the lower row"]\n\fTable 4-2. Crates filled by each tree\nin the lower row\nA single good autumn says very little about a tree. Weigh every crate as it leaves the row, write the figure down before you carry it indoors, and compare the same tree across several years. A tree that crops heavily and then rests is behaving normally. Here is a\nshort way to even out the swings:\n# Average each tree over all the years on record\nby_tree = harvest.groupby("tree")["crates"].mean()\n# Flag the trees that gave nothing in the latest year\nresting = harvest[harvest["year"] == harvest["year"].max()]\nresting = resting[resting["crates"] == 0]\n# A resting tree keeps its place, but look at it again after pruning\n\n';

describe("index pages under an outline Index heading (#722)", () => {
  it("the wrapped-entry chunk at @574000 is back_index", () => {
    expect(classifyChunk(INDEX_WRAPPED_574000, place(574_000, "Index"))).toBe("back_index");
  });

  it("the wrapped sub-entry chunk at @582000 is back_index", () => {
    expect(classifyChunk(INDEX_WRAPPED_582000, place(582_000, "Index"))).toBe("back_index");
  });

  it("the About the Author chunk at @596000 stays body, though it starts in the Index section", () => {
    expect(classifyChunk(ABOUT_THE_AUTHOR_596000, place(596_000, "Index"))).toBe("body");
  });
});

describe("guards: unchanged behaviour (#722)", () => {
  it("a body chapter past 0.85 whose prose cites page numbers stays body", () => {
    expect(classifyChunk(BODY_PAGE_CITES_520000, place(520_000, "Chapter 4. Weighing the Harvest"))).toBe("body");
  });

  it("a chapter titled Indexes or Indexing stays body past 0.85", () => {
    expect([
      classifyChunk(BODY_PAGE_CITES_520000, place(520_000, "Indexes")),
      classifyChunk(BODY_PAGE_CITES_520000, place(520_000, "Indexing")),
    ]).toEqual(["body", "body"]);
  });
});

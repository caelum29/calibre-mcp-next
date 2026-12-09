// Seam: the ISBN scan (pure), #460: each candidate says whether an "ISBN" label preceded it and
// carries a snippet of the text around it; the ranking and the limit are extractIsbns's own.
import { describe, expect, it } from "vitest";
import { extractIsbns, scanIsbns } from "../../../src/domain/book/extract-isbn.js";

const CLEAN_CODE = "9780132350884";
const DUNE_LIKE = "9780306406157";

describe("scanIsbns", () => {
  it("says an ISBN printed after the label is labeled, and one printed bare is not", () => {
    const text = `Barcode ${CLEAN_CODE} on the back.\n\nPublished 2020. ISBN ${DUNE_LIKE}. Printed in Ukraine.`;
    expect(scanIsbns(text).map(({ isbn, labeled }) => ({ isbn, labeled }))).toEqual([
      { isbn: DUNE_LIKE, labeled: true },
      { isbn: CLEAN_CODE, labeled: false },
    ]);
  });

  it("gives the text around the ISBN as printed, white space collapsed", () => {
    const text = "First edition 2020.\n  ISBN 978-0-306-40615-7\n  Printed in Ukraine";
    const [candidate] = scanIsbns(text);
    expect(candidate?.snippet).toBe("First edition 2020. ISBN 978-0-306-40615-7 Printed in Ukraine");
  });

  it("keeps a snippet short: 40 characters of the text each side of the ISBN", () => {
    const text = `${"a".repeat(500)} ISBN ${DUNE_LIKE} ${"b".repeat(500)}`;
    const [candidate] = scanIsbns(text);
    expect(candidate?.snippet).toBe(`${"a".repeat(34)} ISBN ${DUNE_LIKE} ${"b".repeat(39)}`);
  });

  it("ranks and limits as extractIsbns does", () => {
    const text = `1 ${CLEAN_CODE}\n2 ISBN 0306406152\n3 ISBN ${DUNE_LIKE}`;
    expect(scanIsbns(text, 2).map((c) => c.isbn)).toEqual(extractIsbns(text, 2));
  });

  it("trims the white space a window starts or ends with", () => {
    const text = `\n\n   ISBN ${DUNE_LIKE}\n\n   `;
    expect(scanIsbns(text)[0]?.snippet).toBe(`ISBN ${DUNE_LIKE}`);
  });
});

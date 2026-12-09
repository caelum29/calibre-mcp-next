// The candidates of a Book's text from the places the add path looks in (#460): a short text whole;
// a long one by its first and last 20,000 characters, then a labelled ISBN anywhere; labelled first.
import { describe, expect, it } from "vitest";
import { isbnCandidatesInText } from "../../../src/domain/book/file-probe.js";

const FRONT = "9780306406157";
const TAIL = "9780132350884";
const MIDDLE = "9781491950357";
const filler = (n: number): string => "lorem ipsum ".repeat(Math.ceil(n / 12)).slice(0, n);

describe("isbnCandidatesInText", () => {
  it("scans a short text whole", () => {
    expect(isbnCandidatesInText(`Barcode ${FRONT} here`).map((c) => c.isbn)).toEqual([FRONT]);
  });

  it("reads a text of exactly 20,000 characters whole, and a longer one by its ends", () => {
    const exact = `${filler(20_000 - 15)} ${FRONT} `;
    expect(exact).toHaveLength(20_000);
    expect(isbnCandidatesInText(exact).map((c) => c.isbn)).toEqual([FRONT]);
    const middleBare = `${filler(30_000)} ${MIDDLE} ${filler(30_000)}`;
    expect(isbnCandidatesInText(middleBare)).toEqual([]);
  });

  it("finds a bare ISBN in the first and in the last 20,000 characters of a long text", () => {
    const text = `${FRONT} ${filler(30_000)} ${MIDDLE} ${filler(30_000)} ${TAIL}`;
    expect(isbnCandidatesInText(text).map((c) => c.isbn)).toEqual([FRONT, TAIL]);
  });

  it("ranks a labelled ISBN of the ends before a bare one", () => {
    const text = `${FRONT} ${filler(30_000)} ISBN ${TAIL}`;
    expect(isbnCandidatesInText(text).map(({ isbn, labeled }) => ({ isbn, labeled }))).toEqual([
      { isbn: TAIL, labeled: true },
      { isbn: FRONT, labeled: false },
    ]);
  });

  it("takes a labelled ISBN from the middle only when the ends give none, as an ad's is never the Book's own", () => {
    const middle = `${filler(30_000)} ISBN ${MIDDLE} ${filler(30_000)}`;
    expect(isbnCandidatesInText(middle).map((c) => c.isbn)).toEqual([MIDDLE]);
    expect(isbnCandidatesInText(`${FRONT} ${middle}`).map((c) => c.isbn)).toEqual([FRONT]);
  });

  it("keeps the first sighting of an ISBN, with its own snippet", () => {
    const text = `first ISBN ${FRONT} ${filler(30_000)} last ${FRONT}`;
    expect(isbnCandidatesInText(text)).toEqual([
      { isbn: FRONT, labeled: true, snippet: expect.stringContaining("first ISBN") },
    ]);
  });

  it("lists an ISBN once, and keeps at most the limit", () => {
    const text = `${FRONT} ${filler(30_000)} ${FRONT} ${TAIL}`;
    expect(isbnCandidatesInText(text).map((c) => c.isbn)).toEqual([FRONT, TAIL]);
    expect(isbnCandidatesInText(`${FRONT} ${filler(30_000)} ISBN ${TAIL}`, 1).map((c) => c.isbn)).toEqual([TAIL]);
  });
});

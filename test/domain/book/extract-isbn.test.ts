import { describe, expect, it } from "vitest";
import { extractIsbns } from "../../../src/domain/book/extract-isbn.js";

describe("extractIsbns", () => {
  it("finds a labeled ISBN-13 with hyphens", () => {
    expect(extractIsbns("Foo\nISBN-13: 978-0-306-40615-7\nBar")).toEqual(["9780306406157"]);
  });

  it("finds a labeled ISBN-10 (incl. X) and normalizes it", () => {
    expect(extractIsbns("ISBN: 1-55860-832-X")).toEqual(["155860832X"]);
  });

  it("finds a bare 13-digit ISBN without a label", () => {
    expect(extractIsbns("published 9780306406157 by someone")).toContain("9780306406157");
  });

  it("rejects digit runs that fail the checksum", () => {
    // 9780306406158 has a bad EAN check digit; 1234567890 is not a valid ISBN-10.
    expect(extractIsbns("ISBN 9780306406158 and 1234567890 here")).toEqual([]);
  });

  it("dedupes and ranks labeled before bare, honoring the limit", () => {
    const text = "9780306406157 ... ISBN: 0-306-40615-2 ... 9780306406157";
    const out = extractIsbns(text, 5);
    expect(out).toEqual(["0306406152", "9780306406157"]); // labeled first, then bare, no dupes
    expect(extractIsbns(text, 1)).toHaveLength(1);
  });

  it("prefers ISBN-13 over ISBN-10 when both are labeled", () => {
    const text = "ISBN-10: 0-306-40615-2\nISBN-13: 978-0-306-40615-7";
    expect(extractIsbns(text)[0]).toBe("9780306406157");
  });

  it("rejects all-same-digit runs that fool the ISBN-10 checksum", () => {
    // 1111111111 and 0000000000 both satisfy Σ i·dᵢ ≡ 0 (mod 11) but are never real ISBNs.
    expect(extractIsbns("ISBN 1111111111 or 0000000000")).toEqual([]);
  });

  it("rejects a 13-digit run without a Bookland prefix (977/978/979)", () => {
    // 1234567890128 has a valid EAN-13 check digit but is not an ISBN (prefix 123).
    expect(extractIsbns("barcode 1234567890128 here")).toEqual([]);
  });

  it("honors a restricted prefix set (excludes an otherwise-valid 978 ISBN)", () => {
    // 9780306406157 is a valid ISBN-13, but 978 is not in the allowed set here.
    expect(extractIsbns("ISBN 978-0-306-40615-7", 5, { prefixes: ["979"] })).toEqual([]);
    expect(extractIsbns("ISBN 978-0-306-40615-7", 5, { prefixes: ["978", "979"] })).toEqual(["9780306406157"]);
  });

  it("admits a configured non-default prefix (e.g. a future GS1 980 block)", () => {
    // 9800000000007 has a valid EAN-13 check digit; prefix 980 is not Bookland-default.
    expect(extractIsbns("ISBN 980-0-000-00000-7")).toEqual([]);
    expect(extractIsbns("ISBN 980-0-000-00000-7", 5, { prefixes: ["980"] })).toEqual(["9800000000007"]);
  });

  it("labeledOnly keeps tagged ISBNs and skips bare digit runs", () => {
    expect(extractIsbns("published 9780306406157 by someone", 5, { labeledOnly: true })).toEqual([]);
    expect(extractIsbns("ISBN: 978-0-306-40615-7", 5, { labeledOnly: true })).toEqual(["9780306406157"]);
  });
});

// #198: Pragmatic Bookshelf PDFs end with "You May Be Interested In…" ad pages that list other
// titles' ISBNs; those must never be taken as the book's own ISBN.
describe("extractIsbns — ad/catalog listings (#198)", () => {
  const AD = "You May Be Interested In…\nA Common-Sense Guide to Data Structures and Algorithms\nJay Wengrow\n";

  it("skips an ISBN in a '(NNN pages) ISBN: … $NN' ad entry", () => {
    expect(extractIsbns(`${AD}(218 pages) ISBN: 9781680502442 $45.95\n`)).toEqual([]);
  });

  it("skips the ad ISBN in labeledOnly mode too", () => {
    expect(extractIsbns(`${AD}(218 pages) ISBN: 9781680502442 $45.95`, 5, { labeledOnly: true })).toEqual([]);
  });

  it("keeps the book's own ISBN when ad entries follow it", () => {
    const text = `Copyright page\nISBN-13: 978-0-306-40615-7\n...\n${AD}(218 pages) ISBN: 9781680502442 $45.95`;
    expect(extractIsbns(text)).toEqual(["9780306406157"]);
  });

  it("skips several price-tagged ISBNs listed close together (catalog page)", () => {
    const text =
      "More from us\nSome Book\nISBN: 978-1-68050-635-8 $39.95\n" + "Another Book\nISBN: 978-1-61729-454-9 $49.99\n";
    expect(extractIsbns(text)).toEqual([]);
  });

  it("keeps a single price-tagged ISBN (a back cover, not a catalog)", () => {
    expect(extractIsbns("ISBN: 978-0-306-40615-7 $39.99")).toEqual(["9780306406157"]);
  });

  it("keeps a back-cover ISBN printed after the price", () => {
    expect(extractIsbns("US $59.99 CAN $74.99\nISBN: 978-0-306-40615-7")).toEqual(["9780306406157"]);
  });

  it("keeps print + ebook ISBNs of a copyright page (no prices, no page counts)", () => {
    const text = "ISBN 978-0-306-40615-7 (paperback)\nISBN 978-1-68050-635-8 (ebook)";
    expect(extractIsbns(text)).toEqual(["9780306406157", "9781680506358"]);
  });

  it("does not treat a page count far before the ISBN as an ad entry", () => {
    const text = `Printed book (300 pages).${" filler".repeat(40)}\nISBN: 978-0-306-40615-7`;
    expect(extractIsbns(text)).toEqual(["9780306406157"]);
  });
});

describe("extractIsbns — ad/catalog edge cases (#198)", () => {
  it("skips an ad entry that starts the scanned text", () => {
    expect(extractIsbns("(218 pages) ISBN: 9781680502442 $45.95")).toEqual([]);
  });

  it("ignores a page count on the previous line (same-line ad entries only)", () => {
    expect(extractIsbns("Hardcover (300 pages)\nISBN: 978-0-306-40615-7")).toEqual(["9780306406157"]);
  });

  it("detects a catalog page deep inside a long text (ads sit at the end of a book)", () => {
    const text =
      `${"x".repeat(5000)}\nSome Book\nISBN: 978-1-68050-635-8 $39.95\n` +
      "Another Book\nISBN: 978-1-61729-454-9 $49.99\n";
    expect(extractIsbns(text)).toEqual([]);
  });

  it("keeps price-tagged ISBNs that are far apart (not one catalog page)", () => {
    const text = `ISBN: 978-0-306-40615-7 $39.99\n${"x".repeat(3000)}\nISBN: 978-1-68050-635-8 $45.95`;
    expect(extractIsbns(text)).toEqual(["9780306406157", "9781680506358"]);
  });
});

// #308: typeset books print an ISBN with Unicode hyphens or dashes instead of the ASCII "-".
describe("extractIsbns — Unicode hyphens (#308)", () => {
  it.each([
    ["U+2010 HYPHEN", "\u2010"],
    ["U+2011 NON-BREAKING HYPHEN", "\u2011"],
    ["U+2012 FIGURE DASH", "\u2012"],
    ["U+2013 EN DASH", "\u2013"],
    ["U+2212 MINUS SIGN", "\u2212"],
  ])("finds a labelled and a bare ISBN-13 printed with %s", (_name, dash) => {
    const printed = ["978", "0", "306", "40615", "7"].join(dash);
    expect(extractIsbns(`ISBN: ${printed}`, 5, { labeledOnly: true })).toEqual(["9780306406157"]);
    expect(extractIsbns(`published ${printed} by someone`)).toEqual(["9780306406157"]);
  });

  it("takes a Unicode hyphen inside the label too", () => {
    expect(extractIsbns("ISBN\u201113: 978-0-306-40615-7", 5, { labeledOnly: true })).toEqual(["9780306406157"]);
  });
});

const labelled = (text: string): string[] => extractIsbns(text, 5, { labeledOnly: true });

// #308: the digit run takes in a page number or a second ISBN printed next to a labelled ISBN.
describe("extractIsbns — a number next to a labelled ISBN (#308)", () => {
  it.each([
    ["a page number and a chapter title", "ISBN: 978-0-306-40615-7 2 Chapter", "9780306406157"],
    ["a two-digit number after an ISBN-10", "ISBN 0-306-40615-2 12", "0306406152"],
    ["a year", "ISBN 978-0-306-40615-7 2019", "9780306406157"],
    ["a page number on the next line", "ISBN 978-0-306-40615-7\n2\nChapter", "9780306406157"],
    ["a number before it", "ISBN 2 978-0-306-40615-7", "9780306406157"],
    ["a long number after it", "ISBN 0-306-40615-2 12345678901234567890123456789", "0306406152"],
  ])("finds the ISBN next to %s", (_case, text, isbn) => {
    expect(labelled(text)).toEqual([isbn]);
  });

  it("finds both forms printed on one line, ISBN-13 first", () => {
    expect(labelled("ISBN 978-0-306-40615-7 0-306-40615-2")).toEqual(["9780306406157", "0306406152"]);
    expect(labelled("ISBN 0-306-40615-2 978-0-306-40615-7")).toEqual(["9780306406157", "0306406152"]);
  });

  it("finds two ISBN-13s printed on one line, in order of appearance", () => {
    expect(labelled("ISBN 978-1-68050-635-8 978-0-306-40615-7")).toEqual(["9781680506358", "9780306406157"]);
  });

  it("reads each digit group once: no ISBN-10 from the tail of an ISBN-13 and the page number", () => {
    // 306-40615-7 7 is a checksum-valid ISBN-10 made of the ISBN-13's tail and page 7.
    expect(labelled("ISBN 978-0-306-40615-7 7")).toEqual(["9780306406157"]);
  });

  it("does not cut a digit group in two", () => {
    expect(labelled("ISBN 97803064061572")).toEqual([]);
    expect(labelled("ISBN 12 03064061527")).toEqual([]);
  });

  it("finds nothing when the check digit is wrong and a page number follows", () => {
    expect(extractIsbns("ISBN 978-0-306-40615-8 2")).toEqual([]);
  });

  it("never cuts a run of exactly 13 digits, which is a wrong number and not an ISBN with a neighbour", () => {
    // 0-306-40615-2 is valid, but 978-0-306-40615-2 is one printed number with a wrong check digit.
    expect(extractIsbns("ISBN 978-0-306-40615-2")).toEqual([]);
  });

  it("measures an ad entry on the ISBN, not on the run around it", () => {
    expect(labelled("(218 pages) ISBN: 978-1-68050-244-2 3 Title")).toEqual([]);
    const catalog = "ISBN: 12 978-1-68050-635-8 $39.95\nAnother Book\nISBN: 12 978-1-61729-454-9 $49.99";
    expect(labelled(catalog)).toEqual([]);
  });
});

// #308: without a label only a Bookland ISBN-13 is cut out of a longer run; number tables would give
// checksum-valid ISBN-10s about one time in eleven.
describe("extractIsbns — a number next to a bare ISBN (#308)", () => {
  it.each([
    ["before it", "12 978-0-306-40615-7"],
    ["after it", "978-0-306-40615-7 2 Chapter"],
    ["on the next line", "978-0-306-40615-7\n2\nChapter"],
    ["before it, where the first 13 digits end inside the ISBN", "12 3456 789 978-0-306-40615-7"],
  ])("finds the ISBN-13 with a number %s", (_case, text) => {
    expect(extractIsbns(text)).toEqual(["9780306406157"]);
  });

  it("never cuts an ISBN-10 out of a longer bare run", () => {
    expect(extractIsbns("12 0-306-40615-2 7")).toEqual([]);
    expect(extractIsbns("0-306-40615-2 2019")).toEqual([]);
  });

  it("cuts only an ISBN-13 with an allowed prefix", () => {
    // 1234567890128 has a valid EAN-13 check digit; prefix 123 is not Bookland.
    expect(extractIsbns("12 1234567890128 7")).toEqual([]);
    expect(extractIsbns("12 978-0-306-40615-7", 5, { prefixes: ["979"] })).toEqual([]);
  });

  it("does not take the end of a word as the end of the ISBN", () => {
    expect(extractIsbns("12 978-0-306-40615-7th")).toEqual([]);
  });

  it("ranks a labelled ISBN before an ISBN-13 cut from a bare run", () => {
    const text = "12 978-1-68050-635-8\nISBN 978-0-306-40615-7 2 Chapter";
    expect(extractIsbns(text)).toEqual(["9780306406157", "9781680506358"]);
  });
});

describe("extractIsbns — the run is scanned on after a cut ISBN (#308)", () => {
  it("does not read the tail of a cut ISBN-13 as an ISBN-10", () => {
    // 1-68050-635-8 alone is a checksum-valid ISBN-10; two priced ISBNs side by side would be a catalog.
    expect(extractIsbns("2 2019   1234 978 1 68050 635 8")).toEqual(["9781680506358"]);
    expect(extractIsbns("2 2019   1234 978 1 68050 635 8 $39.95")).toEqual(["9781680506358"]);
  });

  it("finds nothing in a labelled number glued to a word", () => {
    expect(extractIsbns("ISBN 97803064061572abc")).toEqual([]);
  });
});

describe("extractIsbns — overlapping ISBN-10s in a labelled run (#308)", () => {
  it("keeps the printed ISBN-10 when the number before it makes another valid one", () => {
    // 6 0-306-40615 is a checksum-valid ISBN-10 by chance.
    expect(labelled("ISBN 6 0-306-40615-2")).toEqual(["6030640615", "0306406152"]);
  });
});

// #308, decided by Artem: the Unicode dashes join a labelled run and a bare ISBN-13, never a bare
// ISBN-10, since year and page ranges would give checksum-valid ones.
describe("extractIsbns — Unicode dashes and a bare ISBN-10 (#308)", () => {
  it.each([
    ["a year range and a number", "1998\u20132004 18"],
    ["two page ranges", "12\u201314 117\u2013104"],
    ["a bare ISBN-10 printed with dashes", "0\u2013306\u201340615\u20132"],
  ])("finds nothing in %s", (_case, text) => {
    expect(extractIsbns(text)).toEqual([]);
  });

  it("still finds a labelled ISBN-10 printed with dashes", () => {
    expect(extractIsbns("ISBN 0\u2013306\u201340615\u20132")).toEqual(["0306406152"]);
  });

  it("still finds a bare ISBN-10 printed with hyphens next to a dash and a number", () => {
    expect(extractIsbns("0-306-40615-2 \u2013 12")).toEqual(["0306406152"]);
  });

  it("finds a bare ISBN-13 printed with dashes next to a number", () => {
    expect(extractIsbns("12 978\u20130\u2013306\u201340615\u20137")).toEqual(["9780306406157"]);
  });

  it("does not read the tail of an ISBN-13 as an ISBN-10 when only its first separator is a dash", () => {
    expect(extractIsbns("978\u20131 68050 635 8")).toEqual(["9781680506358"]);
  });
});

describe("extractIsbns — a bare ISBN-10 apart from an ISBN-13 (#308)", () => {
  it("keeps both when they share no digit", () => {
    expect(extractIsbns("0306406152 in print, 9781680506358 as an ebook")).toEqual(["9781680506358", "0306406152"]);
  });

  it("ranks a labelled ISBN-13 cut from its run before a bare one printed earlier", () => {
    const text = "9781617294549 and ISBN 978-0-306-40615-7 2";
    expect(extractIsbns(text)).toEqual(["9780306406157", "9781617294549"]);
  });
});

describe("extractIsbns — a bare ISBN-10 next to a labelled number (#308)", () => {
  it("keeps the printed ISBN-10 when the label's match ends inside it", () => {
    // The match holds 10 digits: 6, then 030640615; 6030640615 is checksum-valid by chance.
    expect(extractIsbns("ISBN  6        \n 0306406152")).toEqual(["6030640615", "0306406152"]);
  });
});

// #306: a catalogue URL names another book by its ISBN as a path segment.
describe("extractIsbns — an ISBN in a URL path (#306)", () => {
  it.each([
    ["between slashes after a domain", "see example.com/library/view/other-book/9780306406157/ for more"],
    ["at the end of a URL with a scheme", "see https://example.com/library/view/other-book/9780306406157 for more"],
    ["at the end of a www URL and the text", "see www.example.com/library/view/other-book/978-0-306-40615-7"],
  ])("drops it %s", (_case, text) => {
    expect(extractIsbns(text)).toEqual([]);
  });

  it.each([
    ["right after the domain", "see example.com/library/view/other-book/9780306406157 for more"],
    ["before a sentence's full stop", "see https://example.com/library/view/other-book/9780306406157."],
    ["in brackets", "(see https://example.com/library/view/other-book/0-306-40615-2)"],
    ["before a query string", "see https://example.com/library/view/other-book/9780306406157?ref=toc"],
    ["before a fragment", "see https://example.com/library/view/other-book/9780306406157#toc"],
  ])("drops it %s", (_case, text) => {
    expect(extractIsbns(text)).toEqual([]);
  });

  it("drops it in a URL near the start of a long text", () => {
    const text = `see example.com/library/view/other-book/9780306406157/ for more\n${"Chapter text. ".repeat(40)}`;
    expect(extractIsbns(text)).toEqual([]);
  });

  it("finds the labelled ISBN after such a URL", () => {
    const text = "see example.com/library/view/other-book/9780306406157/ for more\nISBN 978-5-4461-0512-0";
    expect(extractIsbns(text)).toEqual(["9785446105120"]);
  });

  it("keeps an ISBN in a query string", () => {
    expect(extractIsbns("errata.csp?isbn=9780306406157")).toEqual(["9780306406157"]);
  });

  // Publishers print the Book's own ISBN in links to its page or its free ebook.
  it.each([
    ["right after the domain", "source code at www.example.com/9780306406157"],
    ["after a path", "visit https://example.link/free-ebook/9780306406157"],
  ])("keeps an ISBN in another URL %s", (_case, text) => {
    expect(extractIsbns(text)).toEqual(["9780306406157"]);
  });

  it("keeps an ISBN after a slash that is no URL", () => {
    expect(extractIsbns("Print/9780306406157/2019")).toEqual(["9780306406157"]);
  });
});

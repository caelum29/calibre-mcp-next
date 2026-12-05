// The ISBN eval (#236): the add path's ISBN scan run over every Book of a Library, each Book sorted
// into a bucket against its stored ISBN. The stored ISBN is not ground truth (some were typed by
// hand), so the buckets are for a human to review, never a pass/fail.
import { describe, expect, expectTypeOf, it } from "vitest";
import type { ContentServerWrites } from "../../src/app/ports/content-server.js";
import { ISBN_SCAN_BOUND } from "../../src/app/add-books.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import {
  evaluateIsbns,
  outPathOutside,
  renderCounts,
  renderReport,
  type IsbnEvalPorts,
} from "../../scripts/lib/isbn-eval.mjs";
import { aBook } from "../fakes/builders.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";

const LIBRARY = "Programming_Books";
const PADDING = "x".repeat(200);

/** A converter that fails on a file reading TIMEOUT, as a scan past its budget does. */
const extractor = () =>
  new FakeTextExtractor((file) => {
    const text = new TextDecoder().decode(file.bytes);
    if (text !== "TIMEOUT") return ok({ text, converter: "ebook-convert" });
    return err({ code: "conversion_timeout", retryable: true, format: file.format, seconds: 30 });
  });

/** One Library whose Books' EPUB (or the Format given) holds the text given. */
function libraryOf(books: { title: string; isbn?: string; text: string; format?: string }[]) {
  const built = books.map(({ title, isbn, format }) =>
    aBook({ title, formats: [format ?? "EPUB"], identifiers: isbn === undefined ? {} : { isbn } }),
  );
  const files = Object.fromEntries(
    built.map((book, i) => [
      formatFileKey(LIBRARY, book.id, book.formats[0] ?? ""),
      new TextEncoder().encode(books[i]?.text ?? ""),
    ]),
  );
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIBRARY })] },
    books: { [LIBRARY]: built },
    files,
  });
}

const ONE_PER_BUCKET = [
  // ISBN-10 with hyphens stored, its ISBN-13 printed: the same ISBN (ADR-0033)
  { title: "Agrees", isbn: "0-306-40615-2", text: "Copyright 2024\nISBN 978-0-306-40615-7\n" },
  {
    title: "Disagrees",
    isbn: "9780596006624",
    text: `${PADDING}\nPrinted in USA. ISBN: 1-55860-832-X. All rights.\n${PADDING}`,
  },
  { title: "Found only", text: "ISBN 0132350882" },
  { title: "Stored only", isbn: "9780132350884", text: "A book with no number in its front matter." },
  { title: "Neither", text: "Nothing here either." },
  { title: "Scanned", isbn: "9780306406157", text: "", format: "PDF" },
  { title: "Too slow", text: "TIMEOUT" },
  { title: "Spreadsheet", text: "", format: "XLSX" },
];

describe("evaluateIsbns", () => {
  it("puts each Book in its bucket, an ISBN-10 and its ISBN-13 agreeing", async () => {
    const server = libraryOf(ONE_PER_BUCKET);
    const result = await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY });

    expect(result.ok && result.value.counts).toEqual({
      agree: 1,
      disagreeStoredInText: 0,
      disagreeStoredNotInText: 1,
      foundNoneStored: 1,
      storedNoneFound: 1,
      neither: 1,
      noText: 3,
    });
    const books = result.ok ? result.value.books : [];
    expect(books.map(({ title, bucket }) => [title, bucket])).toEqual([
      ["Agrees", "agree"],
      ["Disagrees", "disagreeStoredNotInText"],
      ["Found only", "foundNoneStored"],
      ["Stored only", "storedNoneFound"],
      ["Neither", "neither"],
      ["Scanned", "noText"],
      ["Too slow", "noText"],
      ["Spreadsheet", "noText"],
    ]);
  });

  it("gives a disagreeing Book both ISBNs and the text around the one found", async () => {
    const server = libraryOf(ONE_PER_BUCKET);
    const result = await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY });

    const disagree = result.ok ? result.value.books.find((b) => b.bucket === "disagreeStoredNotInText") : undefined;
    expect(disagree).toMatchObject({ stored: "9780596006624", found: "155860832X" });
    expect(disagree?.context).toContain("Printed in USA. ISBN: 1-55860-832-X. All rights.");
    // 80 characters each side of the ISBN as printed, no more
    expect(disagree?.context).toHaveLength(80 + "1-55860-832-X".length + 80);
  });

  it("names the error code of a Book with no text", async () => {
    const server = libraryOf(ONE_PER_BUCKET);
    const result = await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY });

    const codes = result.ok
      ? result.value.books.filter((b) => b.bucket === "noText").map((b) => [b.title, b.error])
      : [];
    expect(codes).toEqual([
      ["Scanned", "no_text_layer"],
      ["Too slow", "conversion_timeout"],
      ["Spreadsheet", "no_extractable_format"],
    ]);
  });

  it("extracts with the add path's bound", async () => {
    const server = libraryOf(ONE_PER_BUCKET.slice(0, 2));
    const scan = extractor();
    await evaluateIsbns({ server, extractor: scan }, { libraryId: LIBRARY });

    expect(scan.bounds).toEqual([ISBN_SCAN_BOUND, ISBN_SCAN_BOUND]);
  });

  it("goes on past a Book whose download fails, under no text with its code", async () => {
    const server = libraryOf(ONE_PER_BUCKET.slice(0, 2));
    const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };
    server.failDownloadWith(timeout);
    const result = await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY });

    expect(result.ok && result.value.books.map((b) => [b.title, b.bucket, b.error])).toEqual([
      ["Agrees", "noText", "timeout"],
      ["Disagrees", "noText", "timeout"],
    ]);
  });

  it("reads every Book of a Library larger than one page", async () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ title: `Book ${i}`, text: "ISBN 0132350882" }));
    const result = await evaluateIsbns({ server: libraryOf(many), extractor: extractor() }, { libraryId: LIBRARY });

    expect(result.ok && result.value.counts.foundNoneStored).toBe(450);
  });

  it("reads only the first Books when given a limit", async () => {
    const result = await evaluateIsbns(
      { server: libraryOf(ONE_PER_BUCKET), extractor: extractor() },
      { libraryId: LIBRARY, limit: 3 },
    );

    expect(result.ok && result.value.books.map((b) => b.title)).toEqual(["Agrees", "Disagrees", "Found only"]);
  });

  it("fails when the Library's Books cannot be listed", async () => {
    const server = libraryOf(ONE_PER_BUCKET);
    const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };
    server.failSearchWith(timeout);

    expect(await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY })).toEqual(err(timeout));
  });

  it("writes nothing to Calibre", async () => {
    const server = libraryOf(ONE_PER_BUCKET);
    await evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY });

    expect([server.writes, server.uploads, server.deletions]).toEqual([[], [], []]);
    // the ports take no write port at all
    expectTypeOf<IsbnEvalPorts[keyof IsbnEvalPorts]>().not.toExtend<ContentServerWrites>();
  });
});

describe("outPathOutside", () => {
  const where = { repoRoot: "/work/calibre-mcp-next", cwd: "/home/artem" };

  it.each([
    ["a file in the repository", "/work/calibre-mcp-next/reports/isbn.md"],
    ["the repository itself", "/work/calibre-mcp-next"],
    ["a relative path into it", "../../work/calibre-mcp-next/isbn.md"],
  ])("refuses %s", (_label, out) => {
    expect(outPathOutside(out, where).ok).toBe(false);
  });

  it.each([
    ["an absolute path elsewhere", "/home/artem/reports/isbn.md", "/home/artem/reports/isbn.md"],
    ["a relative path, against the working directory", "isbn.md", "/home/artem/isbn.md"],
    [
      "a sibling whose name starts with the repository's",
      "/work/calibre-mcp-next-reports/isbn.md",
      "/work/calibre-mcp-next-reports/isbn.md",
    ],
  ])("takes %s", (_label, out, absolute) => {
    expect(outPathOutside(out, where)).toEqual(ok(absolute));
  });
});

describe("the report", () => {
  it("lists every Book under its bucket in the file, and only counts on stdout", async () => {
    const result = await evaluateIsbns(
      { server: libraryOf(ONE_PER_BUCKET), extractor: extractor() },
      { libraryId: LIBRARY },
    );
    if (!result.ok) throw new Error("the eval failed");

    const file = renderReport(result.value);
    for (const { title } of ONE_PER_BUCKET) expect(file).toContain(title);
    expect(file).toContain("Printed in USA. ISBN: 1-55860-832-X.");
    expect(file).toContain("conversion_timeout");

    const stdout = renderCounts(result.value.counts);
    expect(stdout).toBe(
      [
        "agree: 1",
        "disagree, stored in text: 0",
        "disagree, stored not in text: 1",
        "found, none stored: 1",
        "stored, none found: 1",
        "neither: 1",
        "no text: 3",
        "",
      ].join("\n"),
    );
    for (const { title } of ONE_PER_BUCKET) expect(stdout).not.toContain(title);
  });
});

/** The eval of one fake Library, with the TIMEOUT-aware extractor. */
const run = (server: FakeContentServer, limit?: number) =>
  evaluateIsbns({ server, extractor: extractor() }, { libraryId: LIBRARY, limit });

describe("evaluateIsbns, edge cases", () => {
  it("counts a Book whose lookup fails under no text with its code", async () => {
    const server = libraryOf(ONE_PER_BUCKET.slice(0, 1));
    server.failBookWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const result = await run(server);

    const id = result.ok ? result.value.books[0]?.id : undefined;
    // the title is unknown: the Book is named by its id
    expect(result.ok && result.value.books.map((b) => [b.title, b.bucket, b.error])).toEqual([
      [`#${id}`, "noText", "unreachable"],
    ]);
  });

  it("takes a blank stored ISBN for none", async () => {
    const result = await run(libraryOf([{ title: "Blank", isbn: "  ", text: "ISBN 0132350882" }]));

    expect(result.ok && result.value.books.map((b) => [b.bucket, b.stored])).toEqual([["foundNoneStored", undefined]]);
  });

  it("takes text of only white space for no text layer", async () => {
    const result = await run(libraryOf([{ title: "Blank pages", text: " \n\f \n" }]));

    expect(result.ok && result.value.books.map((b) => [b.bucket, b.error])).toEqual([["noText", "no_text_layer"]]);
  });

  it("takes a PDF whose text is a cover title of 150 characters for no text layer (#307)", async () => {
    const cover = "LIGHTHOUSE \n\f".repeat(15);
    const result = await run(libraryOf([{ title: "Scanned cover", text: cover, format: "PDF" }]));

    expect(result.ok && result.value.books.map((b) => [b.bucket, b.error])).toEqual([["noText", "no_text_layer"]]);
  });

  it("finds the text around an ISBN-10 printed with a lower-case check character", async () => {
    const text = "Copyright. ISBN 1-55860-832-x. Printed";
    const result = await run(libraryOf([{ title: "Lower x", isbn: "9780132350884", text }]));

    expect(result.ok && result.value.books[0]?.context).toBe(text);
  });

  it("stops at the limit inside a later page", async () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ title: `Book ${i}`, text: "ISBN 0132350882" }));
    const result = await run(libraryOf(many), 250);

    expect(result.ok && result.value.books).toHaveLength(250);
  });

  it("reports progress after each Book", async () => {
    const progress: [number, number][] = [];
    await evaluateIsbns(
      { server: libraryOf(ONE_PER_BUCKET.slice(0, 2)), extractor: extractor() },
      { libraryId: LIBRARY, onProgress: (done, total) => progress.push([done, total]) },
    );

    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});

describe("outPathOutside, the refusal", () => {
  it("names the path and why", () => {
    const refused = outPathOutside("/repo/isbn.md", { repoRoot: "/repo", cwd: "/" });

    expect(refused).toEqual(
      err("/repo/isbn.md is inside the repository: the report holds Library titles and text, write it elsewhere"),
    );
  });
});

describe("evaluateIsbns, disagree split (#295)", () => {
  // the page lists the print and the EPUB edition; the scan takes the first, Calibre stores the other
  const FORMATS_PAGE = "ISBN 978-1-55860-832-0 (paperback)\nISBN {stored} (EPUB)\nAll rights reserved.";

  it.each([
    ["as a hyphenated ISBN-13", "978-0-306-40615-7"],
    ["as an ISBN-10 with spaces", "0 306 40615 2"],
  ])("puts a Book whose stored ISBN is printed %s under stored in text", async (_label, printed) => {
    const text = FORMATS_PAGE.replace("{stored}", printed);
    const result = await run(libraryOf([{ title: "Two formats", isbn: "0306406152", text }]));

    expect(result.ok && result.value.books.map((b) => [b.bucket, b.found])).toEqual([
      ["disagreeStoredInText", "9781558608320"],
    ]);
  });

  it("puts a Book whose stored ISBN is nowhere in the text under stored not in text", async () => {
    const text = "ISBN 978-1-55860-832-0 (paperback)\nAll rights reserved.";
    const result = await run(libraryOf([{ title: "Another book", isbn: "0306406152", text }]));

    expect(result.ok && result.value.books.map((b) => b.bucket)).toEqual(["disagreeStoredNotInText"]);
  });

  it("puts a Book whose stored ISBN fails its checksum under stored not in text, even printed as stored", async () => {
    const text = FORMATS_PAGE.replace("{stored}", "0306406153");
    const result = await run(libraryOf([{ title: "Typo", isbn: "0306406153", text }]));

    expect(result.ok && result.value.books.map((b) => b.bucket)).toEqual(["disagreeStoredNotInText"]);
  });

  it("keeps the context around the found ISBN for stored in text", async () => {
    const text = FORMATS_PAGE.replace("{stored}", "978-0-306-40615-7");
    const result = await run(libraryOf([{ title: "Two formats", isbn: "0306406152", text }]));

    expect(result.ok && result.value.books[0]?.context).toBe(text.slice(0, "ISBN 978-1-55860-832-0".length + 80));
  });
});

describe("renderReport", () => {
  /** The header and alignment rows of every bucket's table. */
  const TABLE_HEAD = ["| # | Title | Stored (ISBN-13) | Found (ISBN-13) | Note |", "|---:|---|---|---|---|"];
  const ONE_EACH = {
    agree: 1,
    disagreeStoredInText: 1,
    disagreeStoredNotInText: 1,
    foundNoneStored: 1,
    storedNoneFound: 1,
    neither: 1,
    noText: 1,
  };

  it("tables the counts and each bucket's Books, ISBNs as ISBN-13, error and context in Note (#295)", () => {
    const file = renderReport({
      libraryId: "Lib",
      books: [
        { id: 1, title: "A", bucket: "agree", stored: "0306406152", found: "9780306406157" },
        {
          id: 7,
          title: "G",
          bucket: "disagreeStoredInText",
          stored: "0306406152",
          found: "9781558608320",
          context: "y",
        },
        {
          id: 2,
          title: "B",
          bucket: "disagreeStoredNotInText",
          stored: "9780596006624",
          found: "155860832X",
          context: "x\n  ISBN 1-55860-832-X\ty",
        },
        { id: 3, title: "C", bucket: "foundNoneStored", found: "0132350882" },
        { id: 4, title: "D", bucket: "storedNoneFound", stored: "0-306-40615-2" },
        { id: 5, title: "E", bucket: "neither" },
        { id: 6, title: "F", bucket: "noText", stored: "9780306406157", error: "no_text_layer" },
      ],
      counts: ONE_EACH,
    });

    expect(file).toBe(
      [
        "# ISBN eval of Lib",
        "",
        "| bucket | Books |",
        "|---|---:|",
        "| agree | 1 |",
        "| disagree, stored in text | 1 |",
        "| disagree, stored not in text | 1 |",
        "| found, none stored | 1 |",
        "| stored, none found | 1 |",
        "| neither | 1 |",
        "| no text | 1 |",
        "",
        "## agree (1)",
        "",
        ...TABLE_HEAD,
        "| 1 | A | 9780306406157 | 9780306406157 |  |",
        "",
        "## disagree, stored in text (1)",
        "",
        ...TABLE_HEAD,
        "| 7 | G | 9780306406157 | 9781558608320 | y |",
        "",
        "## disagree, stored not in text (1)",
        "",
        ...TABLE_HEAD,
        "| 2 | B | 9780596006624 | 9781558608320 | x ISBN 1-55860-832-X y |",
        "",
        "## found, none stored (1)",
        "",
        ...TABLE_HEAD,
        "| 3 | C |  | 9780132350884 |  |",
        "",
        "## stored, none found (1)",
        "",
        ...TABLE_HEAD,
        "| 4 | D | 9780306406157 |  |  |",
        "",
        "## neither (1)",
        "",
        ...TABLE_HEAD,
        "| 5 | E |  |  |  |",
        "",
        "## no text (1)",
        "",
        ...TABLE_HEAD,
        "| 6 | F | 9780306406157 |  | no_text_layer |",
        "",
      ].join("\n"),
    );
  });

  it("keeps a row whole when a title or context holds | or a line break (#295)", () => {
    const file = renderReport({
      libraryId: "Lib",
      books: [
        {
          id: 2,
          title: "Pipes | and\nbreaks",
          bucket: "disagreeStoredNotInText",
          stored: "9780596006624",
          found: "155860832X",
          context: "left | right\r\nISBN 1-55860-832-X",
        },
      ],
      counts: {
        ...ONE_EACH,
        agree: 0,
        disagreeStoredInText: 0,
        foundNoneStored: 0,
        storedNoneFound: 0,
        neither: 0,
        noText: 0,
      },
    });

    expect(file.split("\n").filter((line) => line.startsWith("| 2 |"))).toEqual([
      String.raw`| 2 | Pipes \| and breaks | 9780596006624 | 9781558608320 | left \| right ISBN 1-55860-832-X |`,
    ]);
  });

  it("gives an empty bucket its heading with (0) and no table (#295)", () => {
    const file = renderReport({
      libraryId: "Lib",
      books: [{ id: 5, title: "E", bucket: "neither" }],
      counts: {
        ...ONE_EACH,
        agree: 0,
        disagreeStoredInText: 0,
        disagreeStoredNotInText: 0,
        foundNoneStored: 0,
        storedNoneFound: 0,
        noText: 0,
      },
    });

    expect(file).toContain("## agree (0)\n\n## disagree, stored in text (0)\n\n");
  });
});

describe("review findings (#236)", () => {
  it("refuses a folder of the repository whose name starts with two dots", () => {
    expect(outPathOutside("/repo/..reports/isbn.md", { repoRoot: "/repo", cwd: "/" }).ok).toBe(false);
  });

  it("takes the context from the ISBN as printed, not from inside a longer digit run", async () => {
    const text = `order 50306406152 shipped. ${PADDING} ISBN 0306406152 here`;
    const result = await run(libraryOf([{ title: "Run", isbn: "9780132350884", text }]));

    expect(result.ok && result.value.books[0]?.context).toBe(`${PADDING.slice(-74)} ISBN 0306406152 here`);
  });
});

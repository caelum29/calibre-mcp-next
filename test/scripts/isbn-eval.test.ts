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
      disagree: 1,
      foundNoneStored: 1,
      storedNoneFound: 1,
      neither: 1,
      noText: 3,
    });
    const books = result.ok ? result.value.books : [];
    expect(books.map(({ title, bucket }) => [title, bucket])).toEqual([
      ["Agrees", "agree"],
      ["Disagrees", "disagree"],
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

    const disagree = result.ok ? result.value.books.find((b) => b.bucket === "disagree") : undefined;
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
        "disagree: 1",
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

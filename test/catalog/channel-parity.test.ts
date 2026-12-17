// Channel parity (ADR-0010) over every listed tool: each scenario's structuredContent facts are in
// its text, and Book text the text fences is fenced in structuredContent too. The checkers are also
// run on broken fixtures, which must fail and name the field. The other direction, a line only the
// text carries, is checked against ADR-0010's table where it has one (calibre_find_books, #678).
import { readFileSync } from "node:fs";
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { untrustedFence } from "../../src/domain/book-text/untrusted-fence.js";
import { toolOk } from "../../src/tools/kit/result.js";
import type { ToolResult } from "../../src/tools/kit/types.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { fakeNonce } from "../fakes/fake-nonce-source.js";
import { fenceGaps, listedTextOnlyLines, parityGaps, textOnlyLines, toolParityGaps } from "./channel-parity.js";
import { SCENARIOS } from "./scenarios.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(ports: Parameters<typeof connectStdio>[2], extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, ports);
  open.push(connected);
  return connected.client;
}

const textOf = (content: unknown[]): string =>
  content.map((c) => (typeof c === "object" && c !== null && "text" in c ? String(c.text) : "")).join("\n");

@Injectable()
class HiddenBookIdTool {
  @Tool({
    name: "calibre_fixture_hidden_id",
    outputSchema: z.object({ books: z.array(z.object({ id: z.number(), title: z.string() })) }),
  })
  run(): ToolResult {
    return toolOk("Found 1 Book: Pride and Prejudice.", { books: [{ id: 146, title: "Pride and Prejudice" }] });
  }
}

describe("parityGaps", () => {
  it("passes when every string and number is in the text", () => {
    expect(
      parityGaps({ libraries: [{ id: "Work", count: 40, isDefault: false }] }, "- Work (Library ID Work): 40 Books"),
    ).toEqual([]);
  });

  it("names the path of a Book id the text never mentions", () => {
    expect(parityGaps({ books: [{ id: 146, title: "Emma" }] }, "Book 1460: Emma")).toEqual(["$.books[0].id 146"]);
  });

  it("matches strings as whole tokens and compares long free text on a prefix", () => {
    expect(parityGaps({ id: "Work" }, "Workshop")).toEqual(['$.id "Work"']);
    expect(parityGaps({ message: `${"x".repeat(60)}tail` }, `${"x".repeat(60)}…`)).toEqual([]);
  });
});

describe("toolParityGaps", () => {
  it("drops only the gaps the tool leaves out on purpose", () => {
    const structured = { sort: "title", query: "tags:x", books: [{ sort_key: "2026" }] };
    expect(toolParityGaps("calibre_find_books", structured, "Showing 0 Books")).toEqual([
      '$.query "tags:x"',
      '$.books[0].sort_key "2026"',
    ]);
    expect(toolParityGaps("calibre_find_books", { sort: "newest" }, "Showing 0 Books")).toEqual(['$.sort "newest"']);
    expect(toolParityGaps("calibre_get_book", structured, "Showing 0 Books")).toEqual([
      '$.sort "title"',
      '$.query "tags:x"',
      '$.books[0].sort_key "2026"',
    ]);
  });
});

const fenced = (nonce: string, text: string): string => untrustedFence(nonce).wrap(text);

describe("parityGaps over fenced leaves", () => {
  it("looks for a fenced leaf's text, not its delimiters, so one text fence can hold many leaves", () => {
    const text = `Outline:\n${fenced(fakeNonce(1), "0. Chapter One\n1. Chapter Two")}`;
    expect(
      parityGaps({ titles: [fenced(fakeNonce(1), "Chapter One"), fenced(fakeNonce(1), "Chapter Two")] }, text),
    ).toEqual([]);
    expect(parityGaps({ title: fenced(fakeNonce(1), "Chapter Nine") }, text)).toEqual([
      `$.title ${JSON.stringify(fenced(fakeNonce(1), "Chapter Nine"))}`,
    ]);
  });
});

describe("multi-line fenced leaves (#147)", () => {
  const text = `Outline:\n${fenced(fakeNonce(1), "0. level 1: Chapter One\n1. level 1: Chapter Two")}\nChapter Nine is not listed.`;

  it("pass when each line sits in a text fence with the same nonce", () => {
    const titles = fenced(fakeNonce(1), "Chapter One\nChapter Two");
    expect([parityGaps({ titles }, text), fenceGaps({ titles }, text)]).toEqual([[], []]);
  });

  it("fail naming the line the text does not show inside that fence", () => {
    const titles = fenced(fakeNonce(1), "Chapter One\nChapter Nine");
    expect(parityGaps({ titles }, text)).toEqual(['$.titles line 1 "Chapter Nine"']);
    expect(fenceGaps({ titles }, text)).toEqual([
      `$.titles line 1 "Chapter Nine": fenced with nonce ${fakeNonce(1)}, but the text does not show it inside that fence`,
    ]);
  });

  it("fail every line when the text's fence has another nonce", () => {
    const titles = fenced(fakeNonce(2), "Chapter One\nChapter Two");
    expect(parityGaps({ titles }, text)).toEqual(['$.titles line 0 "Chapter One"', '$.titles line 1 "Chapter Two"']);
  });

  it("matches an 8-digit nonce, as the NonceSource gives", () => {
    const short = `Outline:\n${fenced("0123abcd", "0. Chapter One\n1. Chapter Two")}`;
    const titles = fenced("0123abcd", "Chapter One\nChapter Two");
    expect([parityGaps({ titles }, short), fenceGaps({ titles }, short)]).toEqual([[], []]);
    expect(fenceGaps({ titles: "Chapter One" }, short)).toHaveLength(1);
  });
});

describe("fenceGaps", () => {
  const text = `Book 8: Emma\n${fenced(fakeNonce(1), "It is a truth universally acknowledged.")}`;

  it("names a leaf the text shows only inside the fence, when structuredContent leaves it bare", () => {
    expect(fenceGaps({ snippets: ["It is a truth universally acknowledged."] }, text)).toEqual([
      '$.snippets[0] "It is a truth universally acknowledged.": Book text fenced in the text must carry the same fence in structuredContent (wrap it with the result\'s UntrustedFence, as calibre_read_book does)',
    ]);
  });

  it("passes the leaf wrapped with the text's fence", () => {
    expect(fenceGaps({ snippets: [fenced(fakeNonce(1), "It is a truth universally acknowledged.")] }, text)).toEqual(
      [],
    );
  });

  it("names a fenced leaf the text does not show inside a fence with its nonce", () => {
    expect(fenceGaps({ snippet: fenced(fakeNonce(2), "It is a truth") }, text)).toEqual([
      `$.snippet: fenced with nonce ${fakeNonce(2)}, but the text does not show it inside that fence`,
    ]);
    expect(fenceGaps({ title: fenced(fakeNonce(1), "Emma") }, text)).toEqual([
      `$.title: fenced with nonce ${fakeNonce(1)}, but the text does not show it inside that fence`,
    ]);
  });

  it("leaves alone a leaf the text also shows outside any fence", () => {
    expect(fenceGaps({ id: 8, title: "Emma", word: "truth" }, `${text}\nThe truth about Emma.`)).toEqual([]);
  });
});

describe("channel parity over the catalog", () => {
  it("has a scenario for every listed tool", async () => {
    const client = await connect({ settings: { ...fakeSettings, writeEnabled: true } });
    const listed = (await client.listTools()).tools.map((t) => t.name);
    expect(listed.filter((name) => !SCENARIOS.some((s) => s.tool === name))).toEqual([]);
  });

  it.each(SCENARIOS.map((s) => [`${s.tool}, ${s.title}`, s] as const))(
    "%s: text carries structuredContent",
    async (_, scenario) => {
      const client = await connect({
        server: scenario.server(),
        settings: scenario.settings ?? fakeSettings,
        providerOverrides: scenario.ports?.() ?? [],
      });
      const result = await client.callTool({ name: scenario.tool, arguments: scenario.args });
      expect(toolParityGaps(scenario.tool, result.structuredContent, textOf(result.content))).toEqual([]);
    },
  );

  it.each(SCENARIOS.map((s) => [`${s.tool}, ${s.title}`, s] as const))(
    "%s: Book text fenced in the text is fenced in structuredContent",
    async (_, scenario) => {
      const client = await connect({
        server: scenario.server(),
        settings: scenario.settings ?? fakeSettings,
        providerOverrides: scenario.ports?.() ?? [],
      });
      const result = await client.callTool({ name: scenario.tool, arguments: scenario.args });
      const gaps = fenceGaps(result.structuredContent, textOf(result.content));
      expect(gaps.map((gap) => `${scenario.tool}: ${gap}`)).toEqual([]);
    },
  );

  it("fails a deliberately broken fixture tool whose Book id is only in structuredContent", async () => {
    const client = await connect({}, [HiddenBookIdTool]);
    const result = await client.callTool({ name: "calibre_fixture_hidden_id", arguments: {} });
    const gaps = parityGaps(result.structuredContent, textOf(result.content));
    expect(gaps.map((gap) => `calibre_fixture_hidden_id: ${gap}`)).toEqual([
      "calibre_fixture_hidden_id: $.books[0].id 146",
    ]);
  });
});

// Three Books at two per page: every line but a listed one names a title, the Library ID or a Cursor.
async function pageOfTwoBooks() {
  const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
  const books = ["Eric", "Mort", "Sourcery"].map((title) => aBook({ title }));
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
  });
  const client = await connect({ server });
  const result = await client.callTool({ name: "calibre_find_books", arguments: { limit: 2 } });
  expect(result.isError).toBeFalsy();
  return { structured: result.structuredContent, text: textOf(result.content) };
}

describe("lines only the text carries (#678)", () => {
  const adr = readFileSync(
    new URL("../../docs/adr/0010-results-readable-in-both-channels.md", import.meta.url),
    "utf8",
  );
  const listed = listedTextOnlyLines(adr);

  it("the table lists one line, of calibre_find_books", () => {
    expect([...listed].map(([tool, lines]) => [tool, lines.length])).toEqual([["calibre_find_books", 1]]);
  });

  it("a page of 2 Books carries the listed line in its text alone, and no other", async () => {
    const { structured, text } = await pageOfTwoBooks();
    expect(textOnlyLines(structured, text)).toEqual(listed.get("calibre_find_books") ?? []);
  });

  it("a second line the text alone carries is named", async () => {
    const { structured, text } = await pageOfTwoBooks();
    expect(textOnlyLines(structured, `${text}\nAnother line.`)).toContain("Another line.");
  });

  it("reads the rows under the heading only", () => {
    const document = [
      "## Lines only the text carries",
      "| Tool | Line | When |",
      "| --- | --- | --- |",
      "| `calibre_a` | `First.` | always |",
      "## Another section",
      "| `calibre_b` | `Second.` | never |",
    ].join("\n");
    expect([...listedTextOnlyLines(`# Doc\n${document}`)]).toEqual([["calibre_a", ["First."]]]);
  });
});

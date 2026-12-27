// MCP client seam (#524): calibre_update_book takes author_sort, and the author_sort_mismatch line of
// calibre_check_metadata names the call that applies its fix. Over the Test library fake, whose
// Book 4 has a hand-set author sort.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { testLibraryFake } from "../fakes/test-library-fake.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server = testLibraryFake(), writeEnabled = true): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled },
  });
  open.push(connected);
  return connected.client;
}

async function call(client: Connected["client"], name: string, args: JsonObject) {
  const result = await client.callTool({ name, arguments: args });
  const text = z
    .array(z.object({ text: z.string() }))
    .parse(result.content)
    .map((c) => c.text)
    .join("\n");
  expect(result.isError, text).toBeFalsy();
  expect(toolParityGaps(name, result.structuredContent, text)).toEqual([]);
  return { text, structured: result.structuredContent };
}

const HAND_SET = "Hamilton, Alexander";
const COMPUTED = "Hamilton, Alexander & Jay, John & Madison, James";

const checkSort = (client: Connected["client"], bookId = 4) =>
  call(client, "calibre_check_metadata", { book_ids: [bookId], checks: ["author_sort_mismatch"] });

const sortLine =
  `- Book 4: The Federalist Papers — author_sort_mismatch (info): author_sort "${HAND_SET}" differs from ` +
  `"${COMPUTED}". Fix: Verify first: an author sort set by hand may well be right. ` +
  `Apply: calibre_update_book with book_id 4, author_sort "${COMPUTED}".`;

describe("calibre_update_book with author_sort (#524)", () => {
  it("sets the sort and lists it before and after, in both channels", async () => {
    const { text, structured } = await call(await connect(), "calibre_update_book", {
      book_id: 4,
      author_sort: COMPUTED,
    });
    expect(structured).toEqual({
      library_id: "test-library",
      book_id: 4,
      title: "The Federalist Papers",
      changed: [{ field: "author_sort", before: HAND_SET, after: COMPUTED }],
      confirmed_by_reread: false,
    });
    expect(text).toBe(
      [
        "Updated Book 4 in Library test-library: The Federalist Papers. Changed: author_sort.",
        `- author_sort: "${HAND_SET}" → "${COMPUTED}"`,
      ].join("\n"),
    );
  });

  it("is a parameter of calibre_update_book alone", async () => {
    const { tools } = await (await connect()).listTools();
    const parameters = (name: string) =>
      Object.keys(tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {});
    expect(parameters("calibre_update_book")).toContain("author_sort");
    expect(parameters("calibre_update_books")).not.toContain("author_sort");
  });
});

describe("calibre_check_metadata's author_sort_mismatch fix (#524)", () => {
  it("names calibre_update_book and the call that applies it", async () => {
    const { text, structured } = await checkSort(await connect());
    expect(text.split("\n")).toContain(sortLine);
    expect(structured).toMatchObject({
      issues: [{ fix: { tool: "calibre_update_book", changes: { author_sort: COMPUTED } } }],
    });
  });

  it("gives a change that calibre_update_book takes, after which the check passes", async () => {
    const client = await connect();
    const fixes = z.object({
      issues: z.array(
        z.object({ book_id: z.number(), fix: z.object({ changes: z.object({ author_sort: z.string() }) }) }),
      ),
    });
    const { issues } = fixes.parse((await checkSort(client)).structured);
    expect(issues).toHaveLength(1);
    for (const { book_id, fix } of issues) {
      await call(client, "calibre_update_book", { book_id, author_sort: fix.changes.author_sort });
    }
    expect((await checkSort(client)).structured).toMatchObject({ issues: [] });
  });

  it("keeps the call beside the writes-off note, as for identifiers", async () => {
    const { text } = await checkSort(await connect(testLibraryFake(), false));
    expect(text.split("\n")).toContain(sortLine);
    expect(text).toContain("Writes are off, so calibre_update_book is not listed");
  });

  it("fences a long author sort in the call", async () => {
    const author = `Ann ${"b".repeat(201)}`;
    const library = aLibrary({ id: "My_Books", name: "My Books" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [{ ...aBook({ id: 7, title: "Emma", authors: [author] }), authorSort: "Wrong" }] },
    });
    const { text } = await checkSort(await connect(server), 7);
    const nonce = /\[untrusted ([0-9a-f]{8,})\]/.exec(text)?.[1] ?? "";
    const expected = JSON.stringify(`${"b".repeat(201)}, Ann`);
    expect(text).toContain(
      `Apply: calibre_update_book with book_id 7, author_sort [untrusted ${nonce}]\n${expected}\n[/untrusted ${nonce}].`,
    );
  });
});

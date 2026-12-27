// Use-case seam (#575, ADR-0047): the last page of a Folder import that added Books names
// calibre_check_metadata over them. Its query, run through the check, selects exactly the run's Books;
// a run that added nothing and a page before the last name no next call.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { checkMetadata } from "../../src/app/check-metadata.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { formatAddBooks } from "../../src/domain/write/add-books.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const SHELF = "/books/Shelf";
const HELD = "Dune";
/** Each file's bytes are its own name, so no two are a same_file. */
const textFor = (name: string): string => `text of ${name}`;

/** A Library that holds Dune as Book 5, and a Shelf whose files are read in 20 s each: two per page. */
function world(names: string[]) {
  const clock = new ManualClock();
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [aBook({ id: 5, title: HELD, authors: ["Ann Author"] })] },
    matches: { [testLibrary.id]: { [`title:"${HELD}"`]: [5] } },
    uploads: Object.fromEntries(names.map((name) => [name, { title: name, authors: ["Ann Author"] }])),
  });
  // a file named "…dune…" holds the Book the Library already has; every other file is a new one
  const titleOf = (name: string): string => (name.includes("dune") ? HELD : name.replace(".epub", " story"));
  const files = new FakeLocalFiles({
    roots: ["/books"],
    files: Object.fromEntries(names.map((name) => [`${SHELF}/${name}`, textFor(name)])),
  });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep(20_000);
    return ok({ text: new TextDecoder().decode(file.bytes), converter: "ebook-convert" });
  });
  const metadata = new FakeMetadataReader(
    Object.fromEntries(names.map((name) => [textFor(name), { title: titleOf(name), authors: ["Ann Author"] }])),
  );
  const libraries = createLibraryResolver({ server });
  const ports = {
    server,
    writes: server,
    libraries,
    files,
    extractor,
    metadata,
    clock,
    signer: new FakeSigner(),
    items: createCategoryItems({ server }),
  };
  const add = (request: Partial<AddBooksRequest>) =>
    addBooks(ports, { library: testLibrary.id, allowDuplicate: false, ...request });
  const check = (query: string) =>
    checkMetadata(
      { server, libraries, extractor, clock, settings: { writeEnabled: true } },
      { library: testLibrary.id, query, limit: 100 },
    );
  return { add, check };
}

type Added = Awaited<ReturnType<typeof addBooks>>;

const reportOf = (result: Added) => {
  if (!result.ok) throw new Error(`expected a report, got ${JSON.stringify(result)}`);
  return result.value;
};
const textOf = (result: Added): string => formatAddBooks(reportOf(result), (title) => title);
const lastLine = (result: Added): string => textOf(result).split("\n").at(-1) ?? "";
const addedIds = (...results: Added[]): number[] =>
  results.flatMap((result) => reportOf(result).files.flatMap((f) => (f.outcome === "added" ? [f.bookId] : [])));

function cursorOf(result: Added): string {
  const { page } = reportOf(result);
  if (!page || !("nextCursor" in page)) throw new Error(`expected a Cursor, got ${JSON.stringify(page)}`);
  return page.nextCursor;
}

describe("addBooks, the next call after a Folder import", () => {
  it("ends the last page with one line naming the check of the new Books and the duplicate search", async () => {
    const { add } = world(["a.epub", "b.epub"]);

    const result = await add({ folder: SHELF });

    expect([reportOf(result).checkQuery, lastLine(result)]).toEqual([
      "id:>=6",
      'Next: calibre_check_metadata with library_id test-library and query "id:>=6" checks the metadata of the ' +
        "new Books and lists each problem with its fix; then calibre_find_duplicates with the same library_id " +
        "and query finds duplicate books among them, against the whole Library.",
    ]);
  });

  it("gives a query that makes calibre_check_metadata check exactly the Books of the run", async () => {
    const { add, check } = world(["a.epub", "b.epub", "c.epub", "dune.epub", "e.epub"]);

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });
    const last = await add({ cursor: cursorOf(second) });
    const run = await check(reportOf(last).checkQuery ?? "");

    const checked = run.ok ? run.value : undefined;
    expect([
      checked?.matched,
      [...new Set(checked?.issues.map((issue) => issue.bookId))].toSorted((a, b) => a - b),
    ]).toEqual([4, addedIds(first, second, last)]);
  });

  it("says nothing on a page before the last", async () => {
    const { add } = world(["a.epub", "b.epub", "c.epub"]);

    const first = await add({ folder: SHELF });

    expect([reportOf(first).checkQuery, textOf(first).includes("calibre_check_metadata")]).toEqual([undefined, false]);
  });

  it("names the first Book added when the pages before and after it added none", async () => {
    const { add } = world(["dune-1.epub", "dune-2.epub", "e.epub", "f.epub", "g-dune.epub"]);

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });
    const last = await add({ cursor: cursorOf(second) });

    expect([addedIds(first), reportOf(last).checkQuery]).toEqual([[], "id:>=6"]);
  });

  it("skips a duplicate that comes before the first Book added on the same page", async () => {
    const { add } = world(["dune.epub", "e.epub"]);

    const result = await add({ folder: SHELF });

    expect(reportOf(result).checkQuery).toBe("id:>=6");
  });

  it("has no line when the run added no Book", async () => {
    const { add } = world(["dune-1.epub", "dune-2.epub"]);

    const result = await add({ folder: SHELF });

    expect([reportOf(result).checkQuery, textOf(result).includes("calibre_check_metadata")]).toEqual([
      undefined,
      false,
    ]);
  });
});

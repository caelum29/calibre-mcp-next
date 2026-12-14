// Use-case seam (#573, ADR-0047): a file of a folder whose bytes equal an earlier file of it is not
// uploaded and is reported same_file, naming the earlier one, also when that one was on an earlier
// page or was itself refused or a duplicate. Over FakeContentServer, a FakeLocalFiles folder and a
// manual clock; a file is hashed only when an earlier one has its size, and no hash is in the Cursor.
import { afterEach, describe, expect, it, vi } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { formatAddBooks } from "../../src/domain/write/add-books.js";
import { decodeCursor, encodeCursor } from "../../src/domain/kernel/cursor.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles, type FakeLocalFilesOptions } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const SHELF = "/books/Shelf";

interface World {
  /** File contents by name in the folder; a file's text is its content. */
  files: Record<string, string>;
  secondsPerFile?: number;
  /** Books in the Library before the run, found by their titles. */
  books?: ReturnType<typeof aBook>[];
  local?: Partial<FakeLocalFilesOptions>;
}

function world(given: World) {
  const clock = new ManualClock();
  const books = given.books ?? [];
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: books },
    matches: { [testLibrary.id]: Object.fromEntries(books.map((b) => [`title:"${b.title}"`, [b.id]])) },
    // Calibre reads the same title the file holds
    uploads: Object.fromEntries(
      Object.entries(given.files).map(([name, title]) => [name, { title, authors: ["Ann Author"] }]),
    ),
  });
  const files = new FakeLocalFiles({
    roots: ["/books"],
    files: Object.fromEntries(Object.entries(given.files).map(([name, content]) => [`${SHELF}/${name}`, content])),
    ...given.local,
  });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep((given.secondsPerFile ?? 1) * 1000);
    const text = new TextDecoder().decode(file.bytes);
    return text === "broken"
      ? err({ code: "file_corrupted", retryable: false, format: file.format, detail: "not a zip file" })
      : ok({ text, converter: "ebook-convert" });
  });
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(given.files).map((title) => [title, { title, authors: ["Ann Author"] }])),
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
  return { server, files, extractor, add };
}

type Added = Awaited<ReturnType<typeof addBooks>>;

const filesOf = (result: Added) => (result.ok ? result.value.files : []);
const outcomesOf = (result: Added): [string, string][] => filesOf(result).map((f) => [f.path, f.outcome]);
const pageOf = (result: Added) => (result.ok ? result.value.page : undefined);
const uploadedBy = (server: FakeContentServer): string[] => server.uploads.map((u) => u.name);
const textOf = (result: Added): string => (result.ok ? formatAddBooks(result.value, (title) => title) : "");

function cursorOf(result: Added): string {
  const page = pageOf(result);
  if (!page || !("nextCursor" in page)) throw new Error(`expected a Cursor, got ${JSON.stringify(result)}`);
  return page.nextCursor;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("addBooks, two files of a folder with the same bytes (#573)", () => {
  it("adds the first and reports the second as same_file, naming the first, with no scan or upload for it", async () => {
    const { server, extractor, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" } });

    const result = await add({ folder: SHELF });

    expect(filesOf(result)).toEqual([
      expect.objectContaining({ path: "a.epub", outcome: "added" }),
      { path: "b.epub", outcome: "same_file", sameAs: "a.epub" },
    ]);
    expect([uploadedBy(server), extractor.calls.length]).toEqual([["a.epub"], 1]);
  });

  it("finds the earlier file on an earlier page, and counts same_file in the run's totals", async () => {
    const { server, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" }, secondsPerFile: 60 });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });

    expect(filesOf(second)).toEqual([{ path: "b.epub", outcome: "same_file", sameAs: "a.epub" }]);
    expect(pageOf(second)).toEqual({
      totals: { added: 1, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0, sameFile: 1 },
      unconfirmed: [],
    });
    expect(uploadedBy(server)).toEqual(["a.epub"]);
  });

  it("names the first of three copies", async () => {
    const { add } = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha", "c.epub": "Alpha" } });

    expect(filesOf(await add({ folder: SHELF })).slice(1)).toEqual([
      { path: "b.epub", outcome: "same_file", sameAs: "a.epub" },
      { path: "c.epub", outcome: "same_file", sameAs: "a.epub" },
    ]);
  });

  it("adds both files of equal size and different bytes", async () => {
    const { add } = world({ files: { "a.epub": "Alpha", "b.epub": "Bravo" } });

    expect(outcomesOf(await add({ folder: SHELF }))).toEqual([
      ["a.epub", "added"],
      ["b.epub", "added"],
    ]);
  });

  it("reports same_file when the earlier file was refused", async () => {
    const { add } = world({ files: { "a.epub": "broken", "b.epub": "broken" } });

    expect(outcomesOf(await add({ folder: SHELF }))).toEqual([
      ["a.epub", "refused"],
      ["b.epub", "same_file"],
    ]);
  });

  it("reports same_file when the earlier file was a duplicate, with no search for the second", async () => {
    const books = [aBook({ id: 50, title: "Alpha", authors: ["Ann Author"] })];
    const one = world({ files: { "a.epub": "Alpha" }, books });
    const two = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" }, books });
    await one.add({ folder: SHELF });

    const result = await two.add({ folder: SHELF });

    expect(outcomesOf(result)).toEqual([
      ["a.epub", "duplicate"],
      ["b.epub", "same_file"],
    ]);
    expect(two.server.searches).toEqual(one.server.searches);
  });

  it("does not upload the second with allow_duplicate either", async () => {
    const { server, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" } });

    const result = await add({ folder: SHELF, allowDuplicate: true });

    expect([outcomesOf(result).at(1), uploadedBy(server)]).toEqual([["b.epub", "same_file"], ["a.epub"]]);
  });

  it("leaves a call with paths as it was: both files go to the Library's own check", async () => {
    const { add } = world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" } });

    const result = await add({ paths: [`${SHELF}/a.epub`, `${SHELF}/b.epub`] });

    expect(filesOf(result).map((f) => f.outcome)).toEqual(["added", "duplicate"]);
  });
});

describe("addBooks, which files of a folder it reads again and hashes (#573)", () => {
  it("reads a file with a unique size once, and hashes none", async () => {
    const digest = vi.spyOn(crypto.subtle, "digest");
    const { files, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Charlie", "c.epub": "Delta Force" } });

    await add({ folder: SHELF });

    expect([files.read, digest.mock.calls.length]).toEqual([
      [`${SHELF}/a.epub`, `${SHELF}/b.epub`, `${SHELF}/c.epub`],
      0,
    ]);
  });

  it("reads again only the earlier file of the same size", async () => {
    const { files, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Charlie", "c.epub": "Bravo" } });

    await add({ folder: SHELF });

    expect(files.read).toEqual([`${SHELF}/a.epub`, `${SHELF}/b.epub`, `${SHELF}/c.epub`, `${SHELF}/a.epub`]);
  });
});

describe("the text of a same_file outcome (#573)", () => {
  it("names the earlier file and counts it", async () => {
    const text = textOf(await world({ files: { "a.epub": "Alpha", "b.epub": "Alpha" } }).add({ folder: SHELF }));

    expect(text).toContain("- b.epub: same_file: the same bytes as a.epub, not uploaded.");
    expect(text).toContain("1 added, 0 duplicate, 0 refused, 0 unconfirmed, 1 same_file, of 2 files.");
    expect(text).toContain("All its pages: 1 added, 0 duplicate, 0 refused, 0 unconfirmed, 1 same_file, 0 no_text.");
  });
});

describe("same_file across the pages of a run (#573)", () => {
  it("carries the same_file count in the Cursor to a later page's totals", async () => {
    const files = { "a.epub": "Alpha", "b.epub": "Alpha", "c.epub": "Bravo", "d.epub": "Charlie" };
    const { add } = world({ files, secondsPerFile: 60 });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });
    const third = await add({ cursor: cursorOf(second) });

    expect([pageOf(third)]).toEqual([
      { totals: { added: 3, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0, sameFile: 1 }, unconfirmed: [] },
    ]);
  });

  it("refuses a Cursor whose totals hold something that is no count", async () => {
    const files = { "a.epub": "Alpha", "b.epub": "Bravo" };
    const { add } = world({ files, secondsPerFile: 60 });
    const decoded = decodeCursor(cursorOf(await add({ folder: SHELF })), "calibre_add_books");
    const fields = decoded.ok ? decoded.value : {};

    const result = await add({
      cursor: encodeCursor("calibre_add_books", { ...fields, t: [1, 0, 0, 0, 0, "0"] }),
    });

    expect(result).toEqual(err({ code: "invalid_cursor", reason: "unreadable" }));
  });

  it("hashes each earlier file once in a page", async () => {
    const { files, add } = world({ files: { "a.epub": "Alpha", "b.epub": "Bravo", "c.epub": "Delta" } });

    await add({ folder: SHELF });

    expect(files.read).toEqual(["a.epub", "b.epub", "a.epub", "c.epub"].map((name) => `${SHELF}/${name}`));
  });
});

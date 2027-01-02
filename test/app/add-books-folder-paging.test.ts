// Use-case seam (#572, ADR-0047): a Folder import in pages bounded by time, over FakeContentServer, a
// FakeLocalFiles folder and a manual clock that each file's text extraction moves on. A page stops
// starting files after 40 s, takes at least one, and hands back a Cursor that resumes after its last
// file; the last page gives the whole folder's totals and lists the unconfirmed files. A Cursor of
// another Library, folder, run or tool is refused, and a file over the upload limit is never read.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { decodeCursor, encodeCursor } from "../../src/domain/kernel/cursor.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles, type FakeLocalFilesOptions } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { formatAddBooks } from "../../src/domain/write/add-books.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });
const url = "http://localhost:8080";
const SHELF = "/books/Shelf";
/** 500 MB as Calibre counts its upload limit (max_request_body_size). */
const UPLOAD_LIMIT = 500 * 1024 * 1024;

/** A file's text is its embedded title; Calibre reads the same one. */
const TITLES = {
  "a.epub": "Alpha",
  "b.epub": "Bravo",
  "c.epub": "Charlie",
  "d.epub": "Delta",
  "e.epub": "Echo",
} satisfies Record<string, string>;

const TITLE_OF = new Map(Object.entries(TITLES));

/** The files of `names` in the folder Shelf, each holding its title. */
const shelfOf = (...names: string[]): Record<string, string> =>
  Object.fromEntries(names.map((name) => [`${SHELF}/${name}`, TITLE_OF.get(name) ?? name]));

interface World {
  files?: Record<string, string>;
  /** How long each file takes: its text extraction moves the clock on by this much. */
  secondsPerFile?: number;
  /** Books in the Library before the run, found by their titles. */
  books?: ReturnType<typeof aBook>[];
  server?: FakeContentServer;
  local?: Partial<FakeLocalFilesOptions>;
}

/** A Library that finds each title once it holds the Book; ids count up from 1 in path order. */
function shelfServer(books: ReturnType<typeof aBook>[] = []): FakeContentServer {
  const held = new Map(books.map((book) => [book.title, book.id]));
  const matches = Object.values(TITLES).map((title, i) => [`title:"${title}"`, [held.get(title) ?? i + 1]]);
  return new FakeContentServer({
    info: { libraries: [testLibrary, work], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: books, [work.id]: [] },
    matches: { [testLibrary.id]: Object.fromEntries(matches) },
    uploads: Object.fromEntries(
      Object.entries(TITLES).map(([name, title]) => [name, { title, authors: ["Ann Author"] }]),
    ),
  });
}

function world(given: World = {}) {
  const clock = new ManualClock();
  const server = given.server ?? shelfServer(given.books);
  const files = new FakeLocalFiles({
    roots: ["/books"],
    files: given.files ?? shelfOf("a.epub", "b.epub", "c.epub", "d.epub", "e.epub"),
    ...given.local,
  });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep((given.secondsPerFile ?? 1) * 1000);
    const text = new TextDecoder().decode(file.bytes);
    return text === "broken"
      ? err({ code: "file_corrupted", retryable: false, format: file.format, detail: "not a zip file" })
      : ok({ text, converter: file.format === "pdf" ? "pdftotext" : "ebook-convert" });
  });
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(TITLES).map((title) => [title, { title, authors: ["Ann Author"] }])),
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
  return { server, files, add };
}

type Added = Awaited<ReturnType<typeof addBooks>>;

const pathsOf = (result: Added): string[] => (result.ok ? result.value.files.map((f) => f.path) : []);
const outcomesOf = (result: Added): [string, string][] =>
  result.ok ? result.value.files.map((f) => [f.path, f.outcome]) : [];
const pageOf = (result: Added) => (result.ok ? result.value.page : undefined);

function cursorOf(result: Added): string {
  const page = pageOf(result);
  if (!page || !("nextCursor" in page)) throw new Error(`expected a Cursor, got ${JSON.stringify(result)}`);
  return page.nextCursor;
}

const totals = (counts: Partial<Record<"added" | "duplicate" | "refused" | "unconfirmed" | "noText", number>>) => ({
  added: 0,
  duplicate: 0,
  refused: 0,
  unconfirmed: 0,
  noText: 0,
  ...counts,
});

/** The Cursor of a run over the Shelf, after its first page of two files. */
async function firstCursor(given: World = {}): Promise<string> {
  return cursorOf(await world({ secondsPerFile: 20, ...given }).add({ folder: SHELF }));
}

describe("addBooks, a folder page bounded by time", () => {
  it("gives a Cursor past an unreadable file, and the next page starts after it (#868)", async () => {
    const given = { secondsPerFile: 40, local: { locked: [`${SHELF}/a.epub`] } };

    const first = await world(given).add({ folder: SHELF });
    const next = await world(given).add({ cursor: cursorOf(first) });

    expect([outcomesOf(first), pathsOf(next)]).toEqual([
      [
        ["a.epub", "refused"],
        ["b.epub", "added"],
      ],
      ["c.epub"],
    ]);
  });

  it("stops starting files once 40 s have passed, and the Cursor resumes after the last one done", async () => {
    const { add } = world({ secondsPerFile: 15 });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });

    expect([pathsOf(first), pathsOf(second), pageOf(second)]).toEqual([
      ["a.epub", "b.epub", "c.epub"],
      ["d.epub", "e.epub"],
      { totals: totals({ added: 5 }), unconfirmed: [] },
    ]);
  });

  it("does not begin a file when exactly 40 s have passed", async () => {
    const { add } = world({ secondsPerFile: 20 });

    expect(pathsOf(await add({ folder: SHELF }))).toEqual(["a.epub", "b.epub"]);
  });

  it("takes at least one file, even one that takes longer than 40 s", async () => {
    const { add } = world({ files: shelfOf("a.epub", "b.epub"), secondsPerFile: 60 });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });

    expect([pathsOf(first), pathsOf(second), pageOf(second)]).toEqual([
      ["a.epub"],
      ["b.epub"],
      { totals: totals({ added: 2 }), unconfirmed: [] },
    ]);
  });

  it("gives a folder done in one page no Cursor, and its totals", async () => {
    const { add } = world({ files: shelfOf("a.epub", "b.epub") });

    expect(pageOf(await add({ folder: SHELF }))).toEqual({ totals: totals({ added: 2 }), unconfirmed: [] });
  });

  it("says the whole folder's ebook files on every page, and this page's no_text", async () => {
    const files = { ...shelfOf("a.epub", "b.epub", "c.epub"), [`${SHELF}/0-scan.pdf`]: " " };
    const { add } = world({ files, secondsPerFile: 30 });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });

    expect([first.ok && first.value.folder, second.ok && second.value.folder]).toEqual([
      { path: SHELF, files: 4, skipped: {}, noText: 1 },
      { path: SHELF, files: 4, skipped: {}, noText: 0 },
    ]);
  });

  it("adds up every page's outcomes on the last, and lists the unconfirmed files of all of them", async () => {
    const files = {
      ...shelfOf("a.epub", "b.epub", "e.epub"),
      [`${SHELF}/c.epub`]: "broken",
      [`${SHELF}/d.pdf`]: " ",
    };
    const books = [aBook({ id: 50, title: "Bravo", authors: ["Ann Author"] })];
    const { server, add } = world({ files, books, secondsPerFile: 20 });
    server.failNext("addBook", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });

    const first = await add({ folder: SHELF });
    const second = await add({ cursor: cursorOf(first) });
    const third = await add({ cursor: cursorOf(second) });

    expect([outcomesOf(first), outcomesOf(second), outcomesOf(third), pageOf(third)]).toEqual([
      [
        ["a.epub", "unconfirmed"],
        ["b.epub", "duplicate"],
      ],
      [
        ["c.epub", "refused"],
        ["d.pdf", "added"],
      ],
      [["e.epub", "added"]],
      { totals: totals({ added: 2, duplicate: 1, refused: 1, unconfirmed: 1, noText: 1 }), unconfirmed: ["a.epub"] },
    ]);
  });

  it("gives duplicate for the files already added when the folder runs again without the Cursor, counted once", async () => {
    const { add } = world({ files: shelfOf("a.epub", "b.epub", "c.epub"), secondsPerFile: 20 });
    await add({ folder: SHELF });

    const again = await add({ folder: SHELF });
    const rest = await add({ cursor: cursorOf(again) });

    expect([outcomesOf(again), outcomesOf(rest), pageOf(rest)]).toEqual([
      [
        ["a.epub", "duplicate"],
        ["b.epub", "duplicate"],
      ],
      [["c.epub", "added"]],
      { totals: totals({ added: 1, duplicate: 2 }), unconfirmed: [] },
    ]);
  });

  it("misses a file that appeared before the Cursor's position", async () => {
    const cursor = await firstCursor({ files: shelfOf("a.epub", "b.epub", "c.epub") });
    const later = world({ files: { ...shelfOf("a.epub", "b.epub", "c.epub"), [`${SHELF}/0.epub`]: "Zulu" } });

    expect(pathsOf(await later.add({ cursor }))).toEqual(["c.epub"]);
  });

  it("ends with the totals when the files after the Cursor's position are gone", async () => {
    const cursor = await firstCursor();
    const later = world({ files: shelfOf("a.epub", "b.epub") });

    const result = await later.add({ cursor });

    expect([pathsOf(result), pageOf(result)]).toEqual([[], { totals: totals({ added: 2 }), unconfirmed: [] }]);
  });
});

// Added after the #574 mutation run: a folder call resolves its Library for a write, as paths do (ADR-0026).
describe("addBooks, a folder naming no Library", () => {
  it("is refused while two Libraries are served, and reads no file", async () => {
    const { files, add } = world();

    const result = await add({ folder: SHELF, library: undefined });

    expect([result, files.opened]).toEqual([
      err({
        code: "library_not_found",
        reason: "write_needs_library",
        libraryId: null,
        known: ["test-library", "Work"],
      }),
      [],
    ]);
  });
});

describe("addBooks continuing a folder with its Cursor", () => {
  it("needs nothing else: the Library, the folder and allow_duplicate are the Cursor's", async () => {
    const books = [aBook({ id: 50, title: "Charlie", authors: ["Ann Author"] })];
    const { server, add } = world({ files: shelfOf("a.epub", "b.epub", "c.epub"), books, secondsPerFile: 20 });
    const first = await add({ folder: SHELF, allowDuplicate: true });

    const second = await add({ cursor: cursorOf(first), library: undefined, allowDuplicate: undefined });

    expect([outcomesOf(second), server.uploads.at(-1)]).toEqual([
      [["c.epub", "added"]],
      { libraryId: "test-library", name: "c.epub", allowDuplicate: true },
    ]);
  });

  it("accepts the folder named another way, by its real path", async () => {
    const cursor = await firstCursor();

    expect(pathsOf(await world().add({ cursor, folder: "/books/Other/../Shelf" }))).toEqual([
      "c.epub",
      "d.epub",
      "e.epub",
    ]);
  });

  it.each<[string, Partial<AddBooksRequest>, string]>([
    ["another Library", { library: work.id }, "other_library"],
    ["another folder", { folder: "/books/Other" }, "other_folder"],
    ["another allow_duplicate", { allowDuplicate: true }, "other_options"],
  ])("refuses the Cursor with %s, reading and uploading nothing", async (_, request, reason) => {
    const cursor = await firstCursor();
    const files = { ...shelfOf("a.epub", "b.epub", "c.epub"), "/books/Other/x.epub": "x" };
    const next = world({ files });

    const result = await next.add({ cursor, ...request });

    expect([result, next.files.opened, next.server.uploads]).toEqual([err({ code: "invalid_cursor", reason }), [], []]);
  });

  it("refuses another tool's Cursor, naming the tool", async () => {
    const cursor = encodeCursor("calibre_find_books", { l: testLibrary.id });

    expect(await world().add({ cursor })).toEqual(
      err({ code: "invalid_cursor", reason: "other_tool", tool: "calibre_find_books" }),
    );
  });

  it("refuses a token that does not decode, and never restarts at the beginning", async () => {
    const next = world();

    const result = await next.add({ cursor: "not-a-cursor", folder: SHELF });

    expect([result, next.files.opened]).toEqual([err({ code: "invalid_cursor", reason: "unreadable" }), []]);
  });

  it("refuses a Cursor with any of its fields changed to another type", async () => {
    const decoded = decodeCursor(await firstCursor(), "calibre_add_books");
    const fields = decoded.ok ? decoded.value : {};

    const results = await Promise.all(
      Object.keys(fields).map((key) =>
        world().add({ cursor: encodeCursor("calibre_add_books", { ...fields, [key]: null }) }),
      ),
    );

    expect(results.length).toBeGreaterThan(0);
    expect(results).toEqual(results.map(() => err({ code: "invalid_cursor", reason: "unreadable" })));
  });

  it("checks the folder against the Add roots again", async () => {
    const cursor = await firstCursor();
    const next = world({ local: { roots: ["/elsewhere"] } });

    expect(await next.add({ cursor })).toEqual(err({ code: "path_not_allowed", path: SHELF, roots: ["/elsewhere"] }));
  });

  it("refuses a cursor beside paths as invalid_input, before anything is read", async () => {
    const cursor = await firstCursor();
    const next = world();

    const result = await next.add({ cursor, paths: [`${SHELF}/a.epub`] });

    expect([result, next.files.walked, next.files.opened]).toEqual([
      err({ code: "invalid_input", reason: "cursor_and_paths" }),
      [],
      [],
    ]);
  });
});

describe("addBooks, a file over Calibre's upload limit in a folder", () => {
  it("refuses it as upload_too_large without reading it, and takes a file of exactly the limit", async () => {
    const sizes = { [`${SHELF}/a.epub`]: UPLOAD_LIMIT + 1, [`${SHELF}/b.epub`]: UPLOAD_LIMIT };
    const { server, files, add } = world({ files: shelfOf("a.epub", "b.epub"), local: { sizes } });

    const result = await add({ folder: SHELF });

    expect(outcomesOf(result)).toEqual([
      ["a.epub", "refused"],
      ["b.epub", "added"],
    ]);
    expect(result.ok && result.value.files[0]).toMatchObject({ error: { code: "upload_too_large" } });
    expect([files.opened, server.uploads.map((u) => u.name)]).toEqual([[`${SHELF}/b.epub`], ["b.epub"]]);
  });

  it("spends none of the page's time on it", async () => {
    const sizes = { [`${SHELF}/a.epub`]: UPLOAD_LIMIT + 1 };
    const { add } = world({ files: shelfOf("a.epub", "b.epub", "c.epub"), local: { sizes }, secondsPerFile: 60 });

    expect(pathsOf(await add({ folder: SHELF }))).toEqual(["a.epub", "b.epub"]);
  });
});

/** LocalFiles whose walk alone uses up a page's time. */
class SlowWalk extends FakeLocalFiles {
  constructor(private readonly clock: ManualClock) {
    super({ roots: ["/books"], files: shelfOf("a.epub", "b.epub") });
  }

  override async walk(path: string) {
    await this.clock.sleep(60_000);
    return super.walk(path);
  }
}

/** addBooks over the one Library of a server, so a call may name none. */
function oneLibrary(clock: ManualClock, files: FakeLocalFiles) {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [] },
  });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    files,
    extractor: new FakeTextExtractor(),
    metadata: new FakeMetadataReader(),
    clock,
    signer: new FakeSigner(),
    items: createCategoryItems({ server }),
  };
  return (request: AddBooksRequest) => addBooks(ports, request);
}

describe("addBooks, a folder call with no library_id and a slow walk", () => {
  it("takes one file even when the walk alone used up the page's time", async () => {
    const clock = new ManualClock();
    const add = oneLibrary(clock, new SlowWalk(clock));

    const result = await add({ folder: SHELF });

    expect([pathsOf(result), cursorOf(result) === ""]).toEqual([["a.epub"], false]);
  });
});

describe("the texts of a folder page (#572)", () => {
  it("lists no unconfirmed files on a last page that has none", async () => {
    const result = await world({ files: shelfOf("a.epub") }).add({ folder: SHELF });
    const text = result.ok ? formatAddBooks(result.value, (title) => title) : "";

    expect([text.includes("Last page: the folder is done."), text.includes("Unconfirmed, not failed")]).toEqual([
      true,
      false,
    ]);
  });
});

describe("the last page's totals and a tampered Cursor (#572)", () => {
  it("says every total of the run in one line", async () => {
    const result = await world({ files: shelfOf("a.epub") }).add({ folder: SHELF });

    expect(result.ok && formatAddBooks(result.value, (title) => title)).toContain(
      "All its pages: 1 added, 0 duplicate, 0 refused, 0 unconfirmed, 0 no_text.",
    );
  });

  it.each([[[0]], [[0, 0, 0, 0, "0"]]])("refuses a Cursor with a list field changed to %j", async (list) => {
    const decoded = decodeCursor(await firstCursor(), "calibre_add_books");
    const fields = decoded.ok ? decoded.value : {};
    const lists = Object.keys(fields).filter((key) => Array.isArray(fields[key]));

    const results = await Promise.all(
      lists.map((key) => world().add({ cursor: encodeCursor("calibre_add_books", { ...fields, [key]: list }) })),
    );

    expect(results.length).toBeGreaterThan(0);
    expect(results).toEqual(results.map(() => err({ code: "invalid_cursor", reason: "unreadable" })));
  });
});

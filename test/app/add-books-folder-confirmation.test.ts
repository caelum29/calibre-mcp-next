// Use-case seam (#574, ADR-0047): a folder of more than 20 ebook files first returns a Preview and
// uploads nothing; one Confirmation, bound to the Library, the folder and the Preview's file count and
// size, starts the run, and every Cursor carries it, so no page asks again. A Confirmation whose folder
// changed, of another folder or Library, expired or edited inside a Cursor is refused. Over
// FakeContentServer, a FakeLocalFiles folder, FakeSigner and a manual clock each file moves on.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { decodeCursor, encodeCursor } from "../../src/domain/kernel/cursor.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });
const BIG = "/books/Big";
const OTHER = "/books/Other";

const papers = (folder: string, count: number): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => {
      const n = String(i + 1).padStart(2, "0");
      return [`${folder}/Papers/p${n}.pdf`, `paper-${n}`];
    }),
  );

const novels = (folder: string): Record<string, string> =>
  Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`${folder}/Novels/n${n}.epub`, `novel-${n}`]));

/**
 * 21 ebook files, 160 bytes: 15 papers of 8 bytes (120), 5 novels of 7 bytes and intro of 5 (40);
 * beside them a hidden file and an empty one, which the walk skips.
 */
const bigFolder = (folder = BIG) => ({
  [`${folder}/intro.epub`]: "intro",
  ...novels(folder),
  ...papers(folder, 15),
  [`${folder}/.DS_Store`]: "finder",
  [`${folder}/Papers/empty.pdf`]: "",
});

/** The big folder with one more paper: 22 files, 168 bytes. */
const grownFolder = () => ({ ...bigFolder(), [`${BIG}/Papers/p16.pdf`]: "paper-16" });

/** 60 tiny PDFs in /books/Tiny. */
const tinyFolder = (): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => {
      const n = String(i + 1).padStart(3, "0");
      return [`/books/Tiny/${n}.pdf`, `tiny-${n}`];
    }),
  );

interface World {
  files?: Record<string, string>;
  /** How long each file takes: its text extraction moves the clock on by this much. */
  secondsPerFile?: number;
}

function world(given: World = {}) {
  const clock = new ManualClock();
  const contents = given.files ?? bigFolder();
  const server = new FakeContentServer({
    info: { libraries: [testLibrary, work], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [], [work.id]: [] },
  });
  const files = new FakeLocalFiles({ roots: ["/books"], files: contents });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep((given.secondsPerFile ?? 1) * 1000);
    return ok({ text: new TextDecoder().decode(file.bytes), converter: "ebook-convert" });
  });
  // each file's text is its own title, so no two files are the same Book
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(contents).map((title) => [title, { title, authors: ["Ann Author"] }])),
  );
  const libraries = createLibraryResolver({ server });
  // one key for every world: two processes on one Data directory verify each other's tokens
  const signer = new FakeSigner();
  const ports = {
    server,
    writes: server,
    libraries,
    files,
    extractor,
    metadata,
    clock,
    signer,
    items: createCategoryItems({ server }),
  };
  const add = (request: Partial<AddBooksRequest>) =>
    addBooks(ports, { library: testLibrary.id, allowDuplicate: false, ...request });
  return { server, files, clock, add };
}

type Added = Awaited<ReturnType<typeof addBooks>>;

/** A signed token: its payload, a dot and a FakeSigner signature. */
const isSigned = (value: unknown): value is string => typeof value === "string" && /\.fake\w+$/.test(value);

const yes = (token: string) => ({ token, accepted: true });

/** The Confirmation of the Preview `result` holds. */
function tokenOf(result: Added): string {
  const token = result.ok ? result.value.preview?.confirmation : undefined;
  if (token === undefined) throw new Error(`expected a Preview, got ${JSON.stringify(result)}`);
  return token;
}

const nextCursorOf = (result: Added): string | undefined => {
  const page = result.ok ? result.value.page : undefined;
  return page && "nextCursor" in page ? page.nextCursor : undefined;
};

function cursorOf(result: Added): string {
  const cursor = nextCursorOf(result);
  if (cursor === undefined) throw new Error(`expected a Cursor, got ${JSON.stringify(result)}`);
  return cursor;
}

/** Every page of a run, from `first` on, each continued by the Cursor alone. */
async function pagesFrom(add: ReturnType<typeof world>["add"], first: Added): Promise<Added[]> {
  const pages = [first];
  for (let cursor = nextCursorOf(first); cursor !== undefined && pages.length < 100;) {
    const page = await add({ cursor });
    pages.push(page);
    cursor = nextCursorOf(page);
  }
  return pages;
}

const pathsOf = (result: Added): string[] => (result.ok ? result.value.files.map((f) => f.path) : []);
const lastPageOf = (pages: Added[]) => {
  const last = pages.at(-1);
  return last?.ok ? last.value.page : undefined;
};
const asked = (pages: Added[]): boolean => pages.some((page) => page.ok && page.value.preview !== undefined);

describe("addBooks, the Preview of a folder of more than 20 files", () => {
  it("shows counts and size per format, the skipped counts, the sub-folders and the first ten paths, and uploads nothing", async () => {
    const { files, server, add } = world();

    const result = await add({ folder: BIG });

    expect([result, files.opened, server.uploads]).toEqual([
      ok({
        libraryId: "test-library",
        files: [],
        folder: { path: BIG, files: 21, skipped: { hidden: 1, empty: 1 }, noText: 0 },
        preview: {
          bytes: 160,
          formats: [
            { format: "pdf", files: 15, bytes: 120 },
            { format: "epub", files: 6, bytes: 40 },
          ],
          subFolders: [
            { path: "Novels", files: 5 },
            { path: "Papers", files: 15 },
          ],
          firstPaths: [
            "Novels/n1.epub",
            "Novels/n2.epub",
            "Novels/n3.epub",
            "Novels/n4.epub",
            "Novels/n5.epub",
            "Papers/p01.pdf",
            "Papers/p02.pdf",
            "Papers/p03.pdf",
            "Papers/p04.pdf",
            "Papers/p05.pdf",
          ],
          confirmation: expect.any(String),
          // the manual clock starts at 1,000,000 ms; a Confirmation lasts 10 minutes
          expiresAt: "1970-01-01T00:26:40.000Z",
        },
      }),
      [],
      [],
    ]);
  });
});

describe("addBooks, a confirmed folder", () => {
  it("adds every file over several pages, and no page asks again", async () => {
    const { server, add } = world({ secondsPerFile: 15 });
    const token = tokenOf(await add({ folder: BIG }));

    const pages = await pagesFrom(add, await add({ folder: BIG, confirmation: yes(token) }));

    expect([pages.length, asked(pages), lastPageOf(pages), server.uploads.length]).toEqual([
      7,
      false,
      { totals: { added: 21, duplicate: 0, refused: 0, unconfirmed: 0, noText: 15 }, unconfirmed: [] },
      21,
    ]);
  });

  it("keeps going after the Confirmation's 10 minutes in a run that takes longer", async () => {
    const { add } = world({ secondsPerFile: 30 });
    const token = tokenOf(await add({ folder: BIG }));

    const pages = await pagesFrom(add, await add({ folder: BIG, confirmation: yes(token) }));

    expect(lastPageOf(pages)).toEqual({
      totals: { added: 21, duplicate: 0, refused: 0, unconfirmed: 0, noText: 15 },
      unconfirmed: [],
    });
  });

  it("uploads nothing when the human declines", async () => {
    const { files, server, add } = world();
    const token = tokenOf(await add({ folder: BIG }));

    const result = await add({ folder: BIG, confirmation: { token, accepted: false } });

    expect([result, files.opened, server.uploads]).toEqual([
      ok({
        libraryId: "test-library",
        files: [],
        folder: { path: BIG, files: 21, skipped: { hidden: 1, empty: 1 }, noText: 0 },
        declined: true,
      }),
      [],
      [],
    ]);
  });

  it("takes at most 50 files a page, however small", async () => {
    const { add } = world({ files: tinyFolder(), secondsPerFile: 0 });
    const token = tokenOf(await add({ folder: "/books/Tiny" }));

    const pages = await pagesFrom(add, await add({ folder: "/books/Tiny", confirmation: yes(token) }));

    expect(pages.map((page) => pathsOf(page).length)).toEqual([50, 10]);
  });
});

describe("addBooks refuses a Confirmation the folder no longer matches", () => {
  it.each([
    {
      change: "grew",
      before: bigFolder(),
      after: grownFolder(),
      previewed: { files: 21, bytes: 160 },
      now: { files: 22, bytes: 168 },
    },
    {
      change: "shrank",
      before: grownFolder(),
      after: bigFolder(),
      previewed: { files: 22, bytes: 168 },
      now: { files: 21, bytes: 160 },
    },
    {
      change: "kept its count but changed its size",
      before: bigFolder(),
      after: { ...bigFolder(), [`${BIG}/intro.epub`]: "intro!" },
      previewed: { files: 21, bytes: 160 },
      now: { files: 21, bytes: 161 },
    },
  ])("refuses it when the folder $change, and uploads nothing", async ({ before, after, previewed, now }) => {
    const token = tokenOf(await world({ files: before }).add({ folder: BIG }));
    const later = world({ files: after });

    const result = await later.add({ folder: BIG, confirmation: yes(token) });

    expect([result, later.server.uploads]).toEqual([
      err({ code: "confirmation_invalid", reason: "folder_changed", previewed, now }),
      [],
    ]);
  });

  it("refuses the Confirmation a Cursor carries once the folder changed between pages", async () => {
    const first = world({ secondsPerFile: 15 });
    const token = tokenOf(await first.add({ folder: BIG }));
    const cursor = cursorOf(await first.add({ folder: BIG, confirmation: yes(token) }));
    const later = world({ files: grownFolder() });

    const result = await later.add({ cursor });

    expect([result, later.server.uploads]).toEqual([
      err({
        code: "confirmation_invalid",
        reason: "folder_changed",
        previewed: { files: 21, bytes: 160 },
        now: { files: 22, bytes: 168 },
      }),
      [],
    ]);
  });
});

describe("addBooks refuses a Confirmation of another call", () => {
  it("refuses one of another folder", async () => {
    const both = world({ files: { ...bigFolder(), ...bigFolder(OTHER) } });
    const token = tokenOf(await both.add({ folder: BIG }));

    const result = await both.add({ folder: OTHER, confirmation: yes(token) });

    expect([result, both.server.uploads]).toEqual([err({ code: "confirmation_invalid", reason: "other_call" }), []]);
  });

  it("refuses one of another Library", async () => {
    const { server, add } = world();
    const token = tokenOf(await add({ folder: BIG }));

    const result = await add({ folder: BIG, library: work.id, confirmation: yes(token) });

    expect([result, server.uploads]).toEqual([err({ code: "confirmation_invalid", reason: "other_call" }), []]);
  });

  it("refuses one that expired before the human said yes", async () => {
    const { server, clock, add } = world();
    const token = tokenOf(await add({ folder: BIG }));
    await clock.sleep(10 * 60_000);

    const result = await add({ folder: BIG, confirmation: yes(token) });

    expect([result, server.uploads]).toEqual([err({ code: "confirmation_invalid", reason: "expired" }), []]);
  });
});

/** A Cursor of the confirmed big folder after its first page, as its fields. */
async function confirmedCursorFields() {
  const { add } = world({ secondsPerFile: 15 });
  const token = tokenOf(await add({ folder: BIG }));
  const decoded = decodeCursor(cursorOf(await add({ folder: BIG, confirmation: yes(token) })), "calibre_add_books");
  if (!decoded.ok) throw new Error("expected a Cursor of calibre_add_books");
  return decoded.value;
}

describe("addBooks, a Cursor cannot carry a Confirmation it was not given", () => {
  it("refuses a Cursor whose Confirmation was edited", async () => {
    const fields = await confirmedCursorFields();
    const edited = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, isSigned(value) ? `${value}x` : value]),
    );
    const later = world();

    const result = await later.add({ cursor: encodeCursor("calibre_add_books", edited) });

    expect([result, later.server.uploads]).toEqual([err({ code: "confirmation_invalid", reason: "unreadable" }), []]);
  });

  it("uploads nothing for a Cursor stripped of its Confirmation", async () => {
    const fields = await confirmedCursorFields();
    const stripped = Object.fromEntries(Object.entries(fields).filter(([, value]) => !isSigned(value)));
    const later = world();

    await later.add({ cursor: encodeCursor("calibre_add_books", stripped) });

    expect(later.server.uploads).toEqual([]);
  });
});

// Use-case seam (#576, ADR-0047): tags_from_folders turns each added file's parent folders, relative
// to the folder, into tags, in the one fix write the Book gets, spelled as the Library already spells
// them (ADR-0039). The option rides in the Cursor and in the folder's Confirmation.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { encodeCursor } from "../../src/domain/kernel/cursor.js";
import { decodeAddCursor, describeInvalidAddCursor } from "../../src/domain/write/add-cursor.js";
import { formatAddBooks } from "../../src/domain/write/add-books.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";

const library = aLibrary({ id: "test-library", name: "test-library" });
const url = "http://localhost:8080";
const SHELF = "/home/ann/books/Shelf";

interface World {
  /** Paths relative to the folder; each file's content is its title. */
  files?: string[];
  secondsPerFile?: number;
  books?: ReturnType<typeof aBook>[];
  matches?: Record<string, number[]>;
  /** What Calibre reads from an uploaded file, by file name. */
  uploads?: Record<string, { title: string; authors: string[] }>;
}

function world(given: World = {}) {
  const clock = new ManualClock();
  const names = given.files ?? ["Programming/Kafka/x.pdf"];
  const server = new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: given.books ?? [] },
    matches: { [library.id]: given.matches ?? {} },
    ...(given.uploads && { uploads: given.uploads }),
  });
  const files = new FakeLocalFiles({
    roots: ["/home/ann/books"],
    files: Object.fromEntries(names.map((name) => [`${SHELF}/${name}`, name])),
  });
  const extractor = new FakeTextExtractor((file) => {
    void clock.sleep((given.secondsPerFile ?? 1) * 1000);
    return ok({ text: new TextDecoder().decode(file.bytes), converter: "pdftotext" });
  });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
    files,
    extractor,
    metadata: new FakeMetadataReader(),
    clock,
    signer: new FakeSigner(),
  };
  const add = (request: Partial<AddBooksRequest> = {}) => addBooks(ports, { folder: SHELF, ...request });
  /** The tags each set-fields wrote, in order. */
  const tagWrites = () => server.writes.flatMap((write) => ("tags" in write.changes ? [write.changes["tags"]] : []));
  return { server, add, tagWrites };
}

describe("addBooks with tags_from_folders (#576)", () => {
  it("tags an added Book with its parent folders under the folder, never those above it", async () => {
    const { add, tagWrites } = world();

    const result = await add({ tagsFromFolders: true });

    expect(tagWrites()).toEqual([["Programming", "Kafka"]]);
    expect(result.ok && result.value.files[0]).toMatchObject({ outcome: "added", fixed: ["tags"] });
  });

  it("sets the tags in the one fix write, together with the title", async () => {
    const { server, add } = world({ files: ["Programming/Kafka/kafka-in-action.pdf"] });

    await add({ tagsFromFolders: true });

    expect(server.writes.map((write) => Object.keys(write.changes))).toEqual([["title", "tags"]]);
  });

  it("gives a file directly in the folder no tag", async () => {
    const { add, tagWrites } = world({ files: ["x.pdf"] });

    await add({ tagsFromFolders: true });

    expect(tagWrites()).toEqual([]);
  });

  it("sets no tag with the option off", async () => {
    const { add, tagWrites } = world();

    await add();

    expect(tagWrites()).toEqual([]);
  });

  it("gives a Book Calibre stored well its tags too", async () => {
    const { add, server } = world({
      files: ["Programming/Kafka/x.epub"],
      uploads: { "x.epub": { title: "Kafka in Action", authors: ["Ann Author"] } },
    });

    await add({ tagsFromFolders: true });

    expect(server.writes.map((write) => write.changes)).toEqual([{ tags: ["Programming", "Kafka"] }]);
  });

  it("writes a tag the Library already holds in the Library's spelling", async () => {
    const tagged = aBook({ id: 40, title: "Older", tags: ["kafka"] });
    const { add, tagWrites } = world({ books: [tagged], matches: { 'tags:"=Kafka"': [40] } });

    await add({ tagsFromFolders: true });

    expect(tagWrites()).toEqual([["Programming", "kafka"]]);
  });

  it("writes a comma in a folder name as the semicolon Calibre would store", async () => {
    const { add, tagWrites } = world({ files: ["Design, UX/x.pdf"] });

    await add({ tagsFromFolders: true });

    expect(tagWrites()).toEqual([["Design; UX"]]);
  });

  it("gives a duplicate no tags", async () => {
    const held = aBook({ id: 40, title: "x" });
    const { add, server } = world({ books: [held], matches: { 'title:"x"': [40] } });

    const result = await add({ tagsFromFolders: true });

    expect(result.ok && result.value.files[0]?.outcome).toBe("duplicate");
    expect(server.writes).toEqual([]);
  });

  it("keeps the option on a later page that names only the cursor", async () => {
    const { add, tagWrites } = world({ files: ["A/a.pdf", "B/b.pdf"], secondsPerFile: 60 });
    const first = await add({ tagsFromFolders: true });
    const page = first.ok ? first.value.page : undefined;
    const cursor = page && "nextCursor" in page ? page.nextCursor : "";

    await add({ folder: undefined, cursor });

    expect(tagWrites()).toEqual([["A"], ["B"]]);
  });

  it("refuses a later page that turns the option off", async () => {
    const { add } = world({ files: ["A/a.pdf", "B/b.pdf"], secondsPerFile: 60 });
    const first = await add({ tagsFromFolders: true });
    const page = first.ok ? first.value.page : undefined;
    const cursor = page && "nextCursor" in page ? page.nextCursor : "";

    const result = await add({ folder: undefined, cursor, tagsFromFolders: false });

    expect(!result.ok && result.error).toEqual({ code: "invalid_cursor", reason: "other_tags_from_folders" });
  });

  it("refuses a confirmation given without the option its Preview had", async () => {
    const names = Array.from({ length: 21 }, (_, i) => `A/${String(i).padStart(2, "0")}.pdf`);
    const { add, server } = world({ files: names });
    const first = await add({ tagsFromFolders: true });
    const token = first.ok ? (first.value.preview?.confirmation ?? "") : "";

    const result = await add({ confirmation: { token, accepted: true } });

    expect(!result.ok && result.error).toEqual({ code: "confirmation_invalid", reason: "other_call" });
    expect(server.uploads).toEqual([]);
  });

  it("adds the Book and reports the fix as failed when its stored tags cannot be read", async () => {
    const { add, server } = world({
      files: ["A/x.epub"],
      uploads: { "x.epub": { title: "Kafka in Action", authors: ["Ann Author"] } },
    });
    server.book = () =>
      Promise.resolve(err<ContentServerError>({ code: "timeout", retryable: true, url, attempts: 1 }));

    const result = await add({ tagsFromFolders: true });

    expect(result.ok && result.value.files[0]).toMatchObject({
      outcome: "added",
      fixed: [],
      fixFailed: "timeout",
    });
    expect(server.writes).toEqual([]);
  });
});

describe("the Preview and the Cursor of a run with tags_from_folders (#576)", () => {
  const names = Array.from({ length: 21 }, (_, i) => `A/${String(i).padStart(2, "0")}.pdf`);

  it("tells the Preview's reader about the tags and to repeat the option", async () => {
    const { add } = world({ files: names });

    const first = await add({ tagsFromFolders: true });
    const text = first.ok ? formatAddBooks(first.value, (title) => title) : "";

    expect(text).toContain("Each added Book gets its folders inside this folder as tags.");
    expect(text).toContain("the same folder, tags_from_folders: true and confirmation");
  });

  it("says nothing of tags in a Preview without the option", async () => {
    const { add } = world({ files: names });

    const first = await add();

    expect(first.ok && formatAddBooks(first.value, (title) => title)).not.toContain("tags");
  });

  it("refuses a later page that turns the option on, and says how to go on", async () => {
    const { add } = world({ files: ["A/a.pdf", "B/b.pdf"], secondsPerFile: 60 });
    const first = await add();
    const page = first.ok ? first.value.page : undefined;
    const cursor = page && "nextCursor" in page ? page.nextCursor : "";

    const result = await add({ folder: undefined, cursor, tagsFromFolders: true });

    expect(!result.ok && result.error.code === "invalid_cursor" && describeInvalidAddCursor(result.error)).toBe(
      "This cursor continues a Folder import with another tags_from_folders. Pass only the cursor; to change tags_from_folders, call again with folder and no cursor.",
    );
  });
});

describe("a Cursor whose tags option was edited (#576)", () => {
  it("is refused as unreadable", () => {
    const token = encodeCursor("calibre_add_books", {
      l: "l",
      f: "/f",
      a: "a",
      t: [0, 0, 0, 0, 0, 0],
      u: [],
      d: false,
      g: "yes",
    });

    expect(decodeAddCursor(token)).toEqual({ code: "invalid_cursor", reason: "unreadable" });
  });
});

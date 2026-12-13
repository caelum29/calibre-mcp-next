// Use-case seam (#571, ADR-0047): calibre_add_books given a folder instead of paths, over
// FakeContentServer and a FakeLocalFiles folder under the fixed Add root /books. The ebook files
// under it are added in path order with paths relative to it; hidden, partial, empty and non-ebook
// files and links out of the root are counted, never read; a PDF with no text is flagged no_text;
// the folder's own refusals, the folder/paths exclusivity and the 21-file limit come before any upload.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles, type FakeLocalFilesOptions } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const url = "http://localhost:8080";
const SCANS = "/books/Scans";

/** A folder with three ebook files and one entry of every kind the walk skips. */
const SCANS_FOLDER: Omit<FakeLocalFilesOptions, "roots"> = {
  files: {
    [`${SCANS}/dune.epub`]: "dune text",
    [`${SCANS}/Fiction/the-time-machine.epub`]: "time machine text",
    // white space only: the first pages of a scan give no text
    [`${SCANS}/scan-0001.pdf`]: "  \n\f ",
    [`${SCANS}/.DS_Store`]: "finder",
    [`${SCANS}/.cache/old.pdf`]: "cached",
    [`${SCANS}/big.pdf.part`]: "half a download",
    [`${SCANS}/novel.epub.crdownload`]: "half a download",
    [`${SCANS}/empty.pdf`]: "",
    [`${SCANS}/notes.txt`]: "a note",
    [`${SCANS}/Locked/inside.pdf`]: "locked away",
    "/books/elsewhere.epub": "beside the folder",
    "/private/secret.pdf": "secret",
  },
  links: { [`${SCANS}/escape.pdf`]: "/private/secret.pdf" },
  unreadable: [`${SCANS}/Locked`],
};

function world(folder: Omit<FakeLocalFilesOptions, "roots"> = SCANS_FOLDER) {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [aBook({ id: 5, title: "Dune", authors: ["Frank Herbert"] })] },
    matches: { [testLibrary.id]: { 'title:"Dune"': [5] } },
  });
  const files = new FakeLocalFiles({ roots: ["/books"], ...folder });
  const extractor = new FakeTextExtractor((file) => {
    const text = new TextDecoder().decode(file.bytes);
    return text === "broken"
      ? err({ code: "file_corrupted", retryable: false, format: file.format, detail: "not a zip file" })
      : ok({ text, converter: file.format === "pdf" ? "pdftotext" : "ebook-convert" });
  });
  const metadata = new FakeMetadataReader({ "dune text": { title: "Dune", authors: ["Frank Herbert"] } });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    files,
    extractor,
    metadata,
    clock: new ManualClock(),
    signer: new FakeSigner(),
  };
  const add = (request: Partial<AddBooksRequest>) =>
    addBooks(ports, { library: testLibrary.id, allowDuplicate: false, ...request });
  return { server, files, add };
}

/** `count` ebook files in /books/Many, named 01.epub, 02.epub, … */
function manyFiles(count: number): Record<string, string> {
  const names = Array.from({ length: count }, (_, i) => `/books/Many/${String(i + 1).padStart(2, "0")}.epub`);
  return Object.fromEntries(names.map((name) => [name, `text of ${name}`]));
}

describe("addBooks given a folder", () => {
  it("adds the ebook files under it in path order, each path relative to the folder", async () => {
    const { add } = world();

    const result = await add({ folder: SCANS });

    expect(result.ok && result.value.files.map((f) => [f.path, f.outcome])).toEqual([
      ["Fiction/the-time-machine.epub", "added"],
      ["dune.epub", "duplicate"],
      ["scan-0001.pdf", "added"],
    ]);
  });

  it("counts what it skipped by reason, and reads none of it", async () => {
    const { files, add } = world();

    const result = await add({ folder: SCANS });

    expect({ folder: result.ok && result.value.folder, read: files.read }).toEqual({
      folder: {
        path: SCANS,
        files: 3,
        skipped: { hidden: 2, partial: 2, not_ebook: 1, empty: 1, link_out_of_root: 1, unreadable: 1 },
        noText: 1,
      },
      read: [`${SCANS}/Fiction/the-time-machine.epub`, `${SCANS}/dune.epub`, `${SCANS}/scan-0001.pdf`],
    });
  });

  it("flags an added PDF whose first pages gave no text as no_text, and sets no tag for it", async () => {
    const { server, add } = world();

    const result = await add({ folder: SCANS });

    const files = result.ok ? result.value.files : [];
    expect({
      scan: files.find((f) => f.path === "scan-0001.pdf"),
      epub: files.find((f) => f.path === "Fiction/the-time-machine.epub"),
      tagsWritten: server.writes.filter((w) => "tags" in w.changes),
    }).toEqual({
      scan: expect.objectContaining({ outcome: "added", noText: true }),
      epub: expect.not.objectContaining({ noText: expect.anything() }),
      tagsWritten: [],
    });
  });

  it("reports refused and unconfirmed files per file and goes on with the rest", async () => {
    const { server, add } = world({
      files: { "/books/Mixed/a.epub": "broken", "/books/Mixed/b.epub": "b text", "/books/Mixed/c.epub": "c text" },
    });
    server.failNext("addBook", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });

    const result = await add({ folder: "/books/Mixed" });

    expect(result.ok && result.value.files.map((f) => [f.path, f.outcome])).toEqual([
      ["a.epub", "refused"],
      ["b.epub", "unconfirmed"],
      ["c.epub", "added"],
    ]);
  });

  it("walks an Add root itself", async () => {
    const { add } = world();

    const result = await add({ folder: "/books" });

    expect(result.ok && result.value.files.map((f) => f.path)).toEqual([
      "Scans/Fiction/the-time-machine.epub",
      "Scans/dune.epub",
      "Scans/scan-0001.pdf",
      "elsewhere.epub",
    ]);
  });

  it("says an empty folder holds nothing, and adds nothing", async () => {
    const { server, add } = world({ folders: ["/books/Empty"] });

    const result = await add({ folder: "/books/Empty" });

    expect([result, server.uploads]).toEqual([
      ok({ libraryId: "test-library", files: [], folder: { path: "/books/Empty", files: 0, skipped: {}, noText: 0 } }),
      [],
    ]);
  });

  it("says a folder holds no ebook files, counting the others", async () => {
    const { add } = world({ files: { "/books/Text/a.txt": "a", "/books/Text/b.docx": "b" } });

    const result = await add({ folder: "/books/Text" });

    expect(result.ok && [result.value.files, result.value.folder]).toEqual([
      [],
      { path: "/books/Text", files: 0, skipped: { not_ebook: 2 }, noText: 0 },
    ]);
  });
});

describe("addBooks refuses a folder before reading any file", () => {
  it.each([
    ["outside every Add root", "/private"],
    ["named as a virtual machine sees it", "/sessions/brave-owl/mnt/Scans"],
  ])("refuses a folder %s with path_not_allowed and the roots", async (_, folder) => {
    const { files, server, add } = world();

    const result = await add({ folder });

    expect([result, files.opened, server.uploads]).toEqual([
      err({ code: "path_not_allowed", path: folder, roots: ["/books"] }),
      [],
      [],
    ]);
  });

  it.each([
    ["missing", "/books/Nope"],
    ["not_a_folder", `${SCANS}/dune.epub`],
    ["denied", `${SCANS}/Locked`],
  ] as const)("refuses a folder it cannot walk as folder_unreadable (%s)", async (reason, folder) => {
    const { files, add } = world();

    const result = await add({ folder });

    expect([result, files.opened]).toEqual([err({ code: "folder_unreadable", path: folder, reason }), []]);
  });

  it("refuses folder and paths together as invalid_input, before anything is sent", async () => {
    const { files, server, add } = world();

    const result = await add({ folder: SCANS, paths: [`${SCANS}/dune.epub`] });

    expect([result, files.walked, files.opened, server.searches]).toEqual([
      err({ code: "invalid_input", reason: "folder_and_paths" }),
      [],
      [],
      [],
    ]);
  });

  it("refuses a call with neither folder nor paths as invalid_input", async () => {
    const result = await world().add({});

    expect(result).toEqual(err({ code: "invalid_input", reason: "no_folder_or_paths" }));
  });

  it("refuses a folder of 21 ebook files as invalid_input, and opens none of them", async () => {
    const { files, server, add } = world({ files: manyFiles(21) });

    const result = await add({ folder: "/books/Many" });

    expect([result, files.opened, server.uploads]).toEqual([
      err({ code: "invalid_input", reason: "folder_too_large", files: 21, limit: 20 }),
      [],
      [],
    ]);
  });

  it("adds a folder of 20 ebook files", async () => {
    const { add } = world({ files: manyFiles(20) });

    const result = await add({ folder: "/books/Many" });

    expect(result.ok && result.value.files.filter((f) => f.outcome === "added")).toHaveLength(20);
  });
});

describe("addBooks no_text (#571)", () => {
  it("flags an added PDF whose first pages hold only a cover title, under 200 characters", async () => {
    const { add } = world({ files: { "/books/Covers/cover-only.pdf": "THE LIGHTHOUSE\nVolume One" } });

    const result = await add({ folder: "/books/Covers" });

    expect(result.ok && result.value.files[0]).toMatchObject({ outcome: "added", noText: true });
  });

  it("never flags a file added by paths", async () => {
    const { add } = world({ files: { "/books/scan-0002.pdf": " " } });

    const result = await add({ paths: ["/books/scan-0002.pdf"] });

    expect(result.ok && result.value.files[0]).toEqual(expect.not.objectContaining({ noText: expect.anything() }));
  });
});

describe("addBooks walks a folder before it resolves the Library", () => {
  it("refuses a folder outside the Add roots even when the Library is unknown", async () => {
    const result = await world().add({ folder: "/private", library: "Nope" });

    expect(result).toEqual(err({ code: "path_not_allowed", path: "/private", roots: ["/books"] }));
  });

  it("refuses a folder of 21 ebook files even when the Library is unknown", async () => {
    const result = await world({ files: manyFiles(21) }).add({ folder: "/books/Many", library: "Nope" });

    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input", reason: "folder_too_large" } });
  });

  it("names an unknown Library once the folder is walked", async () => {
    const result = await world().add({ folder: SCANS, library: "Nope" });

    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });
});

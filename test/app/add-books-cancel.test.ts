// Use-case seam (#978): a cancelled calibre_add_books starts no further upload. The call's signal
// aborts during an upload, between files, or while a file is read, converted or checked; the write
// already sent and the fix that settles it still run, and the same call again adds the rest.
import { describe, expect, it } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { conversionAborted } from "../../src/domain/book-text/extraction-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { atFirstAdd } from "../fakes/first-write.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const PATHS = ["/books/Three/alpha.epub", "/books/Three/beta.epub", "/books/Three/gamma.epub"];
const FILES = Object.fromEntries(PATHS.map((path) => [path, `text of ${path}`]));

function world(extractor = new FakeTextExtractor()) {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [] },
    // Calibre takes the file name as the title of the first file, so its Book needs the metadata fix
    uploads: { "alpha.epub": { title: "alpha.epub", authors: ["Unknown"] } },
    // the ids the three files get, so a Book added by an earlier call is found by its title
    matches: { [testLibrary.id]: { 'title:"Alpha"': [1], 'title:"Beta"': [2], 'title:"Gamma"': [3] } },
  });
  const metadata = new FakeMetadataReader();
  const clock = new ManualClock();
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    files: new FakeLocalFiles({ roots: ["/books"], files: FILES }),
    extractor,
    metadata,
    clock,
    signer: new FakeSigner(),
    items: createCategoryItems({ server }),
  };
  const add = (request: Partial<AddBooksRequest>) => addBooks(ports, { library: testLibrary.id, ...request });
  const uploaded = () => server.uploads.map((upload) => upload.name);
  return { server, extractor, metadata, clock, add, uploaded };
}

const outcomes = (result: Awaited<ReturnType<typeof addBooks>>) =>
  result.ok ? result.value.files.map((file) => file.outcome) : result.error;

describe("addBooks cancelled", () => {
  it.each<[string, Partial<AddBooksRequest>]>([
    ["paths", { paths: PATHS }],
    ["folder", { folder: "/books/Three" }],
  ])("during the first upload starts no further file (%s), and still fixes that Book", async (_mode, request) => {
    const { server, add, uploaded, extractor } = world();
    const call = new AbortController();
    atFirstAdd(server, () => call.abort());

    await add({ ...request, signal: call.signal });

    expect({
      uploaded: uploaded(),
      read: extractor.calls.length,
      fixed: server.writes.map((write) => write.method),
    }).toEqual({ uploaded: ["alpha.epub"], read: 1, fixed: ["setFields"] });
  });

  // nobody reads the report, but the tool still formats it: an unstarted file must not be a row
  it.each<[string, Partial<AddBooksRequest>]>([
    ["paths", { paths: PATHS }],
    ["folder", { folder: "/books/Three" }],
  ])("lists no row for a file it did not start (%s)", async (_mode, request) => {
    const { server, add } = world();
    const call = new AbortController();
    atFirstAdd(server, () => call.abort());

    const result = await add({ ...request, signal: call.signal });

    expect(outcomes(result)).toEqual(["added"]);
  });

  it("while a file is converted uploads it not, and gives both converters the call's signal", async () => {
    const call = new AbortController();
    const { add, uploaded, extractor, metadata } = world(
      new FakeTextExtractor((file) => {
        call.abort();
        return err(conversionAborted(file.format));
      }),
    );

    await add({ paths: PATHS, signal: call.signal });

    expect(uploaded()).toEqual([]);
    expect(extractor.signals).toEqual([call.signal]);
    expect(metadata.signals).toEqual([call.signal]);
  });

  it("while a file is checked for a duplicate uploads it not", async () => {
    const call = new AbortController();
    const { server, add, uploaded } = world();
    const search = server.search.bind(server);
    server.search = (...args) => {
      call.abort();
      return search(...args);
    };

    await add({ paths: PATHS, signal: call.signal });

    expect(uploaded()).toEqual([]);
  });

  it("adds the rest when the same folder comes again, the added file a duplicate", async () => {
    const { server, add, uploaded } = world();
    const call = new AbortController();
    atFirstAdd(server, () => call.abort());
    await add({ folder: "/books/Three", signal: call.signal });

    const again = await add({ folder: "/books/Three" });

    expect(outcomes(again)).toEqual(["duplicate", "added", "added"]);
    expect(uploaded()).toEqual(["alpha.epub", "beta.epub", "gamma.epub"]);
  });

  it("adds the rest when the same Cursor comes again", async () => {
    const { server, clock, add, uploaded } = world();
    // the first page ends after one file, its time gone
    atFirstAdd(server, () => clock.sleep(40_000));
    const first = await add({ folder: "/books/Three" });
    const page = first.ok ? first.value.page : undefined;
    const cursor = page && "nextCursor" in page ? page.nextCursor : undefined;
    const call = new AbortController();
    atFirstAdd(server, () => call.abort());
    await add({ cursor, signal: call.signal });

    const again = await add({ cursor });

    expect(outcomes(again)).toEqual(["duplicate", "added"]);
    expect(uploaded()).toEqual(["alpha.epub", "beta.epub", "gamma.epub"]);
  });
});

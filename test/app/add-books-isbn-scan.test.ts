// Use-case seam (#233): the add path's ISBN scan asks the text extractor for a bounded conversion,
// the first 20 and the last 10 pages within 30 s per file, and a scan that runs out of time only
// means no ISBN: the title search and the upload still happen.
import { describe, expect, it } from "vitest";
import { addBooks } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { ManualClock } from "../fakes/manual-clock.js";

const shelf = aLibrary({ id: "test-library", name: "test-library" });
const ISBN = "9780306406157";

function world(extractor: FakeTextExtractor) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    // the Library holds the file's ISBN under another title: only the ISBN would find it
    books: { [shelf.id]: [aBook({ id: 8, title: "Something Else", identifiers: { isbn: ISBN } })] },
    matches: { [shelf.id]: { [`identifiers:isbn:${ISBN} or identifiers:isbn:0306406152`]: [8] } },
  });
  const files = new FakeLocalFiles({ roots: ["/books"], files: { "/books/dune.pdf": `Dune\nISBN ${ISBN}` } });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    files,
    extractor,
    metadata: new FakeMetadataReader(),
    clock: new ManualClock(),
    signer: new FakeSigner(),
    items: createCategoryItems({ server }),
  };
  const add = () => addBooks(ports, { paths: ["/books/dune.pdf"], library: shelf.id, allowDuplicate: false });
  return { server, add };
}

describe("addBooks, the bounded ISBN scan (#233)", () => {
  it("asks for the first 20 and the last 10 pages within 30 s", async () => {
    const extractor = new FakeTextExtractor();
    await world(extractor).add();
    expect(extractor.bounds).toEqual([{ pages: { first: 20, last: 10 }, timeoutMs: 30_000 }]);
  });

  it("checks a file whose scan ran out of time by its title only, and uploads it", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 30 }),
    );
    const { server, add } = world(extractor);

    const result = await add();

    expect({
      outcome: result.ok && result.value.files[0]?.outcome,
      queries: server.searches.map((s) => s.query),
      uploads: server.uploads.map((u) => u.name),
    }).toEqual({ outcome: "added", queries: ['title:"dune"'], uploads: ["dune.pdf"] });
  });
});

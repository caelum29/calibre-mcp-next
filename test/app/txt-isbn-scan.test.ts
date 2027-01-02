// Use-case seam (#869): a TXT that only ebook-convert can read, with no converter installed. The add
// path and calibre_find_isbn lose the ISBN of that file and nothing else.
import { describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../src/adapters/converters/local-text-extractor.js";
import { addBooks } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { findIsbn } from "../../src/app/find-isbn.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { WINDOWS_1251 } from "../fixtures/legacy-txt.js";

const shelf = aLibrary({ id: "Shelf" });
const server = () =>
  new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, title: "Dune", formats: ["TXT"] })] },
    files: { [formatFileKey(shelf.id, 7, "txt")]: WINDOWS_1251 },
  });

describe("a TXT that needs ebook-convert, without it", () => {
  it("is still added", async () => {
    const content = server();
    const ports = {
      server: content,
      writes: content,
      libraries: createLibraryResolver({ server: content }),
      files: new FakeLocalFiles({ roots: ["/books"], files: { "/books/mayak.txt": "bytes" } }),
      extractor: new FakeTextExtractor(() =>
        err({ code: "converter_missing", retryable: false, format: "txt", converter: "ebook-convert" }),
      ),
      metadata: new FakeMetadataReader(),
      clock: new ManualClock(),
      signer: new FakeSigner(),
      items: createCategoryItems({ server: content }),
    };
    const added = await addBooks(ports, { paths: ["/books/mayak.txt"], library: shelf.id, allowDuplicate: false });
    expect(added.ok && added.value.files[0]?.outcome).toBe("added");
  });

  it("has no format calibre_find_isbn can read", async () => {
    const content = server();
    const ports = {
      server: content,
      libraries: createLibraryResolver({ server: content }),
      extractor: createLocalTextExtractor({ converters: {} }),
      clock: new ManualClock(),
      settings: { writeEnabled: false },
    };
    const found = await findIsbn(ports, { bookId: 7 });
    expect(found.ok && found.value).toMatchObject({ outcome: "no_readable_format", candidates: [] });
  });
});

// Use-case seam: listing the Libraries over FakeContentServer (issue #16).
import { describe, expect, it } from "vitest";
import { listLibraries } from "../../src/app/list-libraries.js";
import { untrustedFence } from "../../src/domain/book-text/untrusted-fence.js";
import type { CustomColumn } from "../../src/domain/library/custom-column.js";
import { formatLibraryListing } from "../../src/domain/library/library-listing.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
const fence = untrustedFence("0123abcd");
const progress: CustomColumn = {
  key: "#progress",
  datatype: "int",
  name: "Progress",
  description: "Pages read so far",
};

function twoLibraries(defaultLibraryId = myBooks.id): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId },
    bookCounts: { My_Books: 3000, Work: 40 },
  });
}

describe("listLibraries", () => {
  it("lists each Library with its ID, display name, Book count and the default marked", async () => {
    const result = await listLibraries({ server: twoLibraries() });
    expect(result).toEqual({
      ok: true,
      value: {
        libraries: [
          { id: "My_Books", name: "My Books", isDefault: true, bookCount: 3000, customColumns: [] },
          { id: "Work", name: "Work", isDefault: false, bookCount: 40, customColumns: [] },
        ],
        unlistedDefault: null,
      },
    });
  });

  it("marks none when the server's default is not a Library it lists, and names that default", async () => {
    const result = await listLibraries({ server: twoLibraries("Old_Library") });
    expect(result.ok && result.value.libraries.map((l) => l.isDefault)).toEqual([false, false]);
    expect(result.ok && result.value.unlistedDefault).toBe("Old_Library");
  });

  it("lists nothing, with no default to warn about, when the server serves no Library", async () => {
    const server = new FakeContentServer({ info: { libraries: [], defaultLibraryId: "" } });
    expect(await listLibraries({ server })).toEqual({ ok: true, value: { libraries: [], unlistedDefault: null } });
  });

  it("keeps the Library when its count fails, with the count unknown", async () => {
    const server = twoLibraries();
    server.failBookCountWith("Work", { code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const result = await listLibraries({ server });
    expect(result.ok && result.value.libraries.map((l) => l.bookCount)).toEqual([3000, "unknown"]);
  });

  it("fails as a value when the Content Server cannot be asked", async () => {
    const server = twoLibraries();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(await listLibraries({ server })).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url: "http://localhost:8080" },
    });
  });
});

/** Two Libraries, only My_Books with a Custom column. */
const withColumns = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    bookCounts: { My_Books: 3000, Work: 40 },
    customColumns: { My_Books: [progress] },
  });

describe("listLibraries: Custom columns (#399)", () => {
  it("gives each Library its own columns, and none to a Library without any", async () => {
    const result = await listLibraries({ server: withColumns() });
    expect(result.ok && result.value.libraries.map((l) => l.customColumns)).toEqual([[progress], []]);
  });

  it("keeps the Library with its Book count when only its columns fail, the columns unknown", async () => {
    const server = withColumns();
    server.failCustomColumnsWith("My_Books", { code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const result = await listLibraries({ server });
    expect(result.ok && result.value.libraries.map((l) => [l.bookCount, l.customColumns])).toEqual([
      [3000, "unknown"],
      [40, []],
    ]);
  });
});

describe("formatLibraryListing", () => {
  it("writes one line per Library with ID, name and count, [default] only on the default", async () => {
    const result = await listLibraries({ server: twoLibraries() });
    if (!result.ok) throw new Error("expected a listing");
    expect(formatLibraryListing(result.value, fence)).toBe(
      [
        "2 Libraries:",
        "- My Books (Library ID My_Books) [default]: 3000 Books",
        "  Custom columns: none",
        "- Work (Library ID Work): 40 Books",
        "  Custom columns: none",
      ].join("\n"),
    );
  });

  it("says one Book, an unknown count, no Libraries, and a default the server does not list", () => {
    const text = formatLibraryListing(
      {
        libraries: [
          { id: "Tiny", name: "Tiny", isDefault: false, bookCount: 1, customColumns: [] },
          { id: "Slow", name: "Slow", isDefault: false, bookCount: "unknown", customColumns: [] },
        ],
        unlistedDefault: "Old_Library",
      },
      fence,
    );
    expect(text).toBe(
      [
        "2 Libraries:",
        "- Tiny (Library ID Tiny): 1 Book",
        "  Custom columns: none",
        "- Slow (Library ID Slow): Book count unknown",
        "  Custom columns: none",
        'The Content Server\'s default Library "Old_Library" is not one it lists: name a Library ID from this list.',
      ].join("\n"),
    );
    expect(formatLibraryListing({ libraries: [], unlistedDefault: null }, fence)).toBe(
      "No Libraries: the Content Server serves none.",
    );
  });
});

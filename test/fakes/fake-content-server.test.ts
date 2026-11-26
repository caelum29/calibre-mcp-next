import { describe, expect, it } from "vitest";
import { describeContentServerContract } from "../contracts/content-server.contract.js";
import { aBook, aLibrary } from "./builders.js";
import { FakeContentServer } from "./fake-content-server.js";

/** The Test library's Books (docs/test-library.md), in Calibre's default order: by sort title. */
const TEST_LIBRARY_BOOKS = [
  aBook({
    id: 3,
    uuid: "7daa1264-a587-4de8-9f94-0939b63d9890",
    title: "The Adventures of Sherlock Holmes",
    authors: ["Arthur Conan Doyle"],
    series: { name: "Sherlock Holmes", index: 1 },
    tags: ["Fiction", "Detective", "Short stories", "Classic"],
    rating: 5,
    comments:
      "Twelve Sherlock Holmes stories first published in The Strand Magazine, 1891–1892. Public domain, from Project Gutenberg.",
    identifiers: { gutenberg: "1661" },
    published: "1892-10-14T00:00:00+00:00",
    lastModified: "2026-11-26T07:50:17+00:00",
    customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: "Detective shelf" }],
  }),
  aBook({ id: 11, title: "Alice's Adventures in Wonderland", authors: ["Lewis Carroll"] }),
  aBook({ id: 7, title: "A Christmas Carol in Prose; Being a Ghost Story of Christmas", authors: ["Charles Dickens"] }),
  aBook({ id: 12, title: "Discrete Mathematics: An Open Introduction", authors: ["Oscar Levin"], formats: ["PDF"] }),
  aBook({ id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay", "James Madison"] }),
  aBook({
    id: 15,
    title: "Free as in Freedom: Richard Stallman's Crusade for Free Software",
    authors: ["Sam Williams"],
  }),
  aBook({
    id: 13,
    title: "Introduction to Modern Statistics (2e)",
    authors: ["Mine Çetinkaya-Rundel", "Johanna Hardin"],
    formats: ["PDF"],
  }),
  aBook({ id: 10, title: "The Memoirs of Sherlock Holmes", authors: ["Arthur Conan Doyle"] }),
  aBook({
    id: 8,
    title: "Pride and Prejudice",
    authors: ["Jane Austen"],
    formats: ["EPUB", "PDF"],
    identifiers: { isbn: "9780141439518", gutenberg: "1342" },
  }),
  aBook({
    id: 14,
    title: "Structure and Interpretation of Computer Programs - 2nd Edition",
    authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
    formats: ["PDF"],
  }),
  aBook({
    id: 9,
    title: "The Time Machine",
    authors: ["H. G. Wells"],
    customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: null }],
  }),
  aBook({ id: 5, title: "Красавице, которая нюхала табак", authors: ["Александр Пушкин"] }),
];

/** The Test library as the fake knows it: one Library of 12 Books, FTS on, Calibre 9.19.0. */
function testLibraryFake(): FakeContentServer {
  const library = aLibrary({ id: "test-library", name: "test-library" });
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    ftsLibraryIds: [library.id],
    bookCounts: { [library.id]: 12 },
    books: { [library.id]: TEST_LIBRARY_BOOKS },
    matches: {
      [library.id]: {
        "tags:detective": [3, 10],
        'series:"=Sherlock Holmes"': [3, 10],
        "title:nosuchbook": [],
        'uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"': [3],
      },
    },
  });
}

describeContentServerContract("FakeContentServer", () => Promise.resolve(testLibraryFake()));

describe("FakeContentServer", () => {
  it("fails every call with the given error until it recovers", async () => {
    const fake = testLibraryFake();
    fake.failWith({ code: "unreachable", retryable: true, url: "http://x" });
    expect((await fake.libraryInfo()).ok).toBe(false);
    expect((await fake.ftsEnabled("test-library")).ok).toBe(false);
    fake.recover();
    expect((await fake.libraryInfo()).ok).toBe(true);
  });

  it("hands out copies, so a test cannot change what the next call sees", async () => {
    const fake = testLibraryFake();
    const first = await fake.libraryInfo();
    if (first.ok) first.value.libraries.length = 0;
    const second = await fake.libraryInfo();
    expect(second.ok && second.value.libraries).toHaveLength(1);
  });
});

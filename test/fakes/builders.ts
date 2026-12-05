// Entity builders for tests: `aLibrary()` and `aBook()` return a valid entity with every field
// filled, overridable per test. Each call makes a fresh object (never a shared constant) and each
// Book a fresh id, so tests cannot clash when they run in parallel or shuffled. Later tickets
// extend these builders; they do not add a second set.
import type { Annotation } from "../../src/domain/annotations/annotation.js";
import type { Book } from "../../src/domain/book/book.js";
import type { CalibreVersion } from "../../src/domain/content-server/calibre-version.js";
import type { Library, LibraryInfo } from "../../src/domain/library/library.js";

let nextBookId = 1000;
let nextLibrary = 1;
let nextAnnotationId = 1;

/** A highlight with a note, made in the desktop viewer in Book 1000's EPUB; ids count up from 1. */
export function anAnnotation(over: Partial<Annotation> = {}): Annotation {
  const id = nextAnnotationId++;
  return {
    id,
    bookId: 1000,
    bookTitle: "Book 1000",
    format: "EPUB",
    type: "highlight",
    text: `Highlighted text ${id}`,
    note: `Note ${id}`,
    chapter: ["Chapter 1"],
    timestamp: "2026-01-01T00:00:00.000Z",
    madeBy: { reader: "desktop" },
    ...over,
  };
}

export function aLibrary(over: Partial<Library> = {}): Library {
  const n = nextLibrary++;
  return { id: `Library_${n}`, name: `Library ${n}`, ...over };
}

export function aBook(over: Partial<Book> = {}): Book {
  const id = nextBookId++;
  return {
    id,
    uuid: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    title: `Book ${id}`,
    authors: ["Test Author"],
    formats: ["EPUB"],
    tags: [],
    rating: 0,
    identifiers: {},
    languages: ["eng"],
    lastModified: "2026-01-01T00:00:00+00:00",
    added: "2026-01-01T00:00:00+00:00",
    customFields: [],
    ...over,
  };
}

export function aCalibreVersion(text = "9.19.0"): CalibreVersion {
  const [major = 0, minor = 0, patch = 0] = text.split(".").map(Number);
  return { text, major, minor, patch };
}

export function aLibraryInfo(over: Partial<LibraryInfo> = {}): LibraryInfo {
  const libraries = over.libraries ?? [aLibrary()];
  return {
    libraries,
    defaultLibraryId: libraries[0]?.id ?? "",
    calibreVersion: aCalibreVersion(),
    authScheme: "none",
    ...over,
  };
}

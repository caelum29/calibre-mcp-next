// What calibre_search_annotations says (#180): the summary of a page, each Annotation's line, and the
// cursor messages. Built with a real fence, so the text is what the model reads.
import { describe, expect, it } from "vitest";
import {
  ANNOTATIONS_LIMIT,
  describeAnnotationCursor,
  formatFoundAnnotations,
} from "../../../src/domain/annotations/annotation-text.js";
import type { FoundAnnotations } from "../../../src/domain/annotations/found-annotations.js";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import { anAnnotation } from "../../fakes/builders.js";

const fence = untrustedFence("0123abcd");

const page = (over: Partial<FoundAnnotations>): FoundAnnotations => ({
  libraryId: "My_Books",
  query: null,
  bookId: 8,
  type: null,
  total: 1,
  offset: 0,
  annotations: [],
  nextCursor: null,
  ...over,
});

describe("formatFoundAnnotations", () => {
  it("numbers a later page from its offset", () => {
    const annotations = [anAnnotation(), anAnnotation()];
    const text = formatFoundAnnotations(page({ total: 30, offset: 20, annotations }), fence);
    expect(text).toMatch(/^30 Annotations of Book 8 in Library My_Books \(.*\), offset 20, showing 21–22:\n/);
  });

  it("names one Annotation in the singular", () => {
    const text = formatFoundAnnotations(page({ total: 1, annotations: [anAnnotation()] }), fence);
    expect(text).toMatch(/^1 Annotation of Book 8 /);
  });

  it("says a cursor past the end found none, with the total", () => {
    const text = formatFoundAnnotations(page({ total: 3, offset: 5 }), fence);
    expect(text).toBe(
      "3 Annotations of Book 8 in Library My_Books (highlights and bookmarks made in Calibre's viewers). None from offset 5 on: search again without a cursor.",
    );
  });

  it("says limit 0 listed none and how to list them, with the total", () => {
    const text = formatFoundAnnotations(page({ total: 3 }), fence, 0);
    expect(text).toBe(
      "3 Annotations of Book 8 in Library My_Books (highlights and bookmarks made in Calibre's viewers). None listed for limit 0: pass a limit above 0 to list them.",
    );
  });

  it("cuts a long title and keeps a chapter path on one line, skipping blank titles", () => {
    const a = anAnnotation({ bookTitle: "T".repeat(200), chapter: ["Part\nOne", " ", "Chapter I."] });
    const text = formatFoundAnnotations(page({ annotations: [a] }), fence);
    expect(text).toContain(`: ${"T".repeat(149)}… (EPUB) — highlight in Part One › Chapter I., by the desktop viewer`);
  });

  it("keeps a title of exactly 150 characters whole", () => {
    const a = anAnnotation({ bookTitle: "T".repeat(150) });
    const text = formatFoundAnnotations(page({ annotations: [a] }), fence);
    expect(text).toContain(`: ${"T".repeat(150)} (EPUB)`);
  });

  it("gives a highlight without a note no Note line", () => {
    const a = anAnnotation({ text: "IT is a truth", note: null });
    const text = formatFoundAnnotations(page({ annotations: [a] }), fence);
    expect(text).toContain(`${fence.wrap("IT is a truth")}\nThis is the last page.`);
  });
});

const refusal = (reason: "unreadable" | "other_search") => ({ code: "invalid_cursor", reason }) as const;

describe("describeAnnotationCursor", () => {
  it("tells a cursor this tool never issued from one of another search", () => {
    expect([
      describeAnnotationCursor(refusal("unreadable")),
      describeAnnotationCursor(refusal("other_search")),
    ]).toEqual([
      expect.stringContaining("not issued by calibre_search_annotations"),
      expect.stringContaining("continues a different search"),
    ]);
  });
});

describe("ANNOTATIONS_LIMIT (#385)", () => {
  it("allows up to 50 Annotations a page, 20 by default, and 0 for the count alone", () => {
    expect(ANNOTATIONS_LIMIT).toEqual({ max: 50, default: 20, min: 0 });
  });
});

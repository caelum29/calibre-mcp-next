// The Annotation counts of any chosen Books (#839, #491), over a read the caller hands in: the counts,
// or why this login gets none.
import { describe, expect, it } from "vitest";
import type { StoredAnnotation } from "../../../src/domain/annotations/annotation.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { readAnnotationCounts } from "../../../src/domain/curation/book-facts.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { anAnnotation } from "../../fakes/builders.js";

const url = "http://localhost:8080";

/** A read that answers each Book's stored Annotations, or one failure, and logs the Books asked for. */
function annotations(answer: (bookId: number) => Result<StoredAnnotation[], ContentServerError>) {
  const asked: number[] = [];
  const read = (bookId: number) => {
    asked.push(bookId);
    return Promise.resolve(answer(bookId));
  };
  return { asked, read };
}

describe("readAnnotationCounts", () => {
  it("counts each Book's highlights and bookmarks, not the removed ones", async () => {
    const stored: Record<number, StoredAnnotation[]> = {
      327: [
        anAnnotation({ bookId: 327 }),
        anAnnotation({ bookId: 327, type: "bookmark" }),
        { id: 900, bookId: 327, removed: true },
      ],
    };
    const { read } = annotations((bookId) => ok(stored[bookId] ?? []));
    expect(await readAnnotationCounts([327, 1429], read)).toEqual(
      ok({
        counts: new Map([
          [327, 2],
          [1429, 0],
        ]),
      }),
    );
  });

  it.each([
    { code: "write_access_denied", retryable: false, url, reason: "read-only" },
    { code: "calibre_too_old", retryable: false, url, needed: "9.18" },
  ] as const)("says why there are no counts on $code, and reads no further Book", async (error) => {
    const { asked, read } = annotations(() => err(error));
    expect(await readAnnotationCounts([327, 1429], read)).toEqual(ok({ unavailable: error.code }));
    expect(asked).toEqual([327]);
  });

  it("fails on any other Content Server error", async () => {
    const error = { code: "unreachable", retryable: true, url } as const;
    const { read } = annotations(() => err(error));
    expect(await readAnnotationCounts([327], read)).toEqual(err(error));
  });
});

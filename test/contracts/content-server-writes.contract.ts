// What the ContentServerWrites port promises, stated once and run against two targets (ADR-0025):
// FakeContentServer and the real adapter over the replay server. The scenarios are the writes #31
// recorded on a copy of the Test library: Book 3's tags set to ["probe"], the probe EPUB added as
// Book 16 and then refused as a duplicate, Book 16 removed, and Book 99, which never existed, "removed". The failure cases of every write method (#33): Calibre
// refuses it (403) and the connection drops after the request. Each target enters those states its
// own way: the fake through failNext, the adapter through the 403 recording and the replay drop.
import { describe, expect, it } from "vitest";
import type { ContentServer, ContentServerWrites } from "../../src/app/ports/content-server.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { CASE_ONLY_TAGS, PROBE_EPUB } from "../fakes/record-targets.js";

/** Calibre's reason in the 403 the read-only server sent (#31 recording). */
export const REFUSAL_REASON = "Anonymous users are not allowed to make changes";

/** The file the recorder added: Calibre reads Write Probe by Probe Author from it. */
export const PROBE_FILE = { name: "write-probe.epub", bytes: PROBE_EPUB };

/** A write method of the port. */
export type WriteMethod = keyof ContentServerWrites;

/** Every write method, so a new one cannot miss the failure cases. */
export const WRITE_METHODS = ["setFields", "addBook", "deleteBooks"] as const satisfies readonly WriteMethod[];

/** One target of the suite: its write port, and how it enters each failure state. */
export interface WritesTarget {
  writes: ContentServerWrites;
  /** The read port over the same Library, to see what a write did to another Book (#245). */
  reads: Pick<ContentServer, "bookSummaries">;
  /** Calibre refuses the next write of `method` with HTTP 403 and {@link REFUSAL_REASON}. */
  refuseNext(method: WriteMethod): void;
  /** The next write of `method` reaches Calibre, and its connection drops before any answer. */
  dropNext(method: WriteMethod): void;
  /** How many writes of `method` reached the Content Server. */
  sent(method: WriteMethod): number;
}

/** One call of each write method, on the Test library. */
const CALLS: Record<WriteMethod, (writes: ContentServerWrites) => Promise<Result<unknown, ContentServerError>>> = {
  setFields: (writes) => writes.setFields("test-library", 3, { tags: ["probe"] }),
  addBook: (writes) => writes.addBook("test-library", PROBE_FILE, false),
  deleteBooks: (writes) => writes.deleteBooks("test-library", [16]),
  changeCategoryItem: (writes) =>
    writes.changeCategoryItem("test-library", { action: "remove", field: "tags", item: "Textbook" }),
};

export function describeContentServerWritesContract(name: string, makeTarget: () => Promise<WritesTarget>): void {
  describe(`ContentServerWrites contract: ${name}`, () => {
    it("sets a Field and answers with the Book's Fields as stored, the Field replaced whole", async () => {
      const result = await (await makeTarget()).writes.setFields("test-library", 3, { tags: ["probe"] });
      expect(result).toMatchObject({
        ok: true,
        value: {
          title: "The Adventures of Sherlock Holmes",
          authors: ["Arthur Conan Doyle"],
          tags: ["probe"],
          series: "Sherlock Holmes",
          series_index: 1,
          rating: 5,
          languages: ["eng"],
          identifiers: { gutenberg: "1661" },
          pubdate: "1892-10-14T00:00:00+00:00",
          "#shelf": "Detective shelf",
        },
      });
    });

    it("adds a new file as the next Book, with the title and authors Calibre read from it", async () => {
      const result = await (await makeTarget()).writes.addBook("test-library", PROBE_FILE, false);
      expect(result).toEqual({
        ok: true,
        value: { added: true, bookId: 16, title: "Write Probe", authors: ["Probe Author"] },
      });
    });

    it("adds nothing the second time, naming the Book with the same title and authors", async () => {
      const { writes } = await makeTarget();
      await writes.addBook("test-library", PROBE_FILE, false);
      const again = await writes.addBook("test-library", PROBE_FILE, false);
      expect(again).toEqual({
        ok: true,
        value: {
          added: false,
          title: "Write Probe",
          authors: ["Probe Author"],
          duplicates: [{ title: "Write Probe", authors: ["Probe Author"] }],
        },
      });
    });

    it("removes the Book the probe added, Calibre answering with nothing to read", async () => {
      const { writes } = await makeTarget();
      await writes.addBook("test-library", PROBE_FILE, false);
      expect(await writes.deleteBooks("test-library", [16])).toEqual({ ok: true, value: undefined });
    });

    it("answers a removal of a Book that does not exist as Calibre does: the same success, nothing said", async () => {
      expect(await (await makeTarget()).writes.deleteBooks("test-library", [99])).toEqual({
        ok: true,
        value: undefined,
      });
    });

    // #245 recording: Calibre keeps one tag per name in any case, so a change of case is a rename.
    it("renames a tag on every Book when one Book's set-fields changes only its case", async () => {
      const { writes, reads } = await makeTarget();
      await writes.setFields("test-library", 10, { tags: CASE_ONLY_TAGS });
      expect(await reads.bookSummaries("test-library", [5])).toMatchObject({
        ok: true,
        value: [{ id: 5, tags: ["Поэзия", "classic"] }],
      });
    });

    describe.each(WRITE_METHODS)("%s failures", (method) => {
      it("is write_access_denied with Calibre's reason when Calibre refuses the write", async () => {
        const target = await makeTarget();
        target.refuseNext(method);
        expect(await CALLS[method](target.writes)).toMatchObject({
          ok: false,
          error: { code: "write_access_denied", retryable: false, reason: REFUSAL_REASON },
        });
      });

      it("is write_unconfirmed, sent once, when the connection drops after the request", async () => {
        const target = await makeTarget();
        target.dropNext(method);
        const result = await CALLS[method](target.writes);
        expect([result, target.sent(method)]).toMatchObject([
          { ok: false, error: { code: "write_unconfirmed", retryable: false } },
          1,
        ]);
      });
    });
  });
}

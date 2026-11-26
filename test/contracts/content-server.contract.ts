// What the ContentServer port promises, stated once and run against two targets (ADR-0015): the
// in-memory FakeContentServer and the real adapter over the replay server. The scenario is the
// Test library: one Library `test-library` of 8 Books, FTS on, Calibre 9.19.0.
import { describe, expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports.js";

export function describeContentServerContract(name: string, makeServer: () => Promise<ContentServer>): void {
  describe(`ContentServer contract: ${name}`, () => {
    it("lists the Libraries with the default one and the Calibre version", async () => {
      const result = await (await makeServer()).libraryInfo();
      expect(result).toMatchObject({
        ok: true,
        value: {
          libraries: [{ id: "test-library", name: "test-library" }],
          defaultLibraryId: "test-library",
          calibreVersion: { text: "9.19.0" },
          authScheme: "none",
        },
      });
    });

    it("says whether full-text search is enabled for a Library", async () => {
      expect(await (await makeServer()).ftsEnabled("test-library")).toEqual({ ok: true, value: true });
    });

    it("fails as a value, not a throw, for a Library it does not serve", async () => {
      const result = await (await makeServer()).ftsEnabled("no-such-library");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false } });
    });

    it("counts the Books in a Library", async () => {
      expect(await (await makeServer()).bookCount("test-library")).toEqual({ ok: true, value: 8 });
    });

    it("fails the Book count as a value, not a throw, for a Library it does not serve", async () => {
      const result = await (await makeServer()).bookCount("nolib");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 404 } });
    });

    it("finds the Books a Calibre search expression matches, with the total", async () => {
      const result = await (await makeServer()).search("test-library", "tags:detective", { offset: 0, limit: 100 });
      expect(result).toEqual({ ok: true, value: { total: 2, bookIds: [3, 10] } });
    });

    it("passes quotes and operators of a search expression through unchanged", async () => {
      const result = await (
        await makeServer()
      ).search("test-library", 'series:"=Sherlock Holmes"', {
        offset: 0,
        limit: 100,
      });
      expect(result).toEqual({ ok: true, value: { total: 2, bookIds: [3, 10] } });
    });

    it("matches every Book, by title, for the empty expression", async () => {
      const result = await (await makeServer()).search("test-library", "", { offset: 0, limit: 100 });
      expect(result).toEqual({ ok: true, value: { total: 8, bookIds: [3, 11, 7, 4, 10, 8, 9, 5] } });
    });

    it("answers a search that matches nothing with a zero total, not a failure", async () => {
      const result = await (await makeServer()).search("test-library", "title:nosuchbook", { offset: 0, limit: 100 });
      expect(result).toEqual({ ok: true, value: { total: 0, bookIds: [] } });
    });

    it("gives the title and authors of each Book asked for, in the order asked", async () => {
      const result = await (await makeServer()).bookSummaries("test-library", [3, 4, 5, 7, 8, 9, 10, 11]);
      expect(result.ok && result.value.map((b) => b.id)).toEqual([3, 4, 5, 7, 8, 9, 10, 11]);
      expect(result.ok && result.value.slice(0, 3)).toEqual([
        { id: 3, title: "The Adventures of Sherlock Holmes", authors: ["Arthur Conan Doyle"] },
        { id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay", "James Madison"] },
        { id: 5, title: "Красавице, которая нюхала табак", authors: ["Александр Пушкин"] },
      ]);
    });

    it("fails a search as a value, not a throw, for a Library it does not serve", async () => {
      const result = await (await makeServer()).search("nolib", "", { offset: 0, limit: 1 });
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 404 } });
    });
  });
}

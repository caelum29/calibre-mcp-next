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
  });
}

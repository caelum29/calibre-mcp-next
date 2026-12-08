// What the ContentServer port promises of a metadata lookup (#457), run inside the ContentServer
// contract against the FakeContentServer and the HTTP adapter over the lookups recorded on Calibre
// 9.20, with the metadata sources configured on the recording Mac.
import { describe, expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import { LOOKUP_BY_ISBN, LOOKUP_BY_TITLE, LOOKUP_NOTHING, LOOKUP_REFUSED } from "../fakes/record-targets.js";
import type { CalibreWrites } from "./content-server.contract.js";
import { REFUSAL_REASON } from "./content-server-writes.contract.js";

export function describeMetadataLookupContract(makeServer: (writes?: CalibreWrites) => Promise<ContentServer>): void {
  describe("metadata lookup (#457)", () => {
    it("finds a Book by its ISBN alone, the best match first, in this server's units", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 14, LOOKUP_BY_ISBN);
      expect(result.ok && result.value.candidates[0]).toMatchObject({
        title: "Structure and Interpretation of Computer Programs - 2nd Edition",
        authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
        publisher: "MIT Press",
        published: "1996-07-25",
        // Calibre's 10 is five stars
        rating: 5,
        tags: ["Computers", "Computer Science", "Programming", "Algorithms", "Compilers"],
        identifiers: { google: "iL34DwAAQBAJ", isbn: "9780262510875", amazon: "0262510871" },
        languages: ["English"],
      });
    });

    it("gives a candidate only the Fields its sources found, and the Fields the owner keeps from downloads", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 14, LOOKUP_BY_ISBN);
      expect(result.ok && result.value.candidates[1]).toEqual({
        title: "[0262510871] [9780262510875] Structure and Interpretation of Computer Programs - 2nd Edition-Paperback",
        authors: ["Unknown Author"],
        identifiers: { amazon: "B07L6PGYBN" },
        languages: ["English"],
      });
      expect(result.ok && result.value.ignoredFields).toEqual(["tags"]);
    });

    it("keeps a candidate's comments as the HTML Calibre sends", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 14, LOOKUP_BY_ISBN);
      expect(result.ok && result.value.candidates[0]?.comments).toMatch(
        /^<p><em>Structure and Interpretation of Computer Programs<\/em> has had a dramatic impact/,
      );
    });

    it("finds Books by title and author, ranked as Calibre ranks them, rated in stars", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 12, LOOKUP_BY_TITLE);
      const candidates = result.ok ? result.value.candidates : [];
      expect(candidates.map(({ title, rating, identifiers }) => [title, rating, identifiers?.["isbn"]])).toEqual([
        ["Discrete Mathematics: An Open Introduction", 4, "9781792901690"],
        ["An Introduction to Discrete Mathematics", undefined, undefined],
        ["Discrete Mathematics: An Open Introduction for Teachers", 5, "9781724572639"],
        ["Discrete Mathematics", 4, "9781032966168"],
      ]);
    });

    it("finds nothing for a Book no source knows, as an answer", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 9, LOOKUP_NOTHING);
      expect(result).toEqual({ ok: true, value: { candidates: [], ignoredFields: ["tags"] } });
    });

    it("fails as a 404 bad_response for a Book the Library does not have", async () => {
      const result = await (await makeServer()).lookupMetadata("test-library", 99, LOOKUP_BY_TITLE);
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 404 } });
    });

    // it writes nothing, yet Calibre lets only a login that may write start one
    it("is refused as write_access_denied, with Calibre's reason, where Calibre refuses writes", async () => {
      const result = await (await makeServer("refused")).lookupMetadata("test-library", 4, LOOKUP_REFUSED);
      expect(result).toMatchObject({
        ok: false,
        error: { code: "write_access_denied", retryable: false, reason: REFUSAL_REASON },
      });
    });
  });
}

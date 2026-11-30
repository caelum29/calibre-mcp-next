// What the ContentServerWrites port promises, stated once and run against two targets (ADR-0025):
// FakeContentServer and the real adapter over the replay server. The scenario is the write #31
// recorded on a copy of the Test library: Book 3's tags set to ["probe"].
import { describe, expect, it } from "vitest";
import type { ContentServerWrites } from "../../src/app/ports/content-server.js";

export function describeContentServerWritesContract(
  name: string,
  makeWrites: () => Promise<ContentServerWrites>,
): void {
  describe(`ContentServerWrites contract: ${name}`, () => {
    it("sets a Field and answers with the Book's Fields as stored, the Field replaced whole", async () => {
      const result = await (await makeWrites()).setFields("test-library", 3, { tags: ["probe"] });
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
  });
}

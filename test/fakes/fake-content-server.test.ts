// The fake Content Server must answer any search expression: the catalog property test generates
// them, and a plain-object lookup turned `valueOf` into an `[internal]` result.
import { describe, expect, it } from "vitest";
import { ok } from "../../src/domain/result.js";
import { aLibrary } from "./builders.js";
import { FakeContentServer } from "./fake-content-server.js";

describe("FakeContentServer search", () => {
  it.each(["valueOf", "toString", "constructor", "__proto__"])(
    "matches nothing for %s, an expression nobody named",
    async (query) => {
      const library = aLibrary({ id: "lib", name: "Lib" });
      const server = new FakeContentServer({
        info: { libraries: [library], defaultLibraryId: "lib" },
        matches: { lib: { dune: [1] } },
      });

      await expect(server.search("lib", query, { offset: 0, limit: 10 })).resolves.toEqual(
        ok({ total: 0, bookIds: [] }),
      );
    },
  );
});

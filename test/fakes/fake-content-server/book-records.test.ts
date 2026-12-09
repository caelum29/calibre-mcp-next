import { describe, expect, it } from "vitest";
import { ok } from "../../../src/domain/kernel/result.js";
import { aLibrary } from "../builders.js";
import { FakeContentServer } from "../fake-content-server.js";

// The catalog property test generates search expressions; a plain-object lookup turned `valueOf`
// into an `[internal]` result.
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

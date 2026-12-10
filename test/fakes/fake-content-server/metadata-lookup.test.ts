import { describe, expect, it } from "vitest";
import { ok } from "../../../src/domain/kernel/result.js";
import { aBook, aCalibreVersion, aLibrary } from "../builders.js";
import { FakeContentServer } from "../fake-content-server.js";

describe("FakeContentServer metadata lookup (#457)", () => {
  const book = aBook({ id: 14 });
  const query = { identifiers: { isbn: "9780262510875" } };
  const libraries = [aLibrary({ id: "My_Books" })];

  it("is calibre_too_old, naming 9.19, on a Calibre older than 9.19", async () => {
    const fake = new FakeContentServer({
      info: { libraries, calibreVersion: aCalibreVersion("9.18.0") },
      books: { My_Books: [book] },
    });
    expect(await fake.lookupMetadata("My_Books", 14, query)).toMatchObject({
      ok: false,
      error: { code: "calibre_too_old", retryable: false, needed: "9.19" },
    });
  });

  it("finds nothing for a lookup it was not given, with no Field kept from downloads", async () => {
    const fake = new FakeContentServer({ info: { libraries }, books: { My_Books: [book] } });
    expect(await fake.lookupMetadata("My_Books", 14, query)).toEqual(ok({ candidates: [], ignoredFields: [] }));
  });
});

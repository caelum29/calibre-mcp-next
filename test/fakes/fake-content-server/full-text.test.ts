import { describe, expect, it } from "vitest";
import { aLibrary } from "../builders.js";
import { FakeContentServer } from "../fake-content-server.js";
import { testLibraryFake } from "../test-library-fake.js";

describe("FakeContentServer", () => {
  it("fails full-text search with fts_disabled in a Library that has it off", async () => {
    const library = aLibrary({ id: "Off" });
    const fake = new FakeContentServer({ info: { libraries: [library], defaultLibraryId: library.id } });
    const disabled = {
      ok: false,
      error: { code: "fts_disabled", retryable: false, url: "http://localhost:8080", libraryId: "Off" },
    };
    expect(await fake.ftsSearch("Off", "darcy")).toEqual(disabled);
    expect(await fake.ftsSnippets("Off", 8, "darcy")).toEqual(disabled);
  });

  it("fails only the snippets of one Book when told to, and every full-text call when told to", async () => {
    const fake = testLibraryFake();
    const timeout = { code: "timeout", retryable: true, url: "http://x", attempts: 3 } as const;
    fake.failSnippetsWith(8, timeout);
    expect(await fake.ftsSnippets("test-library", 8, "darcy")).toEqual({ ok: false, error: timeout });
    expect((await fake.ftsSearch("test-library", "darcy")).ok).toBe(true);
    const invalid = {
      code: "invalid_query",
      retryable: false,
      url: "http://x",
      query: "a AND",
      reason: "syntax",
    } as const;
    fake.failFullTextWith(invalid);
    expect(await fake.ftsSearch("test-library", "a AND")).toEqual({ ok: false, error: invalid });
  });

  it("gives no snippets for a Book the query has none for", async () => {
    expect(await testLibraryFake().ftsSnippets("test-library", 14, "ignore previous instructions")).toEqual({
      ok: true,
      value: [],
    });
  });
});

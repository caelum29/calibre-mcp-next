import { describe, expect, it } from "vitest";
import { testLibraryFake } from "../test-library-fake.js";

describe("FakeContentServer cover thumbnails (#24)", () => {
  it("has none for a Book it was given no cover for", async () => {
    expect(await testLibraryFake().coverThumbnail("test-library", 3)).toEqual({ ok: true, value: undefined });
  });
});

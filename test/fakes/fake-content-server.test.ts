import { describe, expect, it } from "vitest";
import { describeContentServerContract } from "../contracts/content-server.contract.js";
import { aLibrary } from "./builders.js";
import { FakeContentServer } from "./fake-content-server.js";

/** The Test library as the fake knows it: one Library of 8 Books, FTS on, Calibre 9.19.0. */
function testLibraryFake(): FakeContentServer {
  const library = aLibrary({ id: "test-library", name: "test-library" });
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    ftsLibraryIds: [library.id],
    bookCounts: { [library.id]: 8 },
  });
}

describeContentServerContract("FakeContentServer", () => Promise.resolve(testLibraryFake()));

describe("FakeContentServer", () => {
  it("fails every call with the given error until it recovers", async () => {
    const fake = testLibraryFake();
    fake.failWith({ code: "unreachable", retryable: true, url: "http://x" });
    expect((await fake.libraryInfo()).ok).toBe(false);
    expect((await fake.ftsEnabled("test-library")).ok).toBe(false);
    fake.recover();
    expect((await fake.libraryInfo()).ok).toBe(true);
  });

  it("hands out copies, so a test cannot change what the next call sees", async () => {
    const fake = testLibraryFake();
    const first = await fake.libraryInfo();
    if (first.ok) first.value.libraries.length = 0;
    const second = await fake.libraryInfo();
    expect(second.ok && second.value.libraries).toHaveLength(1);
  });
});

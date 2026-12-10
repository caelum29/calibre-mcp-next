import { describe, expect, it } from "vitest";
import { testLibraryFake } from "../test-library-fake.js";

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

describe("FakeContentServer Write access (#223)", () => {
  it("records each probe by Library ID", async () => {
    const fake = testLibraryFake();
    await fake.writeAccess("test-library");
    expect(fake.writeAccessProbes).toEqual(["test-library"]);
  });

  it("answers unknown, with why, while every call fails", async () => {
    const fake = testLibraryFake("refused");
    fake.failWith({ code: "timeout", retryable: true, url: "http://x", attempts: 1 });
    expect(await fake.writeAccess("test-library")).toEqual({ access: "unknown", reason: "the probe timed out" });
  });
});

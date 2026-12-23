// Calibre's "Virtual library on startup" choice in the fake (#500): no request reads it, so #497 probed
// it from a set preference: rename carries it to the new name, remove clears it, replace keeps it.
import { describe, expect, it } from "vitest";
import { aLibrary } from "../builders.js";
import { FakeContentServer } from "../fake-content-server.js";

const LIB = "lib";

const shelf = () =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB })], defaultLibraryId: LIB },
    virtualLibraries: { [LIB]: { Craft: "tags:craft", Leisure: "tags:fun" } },
    startupVirtualLibraries: { [LIB]: "Craft" },
  });

describe("the startup Virtual library of FakeContentServer", () => {
  it("keeps the choice when the chosen one gets another expression", async () => {
    const fake = shelf();
    await fake.addVirtualLibrary(LIB, { name: "Craft", expression: "tags:wood", replace: true });
    expect(fake.startupChoice(LIB)).toBe("Craft");
  });

  it("carries the choice to the new name, and clears it on removal", async () => {
    const fake = shelf();
    await fake.renameVirtualLibrary(LIB, "Craft", "Making");
    const renamed = fake.startupChoice(LIB);
    await fake.removeVirtualLibrary(LIB, "Making");
    expect([renamed, fake.startupChoice(LIB)]).toEqual(["Making", undefined]);
  });

  it("leaves the choice alone for another Virtual library", async () => {
    const fake = shelf();
    await fake.removeVirtualLibrary(LIB, "Leisure");
    expect(fake.startupChoice(LIB)).toBe("Craft");
  });
});

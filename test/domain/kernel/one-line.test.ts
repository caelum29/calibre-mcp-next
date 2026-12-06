// The kernel's line helpers (#385): `cut` shortens an untrusted value to its share of a line, with
// `…` marking the cut, so every report sizes its lines the same way.
import { describe, expect, it } from "vitest";
import { cut } from "../../../src/domain/kernel/one-line.js";

describe("cut", () => {
  it("keeps a value as long as the cap", () => {
    expect(cut("Emma", 4)).toBe("Emma");
  });

  it("shortens a longer value to the cap, its last character an ellipsis", () => {
    expect(cut("Persuasion", 5)).toBe("Pers…");
  });
});

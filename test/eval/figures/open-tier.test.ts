// The open tier of the Figures golden set as a part of `pnpm check`: it runs where the book files of the Test
// library are, and elsewhere its name says why it is skipped (ADR-0058).
import { describe, expect, it } from "vitest";

import { connected, openTier } from "./connected.js";
import { reportOpenTier, skipReason } from "./tier.js";

const skipped = skipReason(openTier, connected);
// Vitest's default reporter counts a skipped test and keeps its name to itself
if (skipped !== undefined) process.stderr.write(`Figures golden set, open tier: skipped: ${skipped}\n`);

describe.skipIf(skipped !== undefined)(`the open tier${skipped === undefined ? "" : ` (skipped: ${skipped})`}`, () => {
  it("gives every Golden figure its frozen verdict, and no Figure on a negative page", async () => {
    const { pass, lines } = await reportOpenTier(openTier, connected);
    expect(pass, lines.join("\n")).toBe(true);
  });
});

// What the model reads when the conversion a list of Figures starts with was killed or did not start (#962): unlike a
// PDF whose Figures cannot be listed, another call may work.
import { expect, it } from "vitest";
import { describeUnreadFigures } from "../../../src/domain/figures/figure-errors.js";

it.each([
  ["list", "Reading the Figures of the PDF", "cannot be listed"],
  ["show", "Reading the images of the PDF", "cannot be shown"],
] as const)("says to try again when the program stopped, not that it can never %s", (purpose, reading, never) => {
  const error = { code: "extraction_failed", retryable: true, format: "pdf", detail: "spawn EAGAIN" } as const;
  const message = describeUnreadFigures(error, purpose);
  expect(message).toMatch(new RegExp(String.raw`^${reading} stopped .*\(spawn EAGAIN\)\. Try again`));
  expect(message).not.toContain(never);
});

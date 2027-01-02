// What the model reads when the conversion a list of Figures starts with was killed or did not start (#962): unlike a
// PDF whose Figures cannot be listed, another call may work.
import { expect, it } from "vitest";
import { describeUnreadFigures } from "../../../src/domain/figures/figure-errors.js";

it("says to try again when the program stopped, not that the Figures cannot be listed", () => {
  const error = { code: "extraction_failed", retryable: true, format: "pdf", detail: "spawn EAGAIN" } as const;
  const message = describeUnreadFigures(error);
  expect(message).toMatch(/^Reading the Figures of the PDF stopped .*\(spawn EAGAIN\)\. Try again/);
  expect(message).not.toContain("cannot be listed");
});

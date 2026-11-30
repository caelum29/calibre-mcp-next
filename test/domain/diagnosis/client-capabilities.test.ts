// Domain seam (#34, ADR-0003 points 3 and 4): which capabilities a client declared, whether it
// takes a form-mode elicitation, and the path a destructive write's Confirmation takes.
import { describe, expect, it } from "vitest";
import { confirmationPath, declaredCapabilities } from "../../../src/domain/diagnosis/client-capabilities.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";

describe("declaredCapabilities", () => {
  it.each<[string, JsonObject, boolean]>([
    ["an empty elicitation capability, form mode as the spec reads it", { elicitation: {} }, true],
    ["form mode", { elicitation: { form: {} } }, true],
    ["form and URL mode", { elicitation: { form: {}, url: {} } }, true],
    ["URL mode only", { elicitation: { url: {} } }, false],
    ["no elicitation", { roots: {} }, false],
    ["an elicitation that is null", { elicitation: null }, false],
    ["an elicitation that is a list", { elicitation: ["form"] }, false],
    ["an elicitation that is text", { elicitation: "form" }, false],
  ])("reads %s", (_, declared, formElicitation) => {
    expect(declaredCapabilities(declared)).toEqual({
      names: Object.keys(declared),
      formElicitation,
    });
  });
});

describe("confirmationPath", () => {
  it("asks the human only where form elicitation is declared", () => {
    expect([
      confirmationPath({ names: ["elicitation"], formElicitation: true }),
      confirmationPath({ names: ["elicitation"], formElicitation: false }),
      confirmationPath("unknown"),
    ]).toEqual(["elicitation", "in_band", "in_band"]);
  });
});

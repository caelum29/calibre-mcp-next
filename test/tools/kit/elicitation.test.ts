// ADR-0034 (#34): the input_required result src/ builds by hand, without the SDK, is exactly what the
// SDK's own builder makes, so an SDK bump that changes the wire shape fails here first. This test
// may import the SDK; src/ may not.
import { inputRequired } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { CONFIRM_KEY, CONFIRM_SCHEMA, elicitConfirmation } from "../../../src/tools/kit/elicitation.js";
import { answerIn, capabilitiesIn } from "../../../src/tools/kit/elicitation.js";

describe("elicitConfirmation", () => {
  it("equals the SDK's inputRequired with one form elicitation and the Confirmation as requestState", () => {
    const message = "Remove 2 Books from Library test-library?";
    expect(elicitConfirmation({ message, token: "payload.signature" })).toEqual(
      inputRequired({
        inputRequests: { [CONFIRM_KEY]: inputRequired.elicit({ message, requestedSchema: CONFIRM_SCHEMA }) },
        requestState: "payload.signature",
      }),
    );
  });
});

// The human's answer comes from the client unvalidated (ADR-0034): only an accepted form whose
// confirm is exactly true is a yes, and a call without both the echoed state and an answer is none.
describe("answerIn", () => {
  it.each<[string, unknown, boolean]>([
    ["an accepted form with confirm true", { action: "accept", content: { confirm: true } }, true],
    ["an accepted form with confirm false", { action: "accept", content: { confirm: false } }, false],
    ["an accepted form with confirm as the string true", { action: "accept", content: { confirm: "true" } }, false],
    ["an accepted form with no content", { action: "accept" }, false],
    ["a declined form", { action: "decline" }, false],
    ["a cancelled form", { action: "cancel", content: { confirm: true } }, false],
  ])("reads %s with the echoed token", (_, response, accepted) => {
    expect(answerIn("tok.sig", response)).toEqual({ token: "tok.sig", accepted });
  });

  it("is no answer without an echoed token, or without a response to the form", () => {
    const yes = { action: "accept", content: { confirm: true } };
    expect([
      answerIn(undefined, yes),
      answerIn("tok.sig", undefined),
      answerIn("tok.sig", { action: "maybe" }),
    ]).toEqual([undefined, undefined, undefined]);
  });
});

describe("capabilitiesIn", () => {
  it("reads the capabilities of a 2026-07-28 envelope", () => {
    const envelope = { "io.modelcontextprotocol/clientCapabilities": { elicitation: {}, roots: {} } };
    expect(capabilitiesIn(envelope)).toEqual({ names: ["elicitation", "roots"], formElicitation: true });
  });

  it("is unknown without an envelope, as on a legacy connection", () => {
    expect([capabilitiesIn(undefined), capabilitiesIn({})]).toEqual(["unknown", "unknown"]);
  });
});

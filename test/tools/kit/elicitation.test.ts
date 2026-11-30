// ADR-0034 (#34): the input_required result src/ builds by hand, without the SDK, is exactly what the
// SDK's own builder makes, so an SDK bump that changes the wire shape fails here first. This test
// may import the SDK; src/ may not.
import { inputRequired } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { CONFIRM_KEY, CONFIRM_SCHEMA, elicitConfirmation } from "../../../src/tools/kit/elicitation.js";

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

// The human's Confirmation through MRTR elicitation (ADR-0003, ADR-0034), without the SDK: the
// input_required result is a hand-built literal (the SDK calls those "equally legal"), and the
// client capabilities, the echoed requestState and the human's answer are read from McpContext.
import type { FormElicitation, InputRequiredResult } from "./types.js";

/** The key of the one elicitation a Confirmation asks for, in inputRequests and inputResponses. */
export const CONFIRM_KEY = "confirm";

/** The form the human answers: one yes/no, no by default. */
export const CONFIRM_SCHEMA: FormElicitation["params"]["requestedSchema"] = {
  type: "object",
  properties: {
    [CONFIRM_KEY]: {
      type: "boolean",
      title: "Yes, go ahead",
      description: "Tick to confirm what the message above lists; leave it to change nothing.",
      default: false,
    },
  },
  required: [CONFIRM_KEY],
};

/** The input_required result that shows the human `message` and carries the Confirmation `token` back. */
export function elicitConfirmation(question: { message: string; token: string }): InputRequiredResult {
  throw new Error(`not implemented: elicitConfirmation ${question.message}`);
}

// The human's Confirmation through MRTR elicitation (ADR-0003, ADR-0034), without the SDK: the
// input_required result is a hand-built literal (the SDK calls those "equally legal"), and the
// client capabilities, the echoed requestState and the human's answer are read from McpContext.
import type { McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { declaredCapabilities, type ClientCapabilities } from "../../domain/diagnosis/client-capabilities.js";
import type { JsonValue } from "../../domain/kernel/json.js";
import type { FormElicitation, InputRequiredResult } from "./types.js";

const jsonValue: z.ZodType<JsonValue> = z.json();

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

/** What the human is asked, and the Confirmation token their answer comes back with. */
export interface ConfirmationQuestion {
  message: string;
  token: string;
}

/** The input_required result that shows the human `message` and carries the Confirmation `token` back. */
export function elicitConfirmation({ message, token }: ConfirmationQuestion): InputRequiredResult {
  return {
    resultType: "input_required",
    inputRequests: {
      [CONFIRM_KEY]: {
        method: "elicitation/create",
        params: { mode: "form", message, requestedSchema: CONFIRM_SCHEMA },
      },
    },
    // Signed: the client echoes it back, and the spec requires integrity protection (ADR-0003 point 2).
    requestState: token,
  };
}

// The 2026-07-28 envelope key of the client's declared capabilities; a legacy request has no envelope.
const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const envelopeCapabilities = z.object({ [CAPABILITIES]: z.record(z.string(), jsonValue) });

/**
 * What the connection's client declared, from the request's envelope; `unknown` on a legacy
 * connection, whose initialize capabilities @nestjs/mcp does not expose (ADR-0034).
 */
export function clientCapabilitiesOf(ctx: McpContext): ClientCapabilities {
  return capabilitiesIn(ctx.server.mcpReq.envelope);
}

/** The capabilities a request envelope declares, or `unknown` without one. */
export function capabilitiesIn(envelope: unknown): ClientCapabilities {
  // The SDK types the envelope as `{}` (2.4.0), so it is parsed for the one key read here.
  const parsed = envelopeCapabilities.safeParse(envelope);
  return parsed.success ? declaredCapabilities(parsed.data[CAPABILITIES]) : "unknown";
}

// The human's answer to the form, as the client sends it: untrusted, so parsed (ADR-0034).
const answer = z.object({
  action: z.enum(["accept", "decline", "cancel"]),
  content: z.object({ [CONFIRM_KEY]: z.unknown() }).optional(),
});

/**
 * The Confirmation token the client echoed and whether the human accepted it: only an accepted
 * form with confirm exactly true is a yes. Undefined when the call carries no answer to a form.
 */
export function confirmationAnswer(ctx: McpContext): ConfirmationAnswer | undefined {
  return answerIn(ctx.server.mcpReq.requestState(), ctx.server.mcpReq.inputResponses?.[CONFIRM_KEY]);
}

/** The Confirmation token the client echoed and the human's yes or no to it. */
export interface ConfirmationAnswer {
  token: string;
  accepted: boolean;
}

/** The answer in an echoed requestState and the response to the confirm form, as the client sent them. */
export function answerIn(requestState: unknown, formResponse: unknown): ConfirmationAnswer | undefined {
  const response = answer.safeParse(formResponse);
  if (typeof requestState !== "string" || !response.success) return undefined;
  const token = requestState;
  const { action, content } = response.data;
  return { token, accepted: action === "accept" && content?.[CONFIRM_KEY] === true };
}

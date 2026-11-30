// What a client declared it can do, as far as this server acts on it (ADR-0003 points 3 and 4): a
// destructive write asks the human through form elicitation only on a client that declares it,
// and in-band otherwise, also when the capabilities are unknown (a legacy connection, ADR-0034).
import type { JsonObject } from "../kernel/json.js";

/** The capabilities a 2026-07-28 request's envelope declared. */
export interface DeclaredCapabilities {
  /** The capability names, in the order the client gave them. */
  names: string[];
  /** Whether the client takes a form-mode elicitation. */
  formElicitation: boolean;
}

/** Declared capabilities, or `unknown` where the connection does not show them. */
export type ClientCapabilities = DeclaredCapabilities | "unknown";

/** How a destructive write gets its Confirmation on this connection. */
export type ConfirmationPath = "elicitation" | "in_band";

/**
 * The capabilities a client declared. `elicitation: {}` means form mode (the spec keeps it for
 * clients written before URL mode); `elicitation: { url: {} }` alone does not.
 */
export function declaredCapabilities(declared: JsonObject): DeclaredCapabilities {
  const elicitation = declared["elicitation"];
  const modes =
    typeof elicitation === "object" && elicitation !== null && !Array.isArray(elicitation) ? elicitation : undefined;
  const formElicitation = modes !== undefined && ("form" in modes || !("url" in modes));
  return { names: Object.keys(declared), formElicitation };
}

/** The path a destructive write's Confirmation takes: the human only where form elicitation is declared. */
export function confirmationPath(capabilities: ClientCapabilities): ConfirmationPath {
  return capabilities !== "unknown" && capabilities.formElicitation ? "elicitation" : "in_band";
}

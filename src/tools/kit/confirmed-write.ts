// The one way a Write tool asks for a Confirmation (#289): a client that declares form elicitation
// gets the Preview as a form, any other connection gets it in-band with a confirmation token the model
// passes back (ADR-0003, ADR-0034).
import type { McpContext } from "@nestjs/mcp";
import { confirmationPath } from "../../domain/diagnosis/client-capabilities.js";
import type { Result } from "../../domain/kernel/result.js";
import {
  clientCapabilitiesOf,
  confirmationAnswer,
  elicitConfirmation,
  type ConfirmationAnswer,
} from "./elicitation.js";
import { inputRequiredWith, type OutcomeFacts } from "./result.js";
import type { InputRequiredResult, ToolResult } from "./types.js";

/** A report that asks for a Confirmation: the Preview and its signed token. */
interface AwaitingConfirmation {
  outcome: "preview";
  confirmation: string;
}

/** The Preview member of a use-case's report union. */
type PreviewOf<R> = Extract<R, AwaitingConfirmation>;

/** What a Write tool gives {@link confirmedWrite}: its use-case and how its reports read. */
export interface ConfirmedWriteCall<R extends { outcome: string }, E> {
  /** The use-case, with the answer to an earlier Preview or none for a new one. */
  run: (answer: ConfirmationAnswer | undefined) => Promise<Result<R, E>>;
  /** The message of the form the human answers. */
  question: (preview: PreviewOf<R>) => string;
  /** The call's facts for the Server log while the human is asked. */
  facts: (preview: PreviewOf<R>) => OutcomeFacts;
  /** The tool's ordinary result, for every other report and for a failure. */
  result: (report: Result<R, E>) => ToolResult;
}

/** Run a Write call on the path the client's capabilities give; `confirmation` is the token the model passed. */
export async function confirmedWrite<R extends { outcome: string }, E>(
  ctx: McpContext,
  confirmation: string | undefined,
  { run, question, facts, result }: ConfirmedWriteCall<R, E>,
): Promise<ToolResult | InputRequiredResult> {
  if (confirmationPath(clientCapabilitiesOf(ctx)) === "in_band") {
    return result(await run(confirmation === undefined ? undefined : { token: confirmation, accepted: true }));
  }
  // The human answers here, so a confirmation the model passes is never a yes (ADR-0003 point 1).
  const report = await run(confirmationAnswer(ctx));
  if (!report.ok || !isPreview(report.value)) return result(report);
  const preview = report.value;
  return inputRequiredWith(
    elicitConfirmation({ message: question(preview), token: preview.confirmation }),
    facts(preview),
  );
}

const isPreview = <R extends { outcome: string }>(report: R): report is PreviewOf<R> => report.outcome === "preview";

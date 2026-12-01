// Use-case: the Widget handle a tool result offers (ADR-0012), signed through the Signer port so any
// server process on the Data directory trusts it. A Signer that cannot sign (no key can be stored in
// the Data directory) costs the Widgets, never the result: the tool answers without a handle (#24).
import { err, ok, type Result } from "../domain/kernel/result.js";
import { issueWidgetHandle as signedHandle } from "../domain/widget/widget-handle.js";
import type { Signer } from "./ports/runtime.js";

export interface IssueWidgetHandlePorts {
  signer: Signer;
}

/** What a Handle names: the Library, the Book ids in the order the model saw them, a label. */
export interface WidgetHandleRequest {
  libraryId: string;
  bookIds: readonly number[];
  label?: string | undefined;
}

/** The Signer could not sign: the HMAC adapter found no key it could read or store. */
export interface SignerUnavailable {
  code: "signer_unavailable";
  reason: string;
}

export function issueWidgetHandle(
  ports: IssueWidgetHandlePorts,
  request: WidgetHandleRequest,
): Result<string, SignerUnavailable> {
  try {
    return ok(signedHandle(ports.signer, request));
  } catch (error) {
    // The adapter throws on its first key read or write (hmac-signer.ts); here that is a missing Widget, not a bug.
    return err({ code: "signer_unavailable", reason: error instanceof Error ? error.message : String(error) });
  }
}

/** issueWidgetHandle bound to its ports: what a tool injects (ADR-0021). */
export type IssueWidgetHandle = (request: WidgetHandleRequest) => Result<string, SignerUnavailable>;

/** Binds issueWidgetHandle to its ports; the Slice module calls it through provideOverPorts. */
export const createIssueWidgetHandle =
  (ports: IssueWidgetHandlePorts): IssueWidgetHandle =>
  (request) =>
    issueWidgetHandle(ports, request);

/** DI token for {@link IssueWidgetHandle}. */
export const ISSUE_WIDGET_HANDLE = Symbol("IssueWidgetHandle");

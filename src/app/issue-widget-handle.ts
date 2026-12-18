// Use-case: the Widget handle a tool result offers (ADR-0012), signed through the Signer port so any
// server process on the Data directory trusts it. A Signer that cannot sign (no key can be stored in
// the Data directory) costs the Widgets, never the result: the tool answers without a handle (#24).
import type { Result } from "../domain/kernel/result.js";
import {
  issueWidgetHandle as signedHandle,
  signedOrUnavailable,
  type SignerUnavailable,
} from "../domain/widget/widget-handle.js";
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

export function issueWidgetHandle(
  ports: IssueWidgetHandlePorts,
  request: WidgetHandleRequest,
): Result<string, SignerUnavailable> {
  return signedOrUnavailable(() => signedHandle(ports.signer, request));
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

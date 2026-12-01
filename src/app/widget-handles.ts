// Use-case: the Widget handle a tool result carries (ADR-0012): the Library and the Book ids the
// model saw, signed through the Signer port so any server process on the Data directory trusts it.
import { issueWidgetHandle } from "../domain/widget/widget-handle.js";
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

/** Issuing Widget handles, bound to its ports: what a tool injects. */
export type IssueWidgetHandle = (request: WidgetHandleRequest) => string;

/** Binds the issuing of Widget handles to its ports; the Slice module calls it through provideOverPorts. */
export const createIssueWidgetHandle =
  (ports: IssueWidgetHandlePorts): IssueWidgetHandle =>
  (request) =>
    issueWidgetHandle(ports.signer, request);

/** DI token for {@link IssueWidgetHandle}. */
export const ISSUE_WIDGET_HANDLE = Symbol("IssueWidgetHandle");

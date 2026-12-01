// Use-case: issue the Widget handle a tool result carries (ADR-0012), signed through the Signer port. Stub for the RED commit of #24.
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

/** issueWidgetHandle bound to its ports: what a tool injects. */
export type IssueWidgetHandle = (request: WidgetHandleRequest) => string;

/** Binds the issuing of Widget handles to its ports. */
export const createIssueWidgetHandle =
  (ports: IssueWidgetHandlePorts): IssueWidgetHandle =>
  () => {
    throw new Error(`not implemented: issue with ${typeof ports.signer}`);
  };

/** DI token for {@link IssueWidgetHandle}. */
export const ISSUE_WIDGET_HANDLE = Symbol("IssueWidgetHandle");

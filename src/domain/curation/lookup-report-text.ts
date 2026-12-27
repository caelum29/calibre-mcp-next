// The words of calibre_lookup_metadata (ADR-0010, #461). Pure.
import type { SharedError } from "../diagnosis/shared-error.js";
import { describeSharedError } from "../diagnosis/shared-error.js";
import type { LookupReport } from "./lookup-report.js";

/** The report as the model reads it. */
export function formatLookupReport(_report: LookupReport): string {
  throw new Error("not implemented");
}

/** What the model reads when a lookup failed: the shared wording says "change" and "write", and a lookup makes none. */
export function describeLookupError(error: SharedError): string {
  return describeSharedError(error);
}

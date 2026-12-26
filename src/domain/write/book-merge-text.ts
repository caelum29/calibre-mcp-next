// The texts of calibre_merge_books (#493): the Preview, in-band or as the form the human answers, the merge
// that ran, one that stopped, a declined one, and why a call is refused. Pure.
import type { BooksMerged, MergeDeclined, MergeInvalid, MergePreview, MergeStopped } from "./book-merge.js";
import type { WrapMetadata } from "./report-lines.js";

const notImplemented = (what: string): never => {
  throw new Error(`${what}: not implemented`);
};

/** The in-band Preview: the whole merge, and how to apply it once the user says yes. */
export const formatMergePreview = (_preview: MergePreview, _wrap: WrapMetadata): string =>
  notImplemented("formatMergePreview");

/** The form message the human answers. */
export const formatMergeQuestion = (_preview: MergePreview): string => notImplemented("formatMergeQuestion");

/** A merge that ran to its end. */
export const formatBooksMerged = (_merged: BooksMerged): string => notImplemented("formatBooksMerged");

/** A merge that wrote something and then failed. */
export const formatMergeStopped = (_stopped: MergeStopped): string => notImplemented("formatMergeStopped");

/** The human said no: nothing changed. */
export const formatMergeDeclined = (_declined: MergeDeclined): string => notImplemented("formatMergeDeclined");

/** Why a call names no Book merge, and what to pass instead. */
export const describeMergeInvalid = (_error: MergeInvalid): string => notImplemented("describeMergeInvalid");

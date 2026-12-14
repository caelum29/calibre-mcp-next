// Where a folder call of calibre_add_books stands with the human (ADR-0047, #574): a Confirmation the
// call gives, or the one its Cursor carries, is read, checked against the folder and renewed for the
// next Cursor; without one, a folder of more than 20 files gets its Preview and a smaller one asks
// nothing. Pure: the use-case resolves the Library between the two steps.
import type { AddBooksReport } from "./add-books.js";
import type { FolderListing } from "./add-folder.js";
import { folderSummaryOf, type FolderRun } from "./add-page.js";
import { asksFirst, folderPreview, folderSize } from "./add-preview.js";
import {
  folderCallDigest,
  folderHeld,
  issueBinding,
  readBinding,
  type ConfirmationRefused,
  type ConfirmationSigner,
  type FolderBinding,
} from "./confirmation.js";
import { err, ok, type Result } from "../kernel/result.js";

/** The human's answer to a Preview: its Confirmation token and whether they said yes. */
export interface FolderAnswer {
  token: string;
  accepted: boolean;
}

/** One folder call as the human's side of it sees it. */
export interface FolderAsk {
  signer: ConfirmationSigner;
  /** When the call started, in milliseconds since the epoch. */
  now: number;
  run: FolderRun;
  listing: FolderListing;
  allowDuplicate: boolean;
  tagsFromFolders?: boolean;
  /** The answer the call gives; absent = the Cursor's Confirmation, if it carries one. */
  answer?: FolderAnswer | undefined;
}

/** A folder call that adds files: its Library and the Confirmation its next Cursor carries, or what it reports instead. */
export type FolderGate = { libraryId: string; confirmation?: string } | { report: AddBooksReport };

/** The call's answer, else the Cursor's Confirmation: a yes the human gave on the call that started the run. */
function answerOf({ answer, run }: FolderAsk): FolderAnswer | undefined {
  const carried = run.before?.confirmation;
  return answer ?? (carried === undefined ? undefined : { token: carried, accepted: true });
}

const callOf = (ask: FolderAsk): string =>
  folderCallDigest(ask.signer, {
    folder: ask.listing.realPath,
    allowDuplicate: ask.allowDuplicate,
    tagsFromFolders: ask.tagsFromFolders,
  });

/** The binding of the call's Confirmation, read before the Library is resolved; undefined when there is none. */
export function readFolderConfirmation(ask: FolderAsk): Result<FolderBinding | undefined, ConfirmationRefused> {
  const answer = answerOf(ask);
  if (!answer) return ok(undefined);
  return readBinding(ask.signer, answer.token, { purpose: "add_books", call: callOf(ask), now: ask.now });
}

/** Once the Library is resolved: the run, the human's no, the folder's Preview, or a Confirmation the folder no longer matches. */
export function folderGate(
  ask: FolderAsk,
  { libraryId, binding }: { libraryId: string; binding: FolderBinding | undefined },
): Result<FolderGate, ConfirmationRefused> {
  const folder = folderSummaryOf(ask.run, ask.listing);
  if (!binding) {
    if (!asksFirst(ask.listing)) return ok({ libraryId });
    const shown = {
      purpose: "add_books",
      shape: "folder",
      libraryId,
      call: callOf(ask),
      ...folderSize(ask.listing),
    } as const;
    const issued = issueBinding(ask.signer, shown, ask.now);
    return ok({
      report: { libraryId, files: [], folder, preview: folderPreview(ask.listing, issued, ask.tagsFromFolders) },
    });
  }
  if (!answerOf(ask)?.accepted) return ok({ report: { libraryId, files: [], folder, declined: true } });
  const held = folderHeld(binding, folderSize(ask.listing));
  if (held !== "held") return err(held);
  // renewed on every page, so a run that outlasts one Confirmation's minutes is not refused midway
  const renewed = issueBinding(ask.signer, { ...binding, ...folderSize(ask.listing) }, ask.now);
  return ok({ libraryId, confirmation: renewed.token });
}

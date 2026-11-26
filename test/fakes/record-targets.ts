// What `pnpm record:fixtures` records from the Test library (ADR-0015), shared by the recorder and
// the test that holds test/fixtures/content-server/ to it. A target is added here in any session;
// recording it needs the Mac, so until then it sits on PENDING_RECORDINGS with the issue it serves.
import { recordingName } from "./recording.js";

export const LIBRARY = "test-library";
/** Book ids in the Test library after setup; see assets/README in docs/test-library.md. */
export const BOOK_IDS = [3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const q = encodeURIComponent;

// #54: recorded on the next run on the Mac; until then its adapter test answers by hand.
const TEMPLATE_SEARCH = `/ajax/search/${LIBRARY}?query=${q('template:"{title}#@#:t:Pride"')}&num=20`;

/** Everything the Read slice will replay. One session on the Mac records all of it. */
export const OPEN_TARGETS: readonly string[] = [
  "/ajax/library-info",
  `/ajax/search/${LIBRARY}?num=100`,
  // The Book count of a Library: a search with zero results, reading its total.
  `/ajax/search/${LIBRARY}?num=0`,
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q('series:"=Sherlock Holmes"')}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q("title:nosuchbook")}&num=100`,
  // calibre_find_books (#17): a second page and two malformed expressions. Calibre 9.19 searches an
  // unmatched quote literally (200, no hits) and answers an unbalanced paren with 500 and no body.
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=1&offset=1`,
  `/ajax/search/${LIBRARY}?query=${q('tags:"detective')}&num=20`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=20`,
  // #54: the one expression Calibre 9.19 answers with 400 (TemplatesNotAllowed), and its refusal text.
  TEMPLATE_SEARCH,
  `/ajax/books/${LIBRARY}?ids=3,10`,
  `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`,
  ...BOOK_IDS.map((id) => `/ajax/book/${id}/${LIBRARY}`),
  // calibre_get_book (#18): a Book found by its uuid (Book 3).
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"')}&num=1`,
  `/ajax/book/99/${LIBRARY}`,
  "/ajax/search/nolib?num=1",
  "/ajax/search/nolib?num=0",
  `/ajax/categories/${LIBRARY}`,
  `/interface-data/init?library_id=${LIBRARY}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy`,
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}`,
  `/fts/search?library_id=${LIBRARY}&query=zzzznomatchzzzz`,
  `/fts/snippets/8?library_id=${LIBRARY}&query=darcy`,
  `/get/thumb/8/${LIBRARY}?sz=120x160`,
  `/get/thumb/9/${LIBRARY}?sz=120x160`,
];

/** Unauthenticated probes of servers that require a login: the 401 challenge. */
export const CHALLENGE_TARGETS: readonly string[] = ["/ajax/library-info"];

/** Login schemes a challenge target is recorded under, each from its own Content Server. */
export const CHALLENGE_TAGS = ["digest", "basic"] as const;

/**
 * Targets added before anyone could record them. An adapter test of such a target runs on a
 * hand-made body (an ADR-0015 exception) until the recording lands; the list only shrinks.
 */
export const PENDING_RECORDINGS: readonly PendingRecording[] = [{ target: TEMPLATE_SEARCH, issue: "#54" }];

/** The targets to check and the tags each challenge target is recorded under. */
export interface RecordTargets {
  open: readonly string[];
  challenge: readonly string[];
  tags: readonly string[];
}

/** A target whose recording is still to be made on the Mac, and the issue that needs it. */
export interface PendingRecording {
  target: string;
  /** Set for a challenge target: the login scheme it is recorded under. */
  tag?: string;
  issue: string;
}

export interface RecordingProblem {
  kind: "missing" | "no-longer-pending" | "stale";
  /** Fixture file name, with `.json`. */
  file: string;
  message: string;
}

interface ExpectedRecording {
  target: string;
  tag: string | undefined;
  file: string;
}

/** File name (without extension) the recorder writes for a target, tagged for a challenge probe. */
export function recordingFileName(target: string, tag?: string): string {
  return tag ? `${tag}--${recordingName(target)}` : recordingName(target);
}

function expectedRecordings(targets: RecordTargets): ExpectedRecording[] {
  const open = targets.open.map((target) => ({ target, tag: undefined }));
  const challenge = targets.tags.flatMap((tag) => targets.challenge.map((target) => ({ target, tag })));
  return [...open, ...challenge].map(({ target, tag }) => ({
    target,
    tag,
    file: `${recordingFileName(target, tag)}.json`,
  }));
}

const label = ({ target, tag }: { target: string; tag?: string | undefined }): string =>
  tag ? `${tag} challenge target ${target}` : `target ${target}`;

/** The problem with one expected recording, if any. */
function checkExpected(
  expected: ExpectedRecording,
  pending: PendingRecording | undefined,
  files: ReadonlySet<string>,
): RecordingProblem | undefined {
  const { file } = expected;
  if (pending && files.has(file)) {
    return {
      kind: "no-longer-pending",
      file,
      message: `${label(expected)} is on PENDING_RECORDINGS (${pending.issue}) but ${file} exists: remove it from PENDING_RECORDINGS.`,
    };
  }
  if (pending || files.has(file)) return undefined;
  return {
    kind: "missing",
    file,
    message:
      `${label(expected)} has no recording ${file}: record it with \`pnpm record:fixtures\` on the Mac, ` +
      "or add it to PENDING_RECORDINGS in test/fakes/record-targets.ts with the issue that needs it.",
  };
}

// The recorder deletes every fixture before it records, so a stale file appears only between
// recordings, after a target is removed or changed.
const staleProblem = (file: string): RecordingProblem => ({
  kind: "stale",
  file,
  message:
    `${file} is produced by no record target: delete it, or restore its target in ` +
    "test/fakes/record-targets.ts and re-record with `pnpm record:fixtures`.",
});

/** Every disagreement between the record targets, the pending list and the fixture files. */
export function recordingProblems(input: {
  targets: RecordTargets;
  pending: readonly PendingRecording[];
  files: readonly string[];
}): RecordingProblem[] {
  const files = new Set(input.files);
  const pendingFor = (expected: ExpectedRecording) =>
    input.pending.find((entry) => entry.target === expected.target && entry.tag === expected.tag);
  const expected = expectedRecordings(input.targets);
  const produced = new Set(expected.map(({ file }) => file));
  const stale = input.files.filter((file) => !produced.has(file)).map(staleProblem);
  return [
    ...expected.flatMap((each) => {
      const problem = checkExpected(each, pendingFor(each), files);
      return problem ? [problem] : [];
    }),
    ...stale,
  ];
}

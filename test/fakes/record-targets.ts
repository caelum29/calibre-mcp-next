// What `pnpm record:fixtures` records from the Test library (ADR-0015), shared by the recorder and
// the test that holds test/fixtures/content-server/ to it: reads, login challenges and, on a copy
// of the Library, writes and the reads that need a server of their own (ADR-0025, #177), and the plan
// of which of them one run records (`--only`, #435). A target not yet recorded sits on PENDING_RECORDINGS.
// The targets lie in one file per capability under record-targets/ (ADR-0046); this file assembles
// them and holds the checks every group shares.
import { parseArgs } from "node:util";
import { bodyHash, isGet, recordingName, type RequestBody } from "./recording.js";
import { ANNOTATION_TARGETS } from "./record-targets/annotations.js";
import { BOOK_FILE_WRITE_TARGETS, DATA_FILE_READ_TARGETS } from "./record-targets/book-file-writes.js";
import {
  BOOK_FILE_OPEN_TARGETS,
  DATA_FILE_WRITE_TARGETS,
  FORMAT_FILE,
  FORMAT_RANGE_TARGETS,
  MISSING_FILE,
  MISSING_FILE_TARGETS,
} from "./record-targets/book-files.js";
import { BOOK_RECORD_OPEN_TARGETS, TEMPLATE_SEARCH } from "./record-targets/book-records.js";
import { CATEGORY_OPEN_TARGETS } from "./record-targets/categories.js";
import { COMMENT_TARGETS } from "./record-targets/comments.js";
import { FULL_TEXT_OPEN_TARGETS } from "./record-targets/full-text.js";
import { LIBRARY_OPEN_TARGETS, WRITE_ACCESS_TARGETS } from "./record-targets/library.js";
import { LOOKUP_TARGETS } from "./record-targets/metadata-lookup.js";
import { NOTE_TARGETS } from "./record-targets/notes.js";
import { REFUSED_EXPRESSION_TARGETS } from "./record-targets/refused-expressions.js";
import { SAVED_SEARCH_OPEN_TARGETS, SAVED_SEARCH_TARGETS } from "./record-targets/saved-searches.js";
import type { WriteServer, WriteTarget } from "./record-targets/shared.js";
import {
  AUTHOR_SORT_TARGETS,
  AUTHOR_TARGETS,
  CUSTOM_DATE_TARGETS,
  EDIT_TARGETS,
  ITEM_TARGETS,
  STORAGE_RULE_TARGETS,
} from "./record-targets/writes.js";
import { VIRTUAL_LIBRARY_OPEN_TARGETS, VIRTUAL_LIBRARY_TARGETS } from "./record-targets/virtual-libraries.js";

export { BOOK_IDS, LIBRARY, type WriteServer, type WriteTarget } from "./record-targets/shared.js";
export { CATEGORY_KINDS, CATEGORY_SORTS, categoryTarget, exactQuery, QUOTED_TAG } from "./record-targets/categories.js";
export { WRITE_ACCESS_PROBE } from "./record-targets/library.js";
export {
  LOOKUP_ABORTED,
  LOOKUP_BY_ISBN,
  LOOKUP_BY_TITLE,
  LOOKUP_NOTHING,
  LOOKUP_REFUSED,
  LOOKUP_TOO_MANY,
} from "./record-targets/metadata-lookup.js";
export {
  CASE_ONLY_SERIES,
  CASE_ONLY_TAGS,
  LONG_AUTHOR_SORT,
  MIXED_LANGUAGES,
  PROBE_EPUB,
} from "./record-targets/writes.js";

// still exported from here, as before the split (#549); each is also used below, which knip counts as use
export { AUTHOR_TARGETS, CUSTOM_DATE_TARGETS, ITEM_TARGETS, LOOKUP_TARGETS, STORAGE_RULE_TARGETS };

/** Everything the Read slice will replay. One session on the Mac records all of it, group by group. */
export const OPEN_TARGETS: readonly string[] = [
  ...LIBRARY_OPEN_TARGETS,
  ...BOOK_RECORD_OPEN_TARGETS,
  ...BOOK_FILE_OPEN_TARGETS,
  ...FULL_TEXT_OPEN_TARGETS,
  ...CATEGORY_OPEN_TARGETS,
  ...SAVED_SEARCH_OPEN_TARGETS,
  ...VIRTUAL_LIBRARY_OPEN_TARGETS,
];

/** Unauthenticated probes of servers that require a login: the 401 challenge. */
export const CHALLENGE_TARGETS: readonly string[] = ["/ajax/library-info"];

/** Login schemes a challenge target is recorded under, each from its own Content Server. */
export const CHALLENGE_TAGS = ["digest", "basic"] as const;

/**
 * Targets added before anyone could record them. An adapter test of such a target runs on a
 * hand-made body (an ADR-0015 exception) until the recording lands; the list only shrinks.
 */
export const PENDING_RECORDINGS: readonly PendingRecording[] = [
  { target: TEMPLATE_SEARCH, issue: "#54" },
  { target: FORMAT_FILE, issue: "#20" },
];

/**
 * Flags of every Content Server this repo starts: a port that cannot be bound is an error, never a
 * move to the machine's LAN address (seen in #184), and Calibre does not announce itself on the network.
 */
export const NO_ADDRESS_FALLBACK: readonly string[] = [
  "--disable-fallback-to-detected-interface",
  "--disable-use-bonjour",
];

/**
 * The flags each write server starts with, before the Library. Local writes are off by default; the
 * read-only server still turns them off by name, so it refuses writes whatever the default becomes.
 */
export const WRITE_SERVER_FLAGS: Readonly<Record<WriteServer, readonly string[]>> = {
  "local-write": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "read-only": [...NO_ADDRESS_FALLBACK, "--disable-local-write"],
  // in MB: 0.001 is 1048 bytes, so a small body gets its 413 before the server drops the connection
  "small-body-limit": [...NO_ADDRESS_FALLBACK, "--enable-local-write", "--max-request-body-size", "0.001"],
  "metadata-download": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "book-edit": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "author-sort": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "calibre-9-22": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "missing-file": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
};

/** The files a write server's copy of the Test library lacks, by their paths inside it. */
export const WRITE_SERVER_MISSING_FILES: Readonly<Partial<Record<WriteServer, readonly string[]>>> = {
  "missing-file": [MISSING_FILE],
};

/**
 * The Annotations and Notes of the Test library and the Book details that need no write access
 * (#177). The `annotations` and `notes` modules are not `readonly`, so Calibre refuses them without
 * write access even to read; a Note of one item and a Book's data files are read where writes are
 * refused. They come first: they only read, and no write before them has changed the copy.
 */
export const ANNOTATION_NOTE_TARGETS: readonly WriteTarget[] = [
  ...ANNOTATION_TARGETS,
  ...NOTE_TARGETS,
  ...DATA_FILE_WRITE_TARGETS,
  ...DATA_FILE_READ_TARGETS,
];

/**
 * The writes the recorder records, in this order, each server on its own fresh copy (#31). The
 * local-write server sees one story: the Annotations and Notes read first (#177), the `saved_searches`
 * and `virtual_libraries` commands while the Books are untouched (#497), a tag set on Book 3, the probe
 * EPUB added as Book 22 and again as a duplicate, Book 22 deleted and then listed in Calibre's trash, a
 * delete of a Book that never existed, a change of case on Book 10 read back on Book 5 (#245), the
 * `items` changes (#240), then what Calibre stores of a respelled series and of a mixed languages value
 * (#290), the authors renamed with `items` (#360), a day written into a custom date column (#431), and
 * Comments written to one new Book per case and column (#514), then the steps of a Book merge: Formats,
 * Data files and a missing cover (#489). Calibre's metadata lookups (#457) run on their own server, and
 * so do the byte ranges of Book 10's PDF before and after a metadata edit (#712), the
 * `author_sort` writes of #634 and the expressions Calibre 9.22 refuses with a reason (#1020).
 */
export const WRITE_TARGETS: readonly WriteTarget[] = [
  ...ANNOTATION_NOTE_TARGETS,
  ...SAVED_SEARCH_TARGETS,
  ...VIRTUAL_LIBRARY_TARGETS,
  ...EDIT_TARGETS,
  ...WRITE_ACCESS_TARGETS,
  ...ITEM_TARGETS,
  ...STORAGE_RULE_TARGETS,
  ...AUTHOR_TARGETS,
  ...CUSTOM_DATE_TARGETS,
  ...COMMENT_TARGETS,
  ...BOOK_FILE_WRITE_TARGETS,
  ...LOOKUP_TARGETS,
  ...FORMAT_RANGE_TARGETS,
  ...AUTHOR_SORT_TARGETS,
  ...REFUSED_EXPRESSION_TARGETS,
  ...MISSING_FILE_TARGETS,
];

/** One server the recorder starts, with the write targets it sends there in order. */
export interface WriteSessionPlan {
  server: WriteServer;
  flags: readonly string[];
  /** Files deleted from this server's copy before it starts. */
  missing?: readonly string[];
  writes: WriteTarget[];
}

/** The write targets grouped by server, each server in the order it first appears. */
export function writeSessions(writes: readonly WriteTarget[]): WriteSessionPlan[] {
  const plans = new Map<WriteServer, WriteSessionPlan>();
  for (const write of writes) {
    const server = write.server ?? "local-write";
    const missing = WRITE_SERVER_MISSING_FILES[server];
    const plan = plans.get(server) ?? {
      server,
      flags: WRITE_SERVER_FLAGS[server],
      ...(missing && { missing }),
      writes: [],
    };
    plan.writes.push(write);
    plans.set(server, plan);
  }
  return [...plans.values()];
}

/** The targets to check and the tags each challenge target is recorded under. */
export interface RecordTargets {
  open: readonly string[];
  challenge: readonly string[];
  tags: readonly string[];
  write?: readonly WriteTarget[];
}

/** File name (without extension) the recorder writes for a write target; `<server>--` when tagged. */
export function writeRecordingName(write: WriteTarget): string {
  const name = recordingName(write.target, { method: write.method, bodyHash: hashOf(write), range: write.range });
  return write.taggedByServer ? `${write.server ?? "local-write"}--${name}` : name;
}

const hashOf = ({ body }: RecordTarget): string | undefined => body && bodyHash(body);

/**
 * One recording the recorder makes: a target, tagged with its login scheme for a challenge probe,
 * or a write with its method and body.
 */
interface RecordTarget {
  target: string;
  tag?: string | undefined;
  method?: string | undefined;
  body?: RequestBody | undefined;
  server?: WriteServer | undefined;
  range?: string | undefined;
}

/** A target whose recording is still to be made on the Mac, and the issue that needs it. */
export interface PendingRecording extends RecordTarget {
  issue: string;
}

/** One disagreement, with a message that names the target or file and the fix. */
export interface RecordingProblem {
  kind: "missing" | "no-longer-pending" | "unknown-pending" | "stale" | "duplicate";
  /** Fixture file name, with `.json`; absent for a pending entry that matches no target. */
  file?: string;
  message: string;
}

interface ExpectedRecording extends RecordTarget {
  file: string;
}

const sameTarget = (a: RecordTarget, b: RecordTarget): boolean =>
  a.target === b.target &&
  a.tag === b.tag &&
  (a.method ?? "GET") === (b.method ?? "GET") &&
  hashOf(a) === hashOf(b) &&
  a.range === b.range;

/** File name (without extension) the recorder writes for a target, tagged for a challenge probe. */
export function recordingFileName(target: string, tag?: string): string {
  return tag ? `${tag}--${recordingName(target)}` : recordingName(target);
}

function expectedRecordings(targets: RecordTargets): ExpectedRecording[] {
  const open = targets.open.map((target) => ({ target, tag: undefined }));
  const challenge = targets.tags.flatMap((tag) => targets.challenge.map((target) => ({ target, tag })));
  const reads = [...open, ...challenge].map(({ target, tag }) => ({
    target,
    tag,
    file: `${recordingFileName(target, tag)}.json`,
  }));
  const writes = (targets.write ?? []).map((write) => ({ ...write, file: `${writeRecordingName(write)}.json` }));
  return [...reads, ...writes];
}

function label(recording: RecordTarget): string {
  const { target, tag, method, server = "local-write", range } = recording;
  if (tag) return `${tag} challenge target ${target}`;
  if (isGet(method)) return range === undefined ? `target ${target}` : `target ${target} (Range ${range})`;
  const hash = hashOf(recording);
  const on = server === "local-write" ? "" : ` on the ${server} server`;
  return `write target ${method} ${target}${on}${hash ? ` (body sha-256 ${hash.slice(0, 12)})` : ""}`;
}

/** The problem with one expected recording, if any. */
function problemFor(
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

// A pending entry that matches nothing (a removed target, a wrong tag) would never leave the list.
const unknownPendingProblem = (entry: PendingRecording): RecordingProblem => ({
  kind: "unknown-pending",
  message: `${label(entry)} is on PENDING_RECORDINGS (${entry.issue}) but is no record target: remove it from PENDING_RECORDINGS.`,
});

// The recorder deletes every fixture before it records, so a stale file appears only between
// recordings, after a target is removed or changed.
const staleProblem = (file: string): RecordingProblem => ({
  kind: "stale",
  file,
  message:
    `${file} is produced by no record target: delete it, or restore its target in ` +
    "test/fakes/record-targets.ts and re-record with `pnpm record:fixtures`.",
});

// The file name leaves the server out unless a target is tagged by server (ADR-0025 keys a recording
// by its request alone), so two untagged targets with one request would record to one file, and the
// replay could answer only one of them.
function duplicateProblems(expected: readonly ExpectedRecording[]): RecordingProblem[] {
  const first = new Map<string, ExpectedRecording>();
  return expected.flatMap((recording) => {
    const earlier = first.get(recording.file);
    if (!earlier) {
      first.set(recording.file, recording);
      return [];
    }
    const message =
      `${label(recording)} records to ${recording.file}, as ${label(earlier)} does: give one of them ` +
      "another target in test/fakes/record-targets.ts (another job id or Book id), or tag both by server " +
      "(`taggedByServer`) when the same request must be recorded on two servers.";
    return [{ kind: "duplicate" as const, file: recording.file, message }];
  });
}

/** Every disagreement between the record targets, the pending list and the fixture files. */
export function recordingProblems(input: {
  targets: RecordTargets;
  pending: readonly PendingRecording[];
  files: readonly string[];
}): RecordingProblem[] {
  const files = new Set(input.files);
  const expected = expectedRecordings(input.targets);
  const produced = new Set(expected.map(({ file }) => file));
  const perRecording = expected.flatMap((recording) => {
    const problem = problemFor(
      recording,
      input.pending.find((entry) => sameTarget(entry, recording)),
      files,
    );
    return problem ? [problem] : [];
  });
  const unknownPending = input.pending
    .filter((entry) => !expected.some((recording) => sameTarget(entry, recording)))
    .map(unknownPendingProblem);
  const stale = input.files.filter((file) => !produced.has(file)).map(staleProblem);
  return [...duplicateProblems(expected), ...perRecording, ...unknownPending, ...stale];
}

/** One read the recorder makes: a target on the read server, or a login challenge under its tag. */
export interface ReadJob {
  target: string;
  tag?: string;
}

/** A write session to run whole, in order, saving the recordings of `save` only. */
export interface WriteSessionJob extends WriteSessionPlan {
  save: WriteTarget[];
}

/** What one `pnpm record:fixtures` run records, and each `--only` substring that matched nothing. */
export interface RecordPlan {
  reads: ReadJob[];
  sessions: WriteSessionJob[];
  unmatched: string[];
}

/** The targets whose recording name contains one of `only`, or every target when it is empty (#435). */
export function recordPlan(targets: RecordTargets, only: readonly string[]): RecordPlan {
  // a plain, case-sensitive substring test on the file name without `.json`
  const selects = (name: string): boolean => only.length === 0 || only.some((substring) => name.includes(substring));
  const open: ReadJob[] = targets.open.map((target) => ({ target }));
  const challenge = targets.tags.flatMap((tag) => targets.challenge.map((target) => ({ target, tag })));
  const allReads = [...open, ...challenge];
  const reads = allReads.filter(({ target, tag }) => selects(recordingFileName(target, tag)));
  // #435: a session is one story, so it replays whole on its fresh copy and saves the selected writes
  const sessions = writeSessions(targets.write ?? [])
    .map((session) => ({ ...session, save: session.writes.filter((write) => selects(writeRecordingName(write))) }))
    .filter(({ save }) => save.length > 0);
  const names = [
    ...allReads.map(({ target, tag }) => recordingFileName(target, tag)),
    ...(targets.write ?? []).map(writeRecordingName),
  ];
  const unmatched = only.filter((substring) => !names.some((name) => name.includes(substring)));
  return { reads, sessions, unmatched };
}

const USAGE = "usage: pnpm record:fixtures [--only <substring>]...";

/** The `--only` substrings of the recorder's arguments, or the usage line for anything else. */
export function parseRecordArgs(argv: readonly string[]): { only: string[] } | { error: string } {
  try {
    const { values } = parseArgs({ args: [...argv], options: { only: { type: "string", multiple: true } } });
    return { only: values.only ?? [] };
  } catch (error) {
    // a typo such as --onyl must not fall back to a full run that rewrites every fixture
    return { error: `${error instanceof Error ? error.message : String(error)}\n${USAGE}` };
  }
}

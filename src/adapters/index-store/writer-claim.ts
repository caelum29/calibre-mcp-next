// The Writer's claim of this process on one Index (ADR-0060): its heartbeat, and each write as the claim's holder.
import type { ClaimRequest, WriterClaim } from "../../app/ports/index-store.js";
import type { Clock } from "../../app/ports/runtime.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import { HEARTBEAT_MS, type WriterClaimState } from "../../domain/index-file/writer-claim.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { BookRows, LibraryIndex } from "./sqlite/library-index.js";

/** The Index of one Library, as the store opens it for each call. */
export interface ClaimedIndex {
  file: string;
  clock: Clock;
  /** Opens the Index unless it is open, and answers the state of its file when SQLite throws one. */
  run: <T>(fn: (index: LibraryIndex) => T) => Result<T, IndexError>;
}

const busy = (file: string, writer: WriterClaimState | undefined) =>
  err({ code: "index_busy", file, ...(writer && { writer }) } satisfies IndexError);

/** Runs what nobody waits for an answer of. */
function withoutThrow(fn: () => void): void {
  try {
    fn();
  } catch {
    // each caller says why it may fail
  }
}

/** Takes the claim on `target`. `ended` is called once, when it is released. */
export function claimIndex(
  target: ClaimedIndex,
  { writer, booksTotal }: ClaimRequest,
  ended: () => void,
): Result<WriterClaim, IndexError> {
  const { file, clock, run } = target;
  const own = { holder: `${writer} (process ${process.pid})`, since: clock.now(), booksTotal };
  const taken = run((index) => index.takeClaim(own));
  if (!taken.ok) return taken;
  if (taken.value) return busy(file, taken.value);

  let booksDone = 0;
  /** Released, taken over or met damage. */
  let isOver = false;
  /** Answered to every later write, without another look at the file. */
  let damage: IndexError | undefined;

  function end(): void {
    isOver = true;
    clearInterval(heartbeat);
  }

  function writeRows(change?: (rows: BookRows) => void): Result<void, IndexError> {
    if (damage) return err(damage);
    const now = clock.now();
    if (!isOver) {
      const written = run((index) => index.writeAs(own, { now, booksDone, ...(change && { change }) }));
      if (!written.ok) {
        if (written.error.code === "index_damaged") {
          damage = written.error;
          end();
        }
        return written;
      }
      if (written.value) return ok(undefined);
      end();
    }
    const current = run((index) => index.claimAt(now));
    return current.ok ? busy(file, current.value) : current;
  }

  // The next commit meets the same fault and answers it to its caller; thrown from a timer it would end the server.
  const heartbeat = setInterval(() => withoutThrow(() => writeRows()), HEARTBEAT_MS);
  // a run that forgot its claim must not keep the process alive
  heartbeat.unref();

  return ok({
    replaceBook: (book) => writeRows((rows) => rows.replaceBook(book)),
    removeBooks: (bookIds) => writeRows((rows) => rows.removeBooks(bookIds)),
    report: (done) => {
      booksDone = done;
    },
    release: () => {
      // A row that cannot be dropped now counts as abandoned soon.
      if (!isOver) withoutThrow(() => run((index) => index.dropClaim(own)));
      end();
      ended();
    },
  });
}

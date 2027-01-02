// What the adapters that hand a local program a file share: a temporary copy of the bytes, and what a run that was
// stopped before it ended means.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversionAborted, type ExtractionError } from "../../domain/book-text/extraction-error.js";

/** A copy of the bytes, in a folder of its own for what a program writes. */
export interface TempCopy {
  dir: string;
  input: string;
}

/** What is copied, and the names of the folder and the file. */
export interface Copied {
  bytes: Uint8Array;
  prefix: string;
  name: string;
}

/**
 * Hands `read` a temporary copy of the bytes and removes its folder after; `noCopy` when none could be written, since
 * a full disk or an unwritable temporary folder must not end as a bug of this server.
 */
export async function withTempCopy<T>(
  { bytes, prefix, name }: Copied,
  noCopy: T,
  read: (copy: TempCopy) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix)).catch(() => undefined);
  if (dir === undefined) return noCopy;
  try {
    const input = join(dir, name);
    const written = await writeFile(input, bytes, { mode: 0o600 }).then(
      () => true,
      () => false,
    );
    return written ? await read({ dir, input }) : noCopy;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Why a run on a file of `format` was stopped: by its signal, or at its limit, which the error names. */
export const stoppedRun = (kind: "aborted" | "timeout", format: string, limitMs: number): ExtractionError =>
  kind === "aborted"
    ? conversionAborted(format)
    : { code: "conversion_timeout", retryable: true, format, seconds: limitMs / 1000 };

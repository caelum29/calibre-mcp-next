// Which version of a converter binary is installed (ADR-0070): a record a Book text keeps, never a
// condition. Each binary is asked once per process, only after it converted a file.
import type { Converter } from "../../domain/book-text/extraction-error.js";
import { runConverter } from "./run-converter.js";

/** The flag each converter prints its version for, and the line that holds the number. */
const REPORTS: Record<Converter, { flag: string; version: RegExp }> = {
  // poppler prints it on stderr, Calibre on stdout
  pdftotext: { flag: "-v", version: /pdftotext version (\d+(?:\.\d+)*)/ },
  "ebook-convert": { flag: "--version", version: /\(calibre (\d+(?:\.\d+)*)\)/ },
};

/** The version of the binary at `bin`, asked within `timeoutMs`; undefined when it gave none. */
export type ConverterVersions = (converter: Converter, bin: string, timeoutMs: number) => Promise<string | undefined>;

/**
 * The versions of the converters, each asked once and remembered. Only the shutdown signal stops the
 * question: a cancelled call must not leave its binary without a version for the rest of the process.
 */
export function createConverterVersions({ signal }: { signal?: AbortSignal | undefined }): ConverterVersions {
  const asked = new Map<string, Promise<string | undefined>>();

  async function read(converter: Converter, bin: string, timeoutMs: number): Promise<string | undefined> {
    const { flag, version } = REPORTS[converter];
    const outcome = await runConverter(bin, [flag], { timeoutMs, signal, captureStdout: true });
    return outcome.kind === "exited" ? version.exec(`${outcome.stderr}\n${outcome.stdout ?? ""}`)?.[1] : undefined;
  }

  return (converter, bin, timeoutMs) => {
    const known = asked.get(bin);
    if (known !== undefined) return known;
    // no time left: ask after a later conversion instead of remembering "no version"
    if (timeoutMs <= 0) return Promise.resolve(undefined);
    const answer = read(converter, bin, timeoutMs);
    asked.set(bin, answer);
    return answer;
  };
}

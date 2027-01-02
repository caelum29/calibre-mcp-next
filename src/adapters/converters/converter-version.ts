// Which version of a converter binary is installed (ADR-0070): a record a Book text keeps, never a
// condition. Each binary is asked once per process, only after it converted a file.
import type { Converter } from "../../domain/book-text/extraction-error.js";
import { runConverter, type RunLimits } from "./run-converter.js";

/** The flag each converter prints its version for, and the line that holds the number. */
const VERSION_PROBES: Record<Converter, { flag: string; version: RegExp }> = {
  // poppler prints it on stderr, Calibre on stdout
  pdftotext: { flag: "-v", version: /pdftotext version (\d+(?:\.\d+)*)/ },
  "ebook-convert": { flag: "--version", version: /\(calibre (\d+(?:\.\d+)*)\)/ },
};

/** How long one caller waits for the answer, and the signal that ends its wait early. */
export interface Wait {
  ms: number;
  signal: AbortSignal | undefined;
}

/** The version of the binary at `bin`; undefined when it gave none, or not while the caller waited. */
export type ConverterVersions = (converter: Converter, bin: string, wait: Wait) => Promise<string | undefined>;

/** `answer`, which never rejects, or undefined when the caller cannot wait for it. */
function within(answer: Promise<string | undefined>, { ms, signal }: Wait): Promise<string | undefined> {
  return new Promise((resolve) => {
    const done = (version?: string): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", giveUp);
      resolve(version);
    };
    const giveUp = (): void => done();
    // a timer even for no time at all: an answer already there still wins over it
    const timer = setTimeout(giveUp, signal?.aborted ? 0 : Math.max(0, ms));
    signal?.addEventListener("abort", giveUp);
    void answer.then(done);
  });
}

/**
 * The versions of the converters, each asked once and remembered. The question has the limits of the
 * process, not of the call that asked first: a caller with little time left or a cancelled call
 * stops waiting, and a later one still gets the answer.
 */
export function createConverterVersions(limits: Pick<RunLimits, "timeoutMs" | "signal">): ConverterVersions {
  const asked = new Map<string, Promise<string | undefined>>();

  async function read(converter: Converter, bin: string): Promise<string | undefined> {
    const { flag, version } = VERSION_PROBES[converter];
    const outcome = await runConverter(bin, [flag], { ...limits, captureStdout: true });
    return outcome.kind === "exited" ? version.exec(`${outcome.stderr}\n${outcome.stdout ?? ""}`)?.[1] : undefined;
  }

  return (converter, bin, wait) => {
    const answer = asked.get(bin) ?? read(converter, bin);
    asked.set(bin, answer);
    return within(answer, wait);
  };
}

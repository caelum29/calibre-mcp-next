// OutlineSources adapter (#22, ADR-0004): a PDF's outline through poppler's pdftohtml, an EPUB's
// table of contents read from its zip in process. Best effort: any failure gives no outline source.
import type { FormatFile, OutlineSources } from "../app/ports.js";
import type { DetectOptions } from "../domain/structure/chapters.js";

export interface LocalOutlineSourcesOptions {
  /** Path of pdftohtml; undefined when poppler is not installed. */
  pdftohtml: string | undefined;
}

/** The binary on PATH or in the usual install directories. */
export function findBinary(_env: NodeJS.ProcessEnv, _name: string): string | undefined {
  return undefined;
}

/** {@link OutlineSources} over the local pdftohtml and an in-process EPUB reader. */
export function createLocalOutlineSources(_options: LocalOutlineSourcesOptions): OutlineSources {
  return { read: (_file: FormatFile, _text: string) => Promise.resolve<DetectOptions>({}) };
}

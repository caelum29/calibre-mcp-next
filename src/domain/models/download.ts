// What a download of the models reports while it runs, and how it can fail (ADR-0016).
import type { ModelFile } from "./model-file.js";

export type DownloadStep =
  /** A file under its final name failed its check and is downloaded again. */
  | { kind: "replacing"; path: string }
  | { kind: "fetching"; file: ModelFile; number: number; of: number }
  /** Sent each time another tenth of the missing bytes has arrived. */
  | { kind: "received"; done: number; total: number };

export type ModelDownloadError =
  | { code: "disk_full"; folder: string; needed: number; free?: number }
  | { code: "download_failed"; path: string; reason: string; received: number; expected: number }
  | { code: "models_unusable"; path: string; received: number; expected: number };

export interface Downloaded {
  /** How many files this run fetched; 0 when all were there and right. */
  downloaded: number;
}

// Use-case of `models download` (#991): fetch the pinned files that are missing or wrong.
import type { Downloaded, DownloadStep, ModelDownloadError } from "../domain/models/download.js";
import type { Result } from "../domain/kernel/result.js";
import type { ModelFiles } from "./ports/models.js";

export interface DownloadModelsPorts {
  files: ModelFiles;
}

export type DownloadModels = (report: (step: DownloadStep) => void) => Promise<Result<Downloaded, ModelDownloadError>>;

/** DI token for {@link DownloadModels}. */
export const DOWNLOAD_MODELS = Symbol("DownloadModels");

export function createDownloadModels(ports: DownloadModelsPorts): DownloadModels {
  return () => {
    throw new Error(`not implemented: download into ${ports.files.folder()}`);
  };
}

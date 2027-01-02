// Port of the model files on disk and their download (src/adapters/storage/model-files.ts).
import type { ModelDownloadError } from "../../domain/models/download.js";
import type { ModelFile } from "../../domain/models/model-file.js";
import type { Result } from "../../domain/kernel/result.js";

/** What stands under a file's final name. */
export type HeldFile = "missing" | "right" | "wrong";

/** The models folder (CALIBRE_MCP_MODELS_DIR, ADR-0067). */
export interface ModelFiles {
  /** Absolute path; it may not exist yet. */
  folder(): string;
  /** The absolute final name of `file`. */
  pathOf(file: ModelFile): string;
  /** Removes the half-downloaded files that ended runs left. */
  clearPartials(files: readonly ModelFile[]): Promise<void>;
  held(file: ModelFile): Promise<HeldFile>;
  /** Bytes free where the folder is. */
  freeBytes(): Promise<number>;
  /**
   * Fetches `file`; it stands under its final name only once its checksum is right. A wrong file
   * there is removed first. `received` gets the size of each part as it arrives.
   */
  download(file: ModelFile, received: (bytes: number) => void): Promise<Result<void, ModelDownloadError>>;
}

/** DI token for {@link ModelFiles}. */
export const MODEL_FILES = Symbol("ModelFiles");

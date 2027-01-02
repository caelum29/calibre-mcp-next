// In-memory ModelFiles for the use-case test: what is held, how much room there is, and one file
// whose download fails.
import type { HeldFile, ModelFiles } from "../../src/app/ports/models.js";
import type { ModelDownloadError } from "../../src/domain/models/download.js";
import type { ModelFile } from "../../src/domain/models/model-file.js";
import { err, ok } from "../../src/domain/kernel/result.js";

export interface FakeModelFilesSetup {
  held?: (file: ModelFile) => HeldFile;
  free?: number;
  fails?: { path: string; error: ModelDownloadError };
}

export type FakeModelFiles = ModelFiles & { calls: string[] };

const nameOf = (file: ModelFile): string => `${file.repository}/${file.path}`;

export function fakeModelFiles({
  held,
  free = Number.MAX_SAFE_INTEGER,
  fails,
}: FakeModelFilesSetup = {}): FakeModelFiles {
  const calls: string[] = [];
  return {
    calls,
    folder: () => "/models",
    pathOf: (file) => `/models/${nameOf(file)}`,
    clearPartials: async () => {
      calls.push("clearPartials");
    },
    held: async (file) => held?.(file) ?? "missing",
    freeBytes: async () => free,
    download: async (file, received) => {
      calls.push(nameOf(file));
      if (fails?.path === nameOf(file)) return err(fails.error);
      received(file.bytes);
      return ok(undefined);
    },
  };
}

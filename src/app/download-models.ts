// Use-case of `models download` (#991): fetch the pinned files that are missing or wrong.
import type { Downloaded, DownloadStep, ModelDownloadError } from "../domain/models/download.js";
import { totalBytes, type ModelFile } from "../domain/models/model-file.js";
import { PINNED_FILES } from "../domain/models/model-pins.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { HeldFile, ModelFiles } from "./ports/models.js";

export interface DownloadModelsPorts {
  files: ModelFiles;
}

export type DownloadModels = (report: (step: DownloadStep) => void) => Promise<Result<Downloaded, ModelDownloadError>>;

/** DI token for {@link DownloadModels}. */
export const DOWNLOAD_MODELS = Symbol("DownloadModels");

interface Wanted {
  file: ModelFile;
  held: HeldFile;
}

/** The pinned files that do not stand right under their final names. */
async function wantedFiles(files: ModelFiles): Promise<Wanted[]> {
  const wanted: Wanted[] = [];
  for (const file of PINNED_FILES) {
    const held = await files.held(file);
    if (held !== "right") wanted.push({ file, held });
  }
  return wanted;
}

/** One `received` step for each tenth of `total` that the bytes so far have reached. */
function tenthsOf(total: number, report: (step: DownloadStep) => void): (bytes: number) => void {
  let done = 0;
  let reported = 0;
  return (bytes) => {
    done += bytes;
    const tenth = Math.floor((done * 10) / total);
    if (tenth <= reported) return;
    reported = tenth;
    report({ kind: "received", done, total });
  };
}

export function createDownloadModels({ files }: DownloadModelsPorts): DownloadModels {
  return async (report) => {
    await files.clearPartials(PINNED_FILES);
    const wanted = await wantedFiles(files);
    if (wanted.length === 0) return ok({ downloaded: 0 });
    const needed = totalBytes(wanted.map(({ file }) => file));
    const free = await files.freeBytes();
    // before the first request, so a full disk does not cost hundreds of megabytes first
    if (free < needed) return err({ code: "disk_full", folder: files.folder(), needed, free });
    const received = tenthsOf(needed, report);
    for (const [index, { file, held }] of wanted.entries()) {
      if (held === "wrong") report({ kind: "replacing", path: files.pathOf(file) });
      report({ kind: "fetching", file, number: index + 1, of: wanted.length });
      const fetched = await files.download(file, received);
      if (!fetched.ok) return fetched;
    }
    return ok({ downloaded: wanted.length });
  };
}

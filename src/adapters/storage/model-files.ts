// ModelFiles adapter: the models folder, laid out `<repository>/<path>` as the model library reads it
// offline, and the download of the pinned files into it (#849, #991). The only code that talks to
// huggingface.co, and only the command line binds it.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import type { HeldFile, ModelFiles } from "../../app/ports/models.js";
import type { DataDir } from "../../app/ports/storage.js";
import type { ModelDownloadError } from "../../domain/models/download.js";
import { modelFileUrl, type ModelFile } from "../../domain/models/model-file.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";

/** CALIBRE_MCP_MODELS_DIR made absolute, or `models` in the Data directory (ADR-0067). */
export function modelsDirPath(env: NodeJS.ProcessEnv, dataDir: DataDir): string {
  const explicit = env["CALIBRE_MCP_MODELS_DIR"]?.trim();
  return explicit ? resolve(explicit) : join(dataDir.root(), "models");
}

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined;

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function heldAt(path: string, file: ModelFile): Promise<HeldFile> {
  try {
    const found = await stat(path);
    if (!found.isFile() || found.size !== file.bytes) return "wrong";
    return (await sha256Of(path)) === file.sha256 ? "right" : "wrong";
  } catch (error) {
    const code = errorCode(error);
    return code === "ENOENT" || code === "ENOTDIR" ? "missing" : "wrong";
  }
}

// `<name>.<pid>.part`: one per process, so two runs at once never write into one file
const partOf = (path: string): string => `${path}.${process.pid}.part`;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, as another user
    return errorCode(error) === "EPERM";
  }
}

/** Removes the part files of `path` whose process ended: a run that was stopped left them. */
async function clearPartsOf(path: string): Promise<void> {
  const folder = dirname(path);
  const prefix = `${basename(path)}.`;
  const names = await readdir(folder).catch((): string[] => []);
  const left = names.filter(
    (name) => name.startsWith(prefix) && name.endsWith(".part") && !isRunning(Number(name.slice(prefix.length, -5))),
  );
  await Promise.all(left.map((name) => rm(join(folder, name), { force: true })));
}

/** Bytes free on the disk of `folder`, asked of its nearest ancestor that exists. */
async function freeBytesAt(folder: string): Promise<number> {
  try {
    const disk = await statfs(folder);
    return disk.bavail * disk.bsize;
  } catch (error) {
    if (dirname(folder) === folder) throw error;
    return freeBytesAt(dirname(folder));
  }
}

/** What one fetch has got so far. */
interface Arrival {
  bytes: number;
  sha256: string;
}

async function fetchInto(
  part: string,
  url: string,
  arrived: (chunk: Uint8Array) => void,
): Promise<{ status: number } | undefined> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) {
    await response.body?.cancel();
    return { status: response.status };
  }
  await pipeline(
    response.body,
    async function* counted(chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        arrived(chunk);
        yield chunk;
      }
    },
    createWriteStream(part),
  );
  return undefined;
}

const reasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  // fetch says only "fetch failed" or "terminated": its cause names what happened
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
};

async function download(
  path: string,
  file: ModelFile,
  received: (bytes: number) => void,
): Promise<Result<void, ModelDownloadError>> {
  const part = partOf(path);
  const hash = createHash("sha256");
  let bytes = 0;
  const arrived = (chunk: Uint8Array): void => {
    hash.update(chunk);
    bytes += chunk.length;
    received(chunk.length);
  };
  const failed = (reason: string) =>
    err({ code: "download_failed" as const, path, reason, received: bytes, expected: file.bytes });
  try {
    await rm(path, { force: true });
    await mkdir(dirname(path), { recursive: true });
    const refused = await fetchInto(part, modelFileUrl(file), arrived);
    if (refused) return failed(`the server answered HTTP ${refused.status}`);
    const got: Arrival = { bytes, sha256: hash.digest("hex") };
    if (got.bytes !== file.bytes || got.sha256 !== file.sha256) {
      return err({ code: "models_unusable", path, received: got.bytes, expected: file.bytes });
    }
    // the final name appears only now, and in one step
    await rename(part, path);
    return ok(undefined);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOSPC" || code === "EDQUOT") {
      return err({ code: "disk_full", folder: dirname(path), needed: file.bytes });
    }
    return failed(reasonOf(error));
  } finally {
    // gone after the rename; a folder that takes no file has none to remove
    await rm(part, { force: true }).catch(() => undefined);
  }
}

/** The models folder at `folder`. Nothing is created until the first download. */
export function createModelFiles(folder: string): ModelFiles {
  const pathOf = (file: ModelFile): string => join(folder, file.repository, file.path);
  return {
    folder: () => folder,
    pathOf,
    clearPartials: async (files) => {
      await Promise.all(files.map((file) => clearPartsOf(pathOf(file))));
    },
    held: (file) => heldAt(pathOf(file), file),
    freeBytes: () => freeBytesAt(folder),
    download: (file, received) => download(pathOf(file), file, received),
  };
}

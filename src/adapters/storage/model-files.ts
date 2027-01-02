// ModelFiles adapter: the models folder, laid out `<repository>/<path>` as the model library reads it
// offline, and the download of the pinned files into it (#849, #991). The only code that talks to
// huggingface.co, and only the command line binds it.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, statfs, type FileHandle } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import type { HeldFile, ModelFiles } from "../../app/ports/models.js";
import type { DataDir } from "../../app/ports/storage.js";
import type { ModelDownloadError } from "../../domain/models/download.js";
import { modelFileUrl, type ModelFile } from "../../domain/models/model-file.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";

/** The models folder CALIBRE_MCP_MODELS_DIR names, made absolute; undefined when it names none. */
export function namedModelsDir(env: NodeJS.ProcessEnv): string | undefined {
  const named = env["CALIBRE_MCP_MODELS_DIR"]?.trim();
  return named ? resolve(named) : undefined;
}

/** The named models folder, or `models` in the Data directory (ADR-0067). */
export function modelsDirPath(env: NodeJS.ProcessEnv, dataDir: DataDir): string {
  return namedModelsDir(env) ?? join(dataDir.root(), "models");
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
  // one that cannot be removed stays; the download into this folder then says why it cannot write
  await Promise.all(left.map((name) => rm(join(folder, name), { force: true }).catch(() => undefined)));
}

/** Bytes free on the disk of `folder`, asked of its nearest ancestor that exists. */
export async function freeBytesAt(folder: string): Promise<number> {
  try {
    const disk = await statfs(folder);
    return disk.bavail * disk.bsize;
  } catch (error) {
    if (dirname(folder) === folder) throw error;
    return freeBytesAt(dirname(folder));
  }
}

// the host of the pins, and the CDN hosts under hf.co its redirects send a file to
const HOSTS = /^(?:huggingface\.co|.+\.hf\.co)$/;
// as many redirects as fetch itself follows
const MAX_REDIRECTS = 20;

/** The response at `url`, its redirects followed by hand so that no request leaves {@link HOSTS}. */
async function fetchPinned(url: string, redirects = 0): Promise<Response> {
  const response = await fetch(url, { redirect: "manual" });
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || location === null) return response;
  await response.body?.cancel();
  const next = new URL(location, url);
  if (next.protocol !== "https:" || !HOSTS.test(next.hostname)) {
    throw new Error(`redirected to ${next.origin}, which is not Hugging Face`);
  }
  if (redirects === MAX_REDIRECTS) throw new Error("redirected too many times");
  return fetchPinned(next.href, redirects + 1);
}

/** Writes the body into `part`; the file is closed again when this returns or throws. */
async function writeBody(
  part: string,
  body: ReadableStream<Uint8Array>,
  arrived: (chunk: Uint8Array) => void,
): Promise<void> {
  const handle: FileHandle = await open(part, "w");
  try {
    for await (const chunk of body) {
      arrived(chunk);
      await handle.writeFile(chunk);
    }
  } finally {
    await handle.close();
  }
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
    // asked again here: a second run may have put the right file there since, and it stays
    if ((await heldAt(path, file)) === "wrong") await rm(path, { force: true });
    await mkdir(dirname(path), { recursive: true });
    const response = await fetchPinned(modelFileUrl(file));
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      return failed(`the server answered HTTP ${response.status}`);
    }
    await writeBody(part, response.body, arrived);
    if (bytes < file.bytes) return failed("the response ended early");
    if (bytes > file.bytes || hash.digest("hex") !== file.sha256) {
      return err({ code: "models_unusable", path, received: bytes, expected: file.bytes });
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

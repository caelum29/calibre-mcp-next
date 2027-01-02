// The models folder and the download into it, on real files; `fetch` is the one thing stubbed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelFiles, modelsDirPath } from "../../../src/adapters/storage/model-files.js";
import type { ModelFile } from "../../../src/domain/models/model-file.js";

const CONTENT = "weights";
const FILE: ModelFile = {
  repository: "acme/model",
  commit: "abc123",
  path: "onnx/model.onnx",
  bytes: 7,
  sha256: createHash("sha256").update(CONTENT).digest("hex"),
};
// above any process id a system gives out
const DEAD_PID = 999_999_999;

let temp: string;
let folder: string;
let final: string;

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "cmcp-model-files-"));
  folder = join(temp, "models");
  final = join(folder, "acme/model/onnx/model.onnx");
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(temp, { recursive: true, force: true });
});

const put = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

const answers = (response: () => Response) => {
  const fetched = vi.fn<typeof fetch>(async () => response());
  vi.stubGlobal("fetch", fetched);
  return fetched;
};

/** A body that gives `sent` and then fails with `error`. */
const breaksAfter = (sent: string, error: Error): Response => {
  let pulled = false;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled) controller.error(error);
        else controller.enqueue(new TextEncoder().encode(sent));
        pulled = true;
      },
    }),
  );
};

const download = async () => {
  let received = 0;
  const result = await createModelFiles(folder).download(FILE, (bytes) => (received += bytes));
  return { result, received, files: existsSync(dirname(final)) ? readdirSync(dirname(final)) : [] };
};

describe("modelsDirPath", () => {
  const dataDir = { root: () => "/srv/data" };

  it("is `models` in the Data directory when the variable is unset or blank", () => {
    expect(modelsDirPath({}, dataDir)).toBe(join("/srv/data", "models"));
    expect(modelsDirPath({ CALIBRE_MCP_MODELS_DIR: "  " }, dataDir)).toBe(join("/srv/data", "models"));
  });

  it("is CALIBRE_MCP_MODELS_DIR made absolute, so a message names a full path", () => {
    expect(modelsDirPath({ CALIBRE_MCP_MODELS_DIR: " shared/models " }, dataDir)).toBe(resolve("shared/models"));
  });
});

describe("model files", () => {
  it("names the folder and a file's place in it, creating nothing", () => {
    const files = createModelFiles(folder);

    expect([files.folder(), files.pathOf(FILE)]).toEqual([folder, final]);
    expect(existsSync(folder)).toBe(false);
  });

  it.each([
    ["nothing is there", undefined, "missing"],
    ["the pinned bytes are there", CONTENT, "right"],
    ["other bytes of the same length are there", "weighTS", "wrong"],
    ["a cut file is there", "weig", "wrong"],
  ] as const)("holds a file as %s: %#", async (_case, content, held) => {
    if (content !== undefined) put(final, content);

    await expect(createModelFiles(folder).held(FILE)).resolves.toBe(held);
  });

  it("holds a directory under the final name as wrong", async () => {
    mkdirSync(final, { recursive: true });

    await expect(createModelFiles(folder).held(FILE)).resolves.toBe("wrong");
  });

  it("fetches the file by its commit and leaves only the final name", async () => {
    const fetched = answers(() => new Response(CONTENT));

    const { result, received, files } = await download();

    expect(result).toEqual({ ok: true, value: undefined });
    expect([received, files, readFileSync(final, "utf8")]).toEqual([7, ["model.onnx"], CONTENT]);
    expect(fetched.mock.calls).toEqual([["https://huggingface.co/acme/model/resolve/abc123/onnx/model.onnx"]]);
  });

  it("keeps nothing when the checksum is wrong, and removes a wrong file that was there", async () => {
    put(final, "old");
    answers(() => new Response("weighTS"));

    const { result, files } = await download();

    expect(result).toEqual({ ok: false, error: { code: "models_unusable", path: final, received: 7, expected: 7 } });
    expect(files).toEqual([]);
  });

  it("answers an HTTP refusal with its status", async () => {
    answers(() => new Response("gone", { status: 404 }));

    const { result, files } = await download();

    expect(result).toEqual({
      ok: false,
      error: { code: "download_failed", path: final, reason: "the server answered HTTP 404", received: 0, expected: 7 },
    });
    expect(files).toEqual([]);
  });

  it("names what cut the connection and how far it got", async () => {
    answers(() => breaksAfter("wei", new TypeError("terminated", { cause: new Error("other side closed") })));

    const { result, files } = await download();

    expect(result).toEqual({
      ok: false,
      error: {
        code: "download_failed",
        path: final,
        reason: "terminated (other side closed)",
        received: 3,
        expected: 7,
      },
    });
    expect(files).toEqual([]);
  });

  it.each(["ENOSPC", "EDQUOT"])("answers a full disk (%s) as disk_full", async (code) => {
    answers(() => breaksAfter("wei", Object.assign(new Error("no space"), { code })));

    const { result, files } = await download();

    expect(result).toEqual({ ok: false, error: { code: "disk_full", folder: dirname(final), needed: 7 } });
    expect(files).toEqual([]);
  });

  it("answers a folder that takes no file with the reason", async () => {
    writeFileSync(folder, "a file where the folder should be");
    answers(() => new Response(CONTENT));

    const { result } = await download();

    expect(result).toMatchObject({ ok: false, error: { code: "download_failed", path: final, received: 0 } });
  });

  it("clears the part files of ended runs and keeps those of running ones", async () => {
    const left = `${final}.${DEAD_PID}.part`;
    const running = `${final}.${process.pid}.part`;
    const other = join(dirname(final), "notes.part");
    for (const path of [left, running, other]) put(path, "x");

    await createModelFiles(folder).clearPartials([FILE]);

    expect([existsSync(left), existsSync(running), existsSync(other)]).toEqual([false, true, true]);
  });

  it("clears nothing, and fails nothing, when the folder is not there", async () => {
    await expect(createModelFiles(folder).clearPartials([FILE])).resolves.toBeUndefined();
  });

  it("gives the free bytes of the disk before the folder exists", async () => {
    const free = await createModelFiles(join(folder, "deep", "er")).freeBytes();

    expect(free).toBeGreaterThan(0);
  });
});

// The models folder and the download into it, on real files; `fetch` is the one thing stubbed.
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

  it("holds a file as missing when a folder on its way is a file", async () => {
    writeFileSync(folder, "x");

    await expect(createModelFiles(folder).held(FILE)).resolves.toBe("missing");
  });

  it("holds a file that cannot be read as wrong", async () => {
    put(final, CONTENT);
    chmodSync(final, 0o000);

    await expect(createModelFiles(folder).held(FILE)).resolves.toBe("wrong");
  });

  it("fetches the file by its commit and leaves only the final name", async () => {
    const fetched = answers(() => new Response(CONTENT));

    const { result, received, files } = await download();

    expect(result).toEqual({ ok: true, value: undefined });
    expect([received, files, readFileSync(final, "utf8")]).toEqual([7, ["model.onnx"], CONTENT]);
    expect(fetched.mock.calls).toEqual([
      ["https://huggingface.co/acme/model/resolve/abc123/onnx/model.onnx", { redirect: "manual" }],
    ]);
  });

  it.each([
    ["a path of the same host", "/api/resolve-cache/m", "https://huggingface.co/api/resolve-cache/m"],
    ["a CDN of Hugging Face", "https://us.aws.cdn.hf.co/m?x=1", "https://us.aws.cdn.hf.co/m?x=1"],
  ])("follows a redirect to %s", async (_case, location, next) => {
    const fetched = vi.fn<typeof fetch>(async (url) =>
      String(url) === next ? new Response(CONTENT) : new Response(null, { status: 302, headers: { location } }),
    );
    vi.stubGlobal("fetch", fetched);

    const { result } = await download();

    expect(result).toEqual({ ok: true, value: undefined });
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([
      "https://huggingface.co/acme/model/resolve/abc123/onnx/model.onnx",
      next,
    ]);
  });

  it.each([
    ["https://example.com/m", "https://example.com"],
    ["https://cdn-lfs.huggingface.co/m", "https://cdn-lfs.huggingface.co"],
    ["https://hf.co/m", "https://hf.co"],
    ["https://evilhf.co/m", "https://evilhf.co"],
    ["https://hf.co.example.com/m", "https://hf.co.example.com"],
    ["http://us.aws.cdn.hf.co/m", "http://us.aws.cdn.hf.co"],
  ])("asks nothing of a redirect to %s", async (location, origin) => {
    const fetched = answers(() => new Response(null, { status: 302, headers: { location } }));

    const { result } = await download();

    expect(result).toMatchObject({
      ok: false,
      error: { code: "download_failed", reason: `redirected to ${origin}, which is not Hugging Face` },
    });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("follows any 3xx that names a location", async () => {
    const fetched = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith("/m")
        ? new Response(CONTENT)
        : new Response(null, { status: 300, headers: { location: "/m" } }),
    );
    vi.stubGlobal("fetch", fetched);

    await expect(download()).resolves.toMatchObject({ result: { ok: true } });
  });

  it("takes a 200 that also names a location as the file", async () => {
    const fetched = answers(() => new Response(CONTENT, { headers: { location: "https://example.com/m" } }));

    await expect(download()).resolves.toMatchObject({ result: { ok: true } });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it.each([
    [204, undefined],
    [302, undefined],
    [400, "/elsewhere"],
  ])("answers HTTP %i with the location %j as a refusal, asking nothing more", async (status, location) => {
    const headers: Record<string, string> = location === undefined ? {} : { location };
    const fetched = answers(() => new Response(null, { status, headers }));

    const { result } = await download();

    expect(result).toMatchObject({ ok: false, error: { reason: `the server answered HTTP ${status}` } });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("gives up on redirects that never end", async () => {
    const fetched = answers(() => new Response(null, { status: 307, headers: { location: "/again" } }));

    const { result } = await download();

    expect(result).toMatchObject({ ok: false, error: { reason: "redirected too many times" } });
    expect(fetched).toHaveBeenCalledTimes(21);
  });

  it.each([
    ["ends early", "wei", { code: "download_failed", reason: "the response ended early", received: 3 }],
    ["runs on past the file", "weights and more", { code: "models_unusable", received: 16 }],
  ])("keeps nothing of a response that %s", async (_case, body, error) => {
    answers(() => new Response(body));

    const { result, files } = await download();

    expect(result).toMatchObject({ ok: false, error });
    expect(files).toEqual([]);
  });

  it("leaves a right file that another run put there, also when its own fetch fails", async () => {
    put(final, CONTENT);
    answers(() => new Response("gone", { status: 404 }));

    await download();

    expect(readFileSync(final, "utf8")).toBe(CONTENT);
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

  it("keeps the part files of other names and other files beside the file", async () => {
    const otherPart = join(dirname(final), `model.fp32.onnx.${DEAD_PID}.part`);
    const beside = `${final}.${DEAD_PID}`;
    for (const path of [otherPart, beside]) put(path, "x");

    await createModelFiles(folder).clearPartials([FILE]);

    expect([existsSync(otherPart), existsSync(beside)]).toEqual([true, true]);
  });

  it("keeps the part file of a process it may not signal", async () => {
    // process 1 belongs to the system: signalling it answers EPERM unless the test runs as root
    const theirs = `${final}.1.part`;
    put(theirs, "x");

    await createModelFiles(folder).clearPartials([FILE]);

    expect(existsSync(theirs)).toBe(true);
  });

  it("goes on when a part file cannot be removed", async () => {
    const left = `${final}.${DEAD_PID}.part`;
    put(left, "x");
    chmodSync(dirname(final), 0o500);

    await expect(createModelFiles(folder).clearPartials([FILE])).resolves.toBeUndefined();

    chmodSync(dirname(final), 0o700);
    expect(existsSync(left)).toBe(true);
  });

  it("clears nothing, and fails nothing, when the folder is not there", async () => {
    await expect(createModelFiles(folder).clearPartials([FILE])).resolves.toBeUndefined();
  });

  it("gives the free bytes of the disk before the folder exists", async () => {
    const free = await createModelFiles(join(folder, "deep", "er")).freeBytes();

    expect(free).toBeGreaterThan(0);
  });
});

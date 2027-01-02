// The command line in this process: what it writes and its exit code. test/e2e/models-download.test.ts
// runs it as the process it is, with files that can pass their checks.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommandLine } from "../src/cli.js";
import { aLoadedRuntime } from "./helpers.js";

const temp = mkdtempSync(join(tmpdir(), "cmcp-cli-"));
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(temp, { recursive: true, force: true });
});

const run = async (args: string[]) => {
  const written: string[] = [];
  const code = await runCommandLine(args, aLoadedRuntime({ modelsDir: join(temp, "models") }), (text) =>
    written.push(text),
  );
  return { code, written: written.join("\n") };
};

describe("command line", () => {
  it("answers an unknown command with the two commands, each whole", async () => {
    await expect(run(["reindex"])).resolves.toEqual({
      code: 1,
      written: [
        "The commands are:",
        '  node "/checkout/dist/main.js" models download',
        "    downloads the two search models and checks them",
        '  node "/checkout/dist/main.js" index build',
        "    indexes the Books of a Library for the search by meaning; run it again to go on",
        "      --library <id>           the Library, when the Content Server serves several",
        "      --within <expression>    only the Books this Calibre search finds",
        "      --again                  with --within: makes those Books again, also the ones the Index holds",
      ].join("\n"),
    });
  });

  it.each([
    ["index", "rebuild"],
    ["books", "build"],
  ])("knows no %s %s", async (...args) => {
    await expect(run(args)).resolves.toMatchObject({ code: 1, written: expect.stringMatching(/^The commands are:/) });
  });

  it("says what it works with before the first request, then what failed and how to go on", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));

    const { code, written } = await run(["models", "download"]);
    const path = join(temp, "models", "Xenova/multilingual-e5-small", "config.json");

    expect(code).toBe(1);
    expect(written.split("\n")).toEqual([
      "Content Server: http://localhost:8080",
      expect.stringMatching(/^Data directory: /),
      `Models folder: ${join(temp, "models")}`,
      "The two search models, 723 MB in all:",
      "  Xenova/multilingual-e5-small, 135 MB",
      "  onnx-community/bge-reranker-v2-m3-ONNX, 588 MB",
      `Downloading 1 of 8 (1 kB): ${path}`,
      `Could not download ${path}: the server answered HTTP 503; 0 of 658 bytes arrived.`,
      "To go on with the missing files, run:",
      '  node "/checkout/dist/main.js" models download',
    ]);
  });
});

// Stopping a converter run (#150): an aborted run kills the converter's whole process group (the
// worker it started too) and settles at once as its own outcome; a run that ends leaves nothing
// tracked; process.exit() with a run in flight leaves no converter behind. Real processes.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalOutlineSourceReader } from "../../../src/adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";
import { liveConverterPids, runConverter } from "../../../src/adapters/converters/run-converter.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const root = mkdtempSync(join(tmpdir(), "run-converter-"));
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const bytes = new TextEncoder().encode("PK");

describe.skipIf(process.platform === "win32")("a converter run that is stopped", () => {
  it("settles as aborted within a second and leaves neither the converter nor its worker alive", async () => {
    const slow = slowConverter(join(root, "abort"), "ebook-convert");
    const controller = new AbortController();
    const run = runConverter(slow.bin, [], { timeoutMs: 60_000, signal: controller.signal });
    const pids = await slow.started();
    const started = Date.now();
    controller.abort();
    expect(await run).toEqual({ kind: "aborted" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });

  it("never starts the converter when the signal is already aborted", async () => {
    const slow = slowConverter(join(root, "pre-aborted"), "ebook-convert");
    expect(await runConverter(slow.bin, [], { timeoutMs: 60_000, signal: AbortSignal.abort() })).toEqual({
      kind: "aborted",
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(slow.hasStarted()).toBe(false);
    expect(liveConverterPids()).toEqual([]);
  });

  it("tracks a run while it is live and forgets it once the run ends", async () => {
    const slow = slowConverter(join(root, "tracked"), "ebook-convert");
    const controller = new AbortController();
    const run = runConverter(slow.bin, [], { timeoutMs: 60_000, signal: controller.signal });
    const { converter } = await slow.started();
    expect(liveConverterPids()).toEqual([converter]);
    controller.abort();
    await run;
    expect(liveConverterPids()).toEqual([]);
    const quick = join(root, "quick");
    writeFileSync(quick, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    expect(await runConverter(quick, [], { timeoutMs: 60_000 })).toEqual({ kind: "exited", exitCode: 0, stderr: "" });
    expect(liveConverterPids()).toEqual([]);
  });

  it("leaves no converter alive when the server calls process.exit() during a run", { timeout: 30_000 }, async () => {
    const slow = slowConverter(join(root, "exit"), "ebook-convert");
    const script = join(root, "exit-during-run.ts");
    const runner = join(ROOT, "src", "adapters", "converters", "run-converter.ts");
    // main.ts's uncaught-exception handler exits this way: no Nest shutdown hook runs
    writeFileSync(
      script,
      `import { existsSync } from "node:fs";
import { runConverter } from ${JSON.stringify(runner)};
void runConverter(process.argv[2], [], { timeoutMs: 60_000 });
setInterval(() => { if (existsSync(process.argv[3])) process.exit(1); }, 20);
`,
    );
    const pidFile = `${slow.bin}.pids`;
    const server = spawn(process.execPath, ["--import", "tsx", script, slow.bin, pidFile], {
      cwd: ROOT,
      stdio: "ignore",
    });
    const exited = new Promise<number | null>((resolve) => {
      server.once("exit", resolve);
    });
    const pids = await slow.started(20_000);
    expect(await exited).toBe(1);
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("the converter adapters on shutdown", () => {
  it("fails the extraction as aborted, never as a timeout", async () => {
    const slow = slowConverter(join(root, "extract"), "ebook-convert");
    const controller = new AbortController();
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: slow.bin }, signal: controller.signal });
    const result = extractor.extract({ format: "epub", bytes });
    const pids = await slow.started();
    controller.abort();
    expect(await result).toEqual({ ok: false, error: { code: "conversion_aborted", retryable: true, format: "epub" } });
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });

  it("gives no Outline sources when the pdftohtml run is aborted", async () => {
    const slow = slowConverter(join(root, "outline"), "pdftohtml");
    const controller = new AbortController();
    const reader = createLocalOutlineSourceReader({ pdftohtml: slow.bin, signal: controller.signal });
    const read = reader.read({ format: "pdf", bytes }, "");
    const pids = await slow.started();
    const started = Date.now();
    controller.abort();
    expect(await read).toEqual({});
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });
});

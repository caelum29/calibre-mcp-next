// The image converter over sips (#967): the contract against the real program, which only macOS has, then which of its
// two files wins and how each way it can end comes back.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import { createSipsImageConverter } from "../../../src/adapters/converters/sips-image-converter.js";
import { describeImageConverterContract } from "../../contracts/image-converter.contract.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";
import { pngOf } from "../../fixtures/books/image.js";

const { sips } = findConverters(process.env);
const noSips = sips === undefined;

describeImageConverterContract(
  "sips (needs macOS)",
  {
    make: ({ macOs }) => createSipsImageConverter({ sips: macOs ? sips : undefined }),
    png: (width, height) => Promise.resolve(pngOf([width, height], (x, y) => [x % 256, y % 256, 0])),
  },
  { skip: noSips },
);

const white = (): [number, number, number] => [255, 255, 255];
/** Colours without a pattern, as a photograph has them for a PNG; the same on every run. */
const noise = (x: number, y: number): [number, number, number] => {
  const value = Math.imul(x * 7919 + y * 104_729 + 1, 2_654_435_761) >>> 0;
  return [value % 256, (value >>> 8) % 256, (value >>> 16) % 256];
};

describe.skipIf(noSips)("the image converter, PNG or JPEG (needs macOS)", () => {
  it.each([
    { does: "a drawing stays a PNG", pixel: white, mimeType: "image/png", signature: "89504e47" },
    { does: "a photograph becomes a JPEG", pixel: noise, mimeType: "image/jpeg", signature: "ffd8ff" },
  ])("$does", async ({ pixel, mimeType, signature }) => {
    const done = await createSipsImageConverter({ sips }).convert({ bytes: pngOf([200, 200], pixel), maxSide: 100 });
    expect(done).toMatchObject({ ok: true, value: { mimeType, width: 100, height: 100 } });
    const start = done.ok ? Buffer.from(done.value.bytes).toString("hex") : "";
    expect(start.startsWith(signature)).toBe(true);
  });
});

const root = mkdtempSync(join(tmpdir(), "image-converter-"));
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const request = { bytes: pngOf([4, 4], () => [0, 0, 0]), maxSide: 100 };

/** A stand-in for sips in a folder of its own: a shell script that runs `body`. */
function standIn(name: string, body: string): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const bin = join(dir, "sips");
  writeFileSync(bin, `#!/bin/sh\n${body}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const failure = (detail: string) => ({
  ok: false,
  error: { code: "extraction_failed", retryable: false, format: "pdf", detail },
});
const SIZE = 'echo "  pixelWidth: 4"; echo "  pixelHeight: 4"';
/** Gives the size of any file asked about; else goes on, with the file to write in `$last`. */
const WRITE = `for last; do :; done; if [ "$1" = -g ]; then ${SIZE}; exit 0; fi`;

describe.skipIf(process.platform === "win32")("the image converter, when sips fails", () => {
  it.each([
    ["gives no size", "exit 0", "the image could not be converted"],
    ["gives one side", 'echo "  pixelWidth: 4"', "the image could not be converted"],
    ["cannot write a file", `[ "$1" = -g ] || exit 1; ${SIZE}`, "the image could not be converted"],
    ["writes nothing", SIZE, "the image could not be converted"],
    [
      "writes the PNG alone",
      `${WRITE}; case "$*" in *png*) echo made > "$last";; esac`,
      "the image could not be converted",
    ],
    [
      "cannot read what it made",
      `${WRITE.replace(SIZE, `case "$last" in */in) ${SIZE};; *) exit 1;; esac`)}; echo made > "$last"`,
      "the image could not be converted",
    ],
  ])("fails when sips %s", async (name, body, detail) => {
    const converter = createSipsImageConverter({ sips: standIn(name.replaceAll(" ", "-"), body) });
    expect(await converter.convert(request)).toEqual(failure(detail));
  });

  it.each([
    ["reads the size", "exec sleep 20"],
    ["converts", `[ "$1" = -g ] || exec sleep 20; ${SIZE}`],
  ])("is out of time when sips is as it %s", async (name, body) => {
    const converter = createSipsImageConverter({ sips: standIn(`slow ${name}`, body), timeoutMs: 1000 });
    expect(await converter.convert(request)).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 1 },
    });
  });

  it("can be tried again when sips was killed", async () => {
    const converter = createSipsImageConverter({ sips: standIn("killed", "kill -9 $$") });
    expect(await converter.convert(request)).toMatchObject({ error: { code: "extraction_failed", retryable: true } });
  });

  it("is unavailable when sips went away after the server started", async () => {
    const converter = createSipsImageConverter({ sips: join(root, "gone") });
    expect(await converter.convert(request)).toMatchObject({ error: { code: "image_conversion_unavailable" } });
  });

  it("fails when no temporary copy can be written", async () => {
    vi.stubEnv("TMPDIR", join(root, "no-such-folder"));
    const converter = createSipsImageConverter({ sips: standIn("no-copy", SIZE) });
    expect(await converter.convert(request)).toEqual(failure("its temporary copy could not be written"));
  });

  it("leaves no temporary file behind", async () => {
    const temporary = join(root, "temporary");
    mkdirSync(temporary);
    vi.stubEnv("TMPDIR", temporary);
    const bin = standIn("clean", `touch "$0.ran"; exit 1`);
    await createSipsImageConverter({ sips: bin }).convert(request);
    expect([existsSync(`${bin}.ran`), readdirSync(temporary)]).toEqual([true, []]);
  });

  it.each(["the call is cancelled", "the server shuts down"])(
    "kills sips and fails as aborted when %s",
    async (why) => {
      const slow = slowConverter(join(root, why.replaceAll(" ", "-")), "sips");
      const [call, shutdown] = [new AbortController(), new AbortController()];
      const converter = createSipsImageConverter({ sips: slow.bin, signal: shutdown.signal });
      const converted = converter.convert({ ...request, signal: call.signal });
      const pids = await slow.started();
      (why === "the call is cancelled" ? call : shutdown).abort();
      expect(await converted).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
      expect(await allGone([pids.converter, pids.worker])).toBe(true);
    },
  );
});

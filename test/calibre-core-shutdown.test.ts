// The shared core kills its converters on shutdown (#150): with a conversion and an outline read in
// flight, closing the application settles both at once and leaves no converter process behind.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Test } from "@nestjs/testing";
import { afterAll, describe, expect, it } from "vitest";
import { createJsonlLog } from "../src/adapters/log/jsonl-log.js";
import {
  OUTLINE_SOURCE_READER,
  TEXT_EXTRACTOR,
  type OutlineSourceReader,
  type TextExtractor,
} from "../src/app/ports/converters.js";
import { SERVER_LOG } from "../src/app/ports/log.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";
import { aLoadedRuntime } from "./helpers.js";
import { findConverters } from "../src/adapters/converters/local-text-extractor.js";
import { allGone, killStartedConverters, slowConverter } from "./fakes/slow-converter.js";

const bin = mkdtempSync(join(tmpdir(), "core-shutdown-"));
afterAll(() => {
  killStartedConverters();
  rmSync(bin, { recursive: true, force: true });
});

const silentLog = createJsonlLog({
  write: () => undefined,
  now: () => new Date(0),
  pid: 1,
  home: "",
  logLevel: "error",
});
const bytes = new TextEncoder().encode("PK");

describe.skipIf(process.platform === "win32")("CalibreCoreModule on shutdown", () => {
  it("kills the converters in flight when the application closes", async () => {
    const ebookConvert = slowConverter(bin, "ebook-convert");
    const pdftohtml = slowConverter(bin, "pdftohtml");
    const runtime = aLoadedRuntime({ converters: findConverters({ PATH: bin }, { extraDirs: [] }) });
    const app = await Test.createTestingModule({ imports: [CalibreCoreModule.forRoot(runtime)] })
      .overrideProvider(SERVER_LOG)
      .useValue(silentLog)
      .compile();
    await app.init();
    const extracted = app.get<TextExtractor>(TEXT_EXTRACTOR).extract({ format: "epub", bytes });
    const read = app.get<OutlineSourceReader>(OUTLINE_SOURCE_READER).read({ format: "pdf", bytes }, "");
    const pids = [await ebookConvert.started(), await pdftohtml.started()];
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await extracted).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
    // not `{}`: an aborted read would be cached as "no outline" (#151)
    expect(await read).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
    expect(await allGone(pids.flatMap((p) => [p.converter, p.worker]))).toBe(true);
  });
});

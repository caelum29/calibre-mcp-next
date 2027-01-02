// The shared core looks the converters up once (#111): calibre_status's lookup names the binaries on
// PATH, and the metadata reader runs the pdfinfo of that same lookup.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONVERTER_LOOKUP,
  IMAGE_CONVERTER,
  METADATA_READER,
  PDF_IMAGE_READER,
  type ConverterLookup,
  type ImageConverter,
  type MetadataReader,
  type PdfImageReader,
} from "../src/app/ports/converters.js";
import { SERVER_LOG } from "../src/app/ports/log.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";
import { FakeServerLog } from "./fakes/fake-server-log.js";
import { aLoadedRuntime, fakeSettings } from "./helpers.js";
import { findConverters } from "../src/adapters/converters/local-text-extractor.js";

const bin = mkdtempSync(join(tmpdir(), "core-converters-"));

const PROGRAMS = ["pdftotext", "pdftohtml", "pdfimages", "pdftoppm", "sips", "ebook-convert"];

const core = () => {
  const runtime = aLoadedRuntime({
    settings: { ...fakeSettings, writeEnabled: true },
    // the stand-ins above, found as the converter lookup finds them on PATH
    converters: findConverters({ PATH: bin }, { extraDirs: [], platform: "darwin" }),
  });
  return Test.createTestingModule({ imports: [CalibreCoreModule.forRoot(runtime)] })
    .overrideProvider(SERVER_LOG)
    .useValue(new FakeServerLog())
    .compile();
};

describe.skipIf(process.platform === "win32")("CalibreCoreModule, converters", () => {
  beforeAll(() => {
    for (const name of PROGRAMS) writeFileSync(join(bin, name), "");
    writeFileSync(join(bin, "pdfinfo"), "#!/bin/sh\necho 'Title:          Stub title'\n", { mode: 0o755 });
  });
  afterAll(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  it("reports the converters found on PATH to calibre_status", async () => {
    const app = await core();
    expect(app.get<ConverterLookup>(CONVERTER_LOOKUP).converters()).toEqual(
      PROGRAMS.map((name) => ({
        name,
        found: true,
        path: join(bin, name),
      })),
    );
    await app.close();
  });

  it("gives the image ports the programs found on PATH", async () => {
    const app = await core();
    const missing = [app.get<PdfImageReader>(PDF_IMAGE_READER), app.get<ImageConverter>(IMAGE_CONVERTER)];
    expect(missing.map((port) => port.missing())).toEqual([undefined, undefined]);
    await app.close();
  });

  it("reads a PDF's own title with the pdfinfo found on PATH", async () => {
    const app = await core();
    const reader = app.get<MetadataReader>(METADATA_READER);
    expect(await reader.read({ format: "pdf", bytes: new TextEncoder().encode("%PDF") })).toMatchObject({
      title: "Stub title",
    });
    await app.close();
  });
});

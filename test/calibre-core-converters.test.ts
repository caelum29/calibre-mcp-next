// The shared core looks the converters up once (#111): calibre_status's lookup names the binaries on
// PATH, and the metadata reader runs the pdfinfo of that same lookup.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Test } from "@nestjs/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CONVERTER_LOOKUP,
  METADATA_READER,
  type ConverterLookup,
  type MetadataReader,
} from "../src/app/ports/converters.js";
import { SERVER_LOG } from "../src/app/ports/log.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";
import { FakeServerLog } from "./fakes/fake-server-log.js";
import { fakeSettings } from "./helpers.js";

const bin = mkdtempSync(join(tmpdir(), "core-converters-"));

const core = () => {
  // the converter lookup searches PATH first
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
  return Test.createTestingModule({ imports: [CalibreCoreModule.forRoot({ ...fakeSettings, writeEnabled: true })] })
    .overrideProvider(SERVER_LOG)
    .useValue(new FakeServerLog())
    .compile();
};

describe.skipIf(process.platform === "win32")("CalibreCoreModule, converters", () => {
  beforeAll(() => {
    for (const name of ["pdftotext", "pdftohtml", "ebook-convert"]) writeFileSync(join(bin, name), "");
    writeFileSync(join(bin, "pdfinfo"), "#!/bin/sh\necho 'Title:          Stub title'\n", { mode: 0o755 });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  it("reports the converters found on PATH to calibre_status", async () => {
    const app = await core();
    expect(app.get<ConverterLookup>(CONVERTER_LOOKUP).converters()).toEqual(
      ["pdftotext", "pdftohtml", "ebook-convert"].map((name) => ({ name, found: true, path: join(bin, name) })),
    );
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

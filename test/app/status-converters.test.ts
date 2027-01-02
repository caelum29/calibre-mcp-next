// #111: the status names each local converter, found or missing, and warns about each missing one with
// what it costs and the fix, whether or not the Content Server answers (ADR-0004).
import { describe, expect, it } from "vitest";
import { getStatus } from "../../src/app/status.js";
import type { LocalConverter } from "../../src/domain/diagnosis/converters.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeConverterLookup } from "../fakes/fake-converter-lookup.js";
import { FakeServerLog } from "../fakes/fake-server-log.js";
import { fakeRuntime, fakeSettings } from "../helpers.js";

const statusWithout = (missing: LocalConverter[], server = new FakeContentServer()) =>
  getStatus(
    {
      server,
      settings: fakeSettings,
      runtime: fakeRuntime,
      log: new FakeServerLog(),
      converters: new FakeConverterLookup(missing),
    },
    { era: "modern", clientCapabilities: "unknown" },
  );

describe("status use-case, converters", () => {
  it("reports every converter with its path, and no warning, when all are installed", async () => {
    const report = await statusWithout([]);
    expect([report.converters, report.warnings]).toEqual([
      [
        { name: "pdftotext", found: true, path: "/opt/homebrew/bin/pdftotext" },
        { name: "pdftohtml", found: true, path: "/opt/homebrew/bin/pdftohtml" },
        { name: "pdfimages", found: true, path: "/opt/homebrew/bin/pdfimages" },
        { name: "pdftoppm", found: true, path: "/opt/homebrew/bin/pdftoppm" },
        { name: "sips", found: true, path: "/opt/homebrew/bin/sips" },
        { name: "ebook-convert", found: true, path: "/opt/homebrew/bin/ebook-convert" },
      ],
      [],
    ]);
  });

  it("reports a missing pdftotext with one warning that names the lost page breaks and poppler", async () => {
    const report = await statusWithout(["pdftotext"]);
    expect(report.converters[0]).toEqual({ name: "pdftotext", found: false });
    expect(report.warnings).toEqual([expect.stringMatching(/pdftotext.*page breaks.*brew install poppler/)]);
  });

  it("reports all six missing, each with its own warning, when the Content Server is unreachable", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "unreachable", retryable: true, url: fakeSettings.serverUrl });
    const report = await statusWithout(
      ["pdftotext", "pdftohtml", "pdfimages", "pdftoppm", "sips", "ebook-convert"],
      server,
    );
    expect(report.contentServer.reachable).toBe(false);
    expect(report.converters).toEqual([
      { name: "pdftotext", found: false },
      { name: "pdftohtml", found: false },
      { name: "pdfimages", found: false },
      { name: "pdftoppm", found: false },
      { name: "sips", found: false },
      { name: "ebook-convert", found: false },
    ]);
    expect(report.warnings).toEqual([
      expect.stringMatching(/^pdftotext .*poppler/),
      expect.stringMatching(/^pdftohtml .*bookmarks.*Outline.*poppler/),
      expect.stringMatching(/^pdfimages .*Figures.*poppler/),
      expect.stringMatching(/^pdftoppm .*calibre_get_figures.*poppler/),
      expect.stringMatching(/^sips .*macOS.*calibre_get_figures.*Listing Figures .*still work/),
      expect.stringMatching(/^ebook-convert .*Install Calibre or add its folder to PATH/),
    ]);
  });
});

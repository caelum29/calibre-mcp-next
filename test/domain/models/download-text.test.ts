// The texts of `models download` (#991).
import { describe, expect, it } from "vitest";
import { describeDownloaded, describeDownloadError, describeStep } from "../../../src/domain/models/download-text.js";

const CMD = 'node "/x/dist/main.js" models download';

describe("download texts", () => {
  it("tells a run that fetched nothing from one that did", () => {
    expect(describeDownloaded({ downloaded: 0 }, "/m")).toBe(
      "Both models are already in /m and pass their checks: nothing to download.",
    );
    expect(describeDownloaded({ downloaded: 1 }, "/m")).toBe("Both models are ready in /m.");
  });

  it("names a replaced file, a file that starts and the bytes so far", () => {
    const file = { repository: "a/b", commit: "c", path: "onnx/m.onnx", bytes: 118_308_185, sha256: "d" };

    expect(describeStep({ kind: "replacing", path: "/m/a/b/config.json" })).toBe(
      "/m/a/b/config.json fails its check and is downloaded again.",
    );
    expect(describeStep({ kind: "fetching", file, number: 4, of: 8 })).toBe(
      "Downloading 4 of 8: a/b/onnx/m.onnx (118 MB)",
    );
    expect(describeStep({ kind: "received", done: 72_000_000, total: 723_204_061 })).toBe("  72 MB of 723 MB");
    expect(describeStep({ kind: "received", done: 999_999, total: 1_000_000 })).toBe("  1000 kB of 1 MB");
  });

  const NEXT = "To go on with the missing files, run:";
  const cases = [
    {
      name: "no room before the start",
      error: { code: "disk_full", folder: "/m", needed: 723_204_061, free: 12_000_000 },
      what: "Not enough room in /m: the download needs 723 MB and 12 MB are free.",
      next: "Free some space, then run:",
    },
    {
      name: "a disk that filled up",
      error: { code: "disk_full", folder: "/m/a", needed: 7 },
      what: "The disk is full: /m/a takes no more.",
      next: "Free some space, then run:",
    },
    {
      name: "a file that ended early",
      error: { code: "models_unusable", path: "/m/f", received: 3, expected: 7 },
      what: "The download of /m/f ended early: 3 of 7 bytes arrived. Nothing was kept under that name.",
      next: NEXT,
    },
    {
      name: "a wrong checksum",
      error: { code: "models_unusable", path: "/m/f", received: 7, expected: 7 },
      what: "The download of /m/f does not match its checksum. Nothing was kept under that name.",
      next: NEXT,
    },
    {
      name: "a cut connection",
      error: { code: "download_failed", path: "/m/f", reason: "terminated", received: 3, expected: 7 },
      what: "Could not download /m/f: terminated; 3 of 7 bytes arrived.",
      next: NEXT,
    },
  ] as const;

  it.each(cases)("says $name and gives the whole command", ({ error, what, next }) => {
    expect(describeDownloadError(error, CMD)).toBe(`${what}\n${next}\n  ${CMD}`);
  });
});

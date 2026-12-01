// Adapter (#24): the Calibre viewer launcher picks the platform's opener and passes the link as one
// argument; a failing opener is viewer_unavailable, never a throw. `true` and `false` stand in for it.
import { describe, expect, it } from "vitest";
import { createCalibreViewer, openerFor } from "../../../src/adapters/runtime/calibre-viewer.js";

describe("calibre viewer launcher", () => {
  it.each([
    ["darwin", { command: "open", args: [] }],
    ["win32", { command: "rundll32", args: ["url.dll,FileProtocolHandler"] }],
    ["linux", { command: "xdg-open", args: [] }],
  ] as const)("opens links on %s with %j", (platform, opener) => {
    expect(openerFor(platform)).toEqual(opener);
  });

  it("answers ok when the opener succeeds", async () => {
    const viewer = createCalibreViewer({ command: "true", args: [] });
    expect(await viewer.open("calibre://view-book/My_Books/42/EPUB")).toEqual({ ok: true, value: undefined });
  });

  it("answers viewer_unavailable with the reason when the opener fails", async () => {
    const viewer = createCalibreViewer({ command: "false", args: [] });
    expect(await viewer.open("calibre://view-book/My_Books/42/EPUB")).toMatchObject({
      ok: false,
      error: { code: "viewer_unavailable", reason: expect.stringContaining("false") },
    });
  });

  it("answers viewer_unavailable when the opener is not installed", async () => {
    const viewer = createCalibreViewer({ command: "no-such-opener-for-calibre-links", args: [] });
    expect(await viewer.open("calibre://view-book/My_Books/42/EPUB")).toMatchObject({
      ok: false,
      error: { code: "viewer_unavailable" },
    });
  });
});

describe("calibre viewer launcher arguments (#24 survivors)", () => {
  it("passes the link as the opener's last argument", async () => {
    // `test -n <link>` succeeds only when the link arrives as an argument
    const viewer = createCalibreViewer({ command: "test", args: ["-n"] });
    expect(await viewer.open("calibre://view-book/My_Books/42/EPUB")).toEqual({ ok: true, value: undefined });
  });
});

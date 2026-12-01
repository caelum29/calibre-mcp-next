// The BookViewer port: hands a calibre:// link to the operating system, which opens the Calibre viewer
// that Calibre's installer registered for the scheme (#24, as calibre-mcp's calibre_open_book did).
// No shell: the link is one argument of the platform's own opener.
import { execFile } from "node:child_process";
import type { BookViewer } from "../../app/ports/runtime.js";
import { err, ok } from "../../domain/kernel/result.js";

/** The opener command and its arguments before the link, per platform. */
export interface Opener {
  command: string;
  args: string[];
}

/** The platform's link opener: `open` on macOS, the URL protocol handler on Windows, `xdg-open` elsewhere. */
export function openerFor(platform: NodeJS.Platform): Opener {
  if (platform === "darwin") return { command: "open", args: [] };
  if (platform === "win32") return { command: "rundll32", args: ["url.dll,FileProtocolHandler"] };
  return { command: "xdg-open", args: [] };
}

// the opener returns at once on every platform; a hang means something is wrong
const OPEN_TIMEOUT_MS = 10_000;

/** A {@link BookViewer} that launches links through `opener`. */
export function createCalibreViewer(opener: Opener = openerFor(process.platform)): BookViewer {
  return {
    open: (url) =>
      new Promise((resolve) => {
        execFile(opener.command, [...opener.args, url], { timeout: OPEN_TIMEOUT_MS }, (error) => {
          resolve(error ? err({ code: "viewer_unavailable", reason: error.message }) : ok(undefined));
        });
      }),
  };
}

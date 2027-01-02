// What `index build` needs around it in a test: a Content Server over the recorded Books that finds the ones a test
// names, and a stand-in ebook-convert that writes a short text at once.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startReplayServer, type Canned, type ReplayServer } from "./replay-server.js";

const json = (value: unknown): Canned => ({
  body: JSON.stringify(value),
  headers: { "content-type": "application/json" },
});

export interface BuildCalibreOptions {
  /** The recorded Books a search finds, per expression; "" is every Book, newest first. Each has an EPUB. */
  found: Record<string, number[]>;
  /** The Libraries it serves; `test-library` alone unless given. */
  libraries?: string[];
  /** Answers a request before all else. */
  intercept?: (target: string) => Canned | undefined;
}

export function startBuildCalibre({ found, libraries, intercept }: BuildCalibreOptions): Promise<ReplayServer> {
  return startReplayServer({
    intercept: (target) => {
      const first = intercept?.(target);
      if (first) return first;
      const { pathname, searchParams } = new URL(target, "http://calibre");
      if (pathname.startsWith("/ajax/search/")) {
        const bookIds = found[searchParams.get("query") ?? ""] ?? [];
        return json({ total_num: bookIds.length, book_ids: bookIds });
      }
      if (pathname === "/ajax/library-info" && libraries) {
        const library_map = Object.fromEntries(libraries.map((id) => [id, id]));
        return json({ library_map, default_library: libraries[0] });
      }
      // any bytes do: the stand-in converter reads none of them
      return pathname.startsWith("/get/") ? { body: "PK" } : undefined;
    },
  });
}

/** Installs a stand-in ebook-convert in `dir`, which gives every Book the same two sentences, and answers its path. */
export function quickConverter(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const bin = join(dir, "ebook-convert");
  const text = "The keeper climbs the tower before dusk. Whale oil burns bright in the lamp.";
  writeFileSync(
    bin,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "ebook-convert (calibre 9.22.0)"; exit 0; fi\necho "${text}" > "$2"\n`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

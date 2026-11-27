// README.md is the first page a human reads, and its "Tools" list is hand-kept, so it drifts (#104):
// it said "one tool, calibre_status" long after eight were served. This test holds the list to the
// server's tools/list with the Write gate on, the one setting under which it lists every class in
// `toolProviders`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, fakeSettings, type Connected } from "./helpers.js";

// One tool per line: "- `calibre_name`: what it does".
const LINE = /^- `([a-z0-9_]+)`:/;

/** The tool names of README's `## Tools` section, in its order; nothing outside that section. */
function readmeTools(markdown: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === "## Tools");
  if (start === -1) return [];
  const section = lines.slice(start + 1);
  const end = section.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? section : section.slice(0, end)).flatMap((line) => {
    const name = LINE.exec(line)?.[1];
    return name === undefined ? [] : [name];
  });
}

describe("readmeTools", () => {
  it("reads one name per list line of the Tools section, in order", () => {
    const md = "## Tools\n\nIn order:\n\n- `calibre_status`: is it up\n- `calibre_find_books`: find books\n";
    expect(readmeTools(md)).toEqual(["calibre_status", "calibre_find_books"]);
  });

  it("ignores list lines in other sections", () => {
    const md =
      "## Run\n\n- `calibre_run`: no\n\n## Tools\n\n- `calibre_status`: yes\n\n## Develop\n\n- `calibre_dev`: no";
    expect(readmeTools(md)).toEqual(["calibre_status"]);
  });

  it("finds nothing without a Tools section", () => {
    expect(readmeTools("# calibre-mcp-next\n\n- `calibre_status`: one tool")).toEqual([]);
  });
});

describe("README.md", () => {
  const open: Connected[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((c) => c.close()));
  });

  it("lists every registered tool once, in tools/list order", async () => {
    // Write gate on, so write tools are listed too: the README covers every tool the server has.
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const registered = (await connected.client.listTools()).tools.map((t) => t.name);
    const readme = readmeTools(readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8"));
    expect(
      readme,
      'README.md: under `## Tools`, give every tool in src/tools/pipeline/registry.ts one line "- `<name>`: <what it does>", in registry order, and no other tool',
    ).toEqual(registered);
  });
});

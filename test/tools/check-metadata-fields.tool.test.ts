// MCP client seam: the Metadata checks ported from the Old server in calibre_check_metadata (#458):
// one page with each of them in the text and in structuredContent, and their names in tools/list.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { fieldShelf, NEW_CHECKS } from "../fakes/field-shelf.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(): Promise<Connected["client"]> {
  const { server } = fieldShelf();
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return connected.client;
}

const pageShape = z.object({
  counts: z.record(z.string(), z.number()),
  issues: z.array(
    z.object({
      book_id: z.number(),
      check: z.string(),
      severity: z.string(),
      fix: z.object({ tool: z.string().nullable(), changes: z.record(z.string(), z.unknown()).nullable() }),
    }),
  ),
});

describe("calibre_check_metadata: the checks ported from the Old server", () => {
  it("gives one page with each new check in text and structuredContent", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_check_metadata", arguments: { checks: NEW_CHECKS } });
    expect(result.isError).toBeFalsy();
    const page = pageShape.parse(result.structuredContent);
    expect(page.issues.map(({ book_id, check, severity }) => [book_id, check, severity])).toEqual([
      [301, "missing_metadata", "warn"],
      [302, "raw_filename_title", "warn"],
      [303, "authors_suspect", "warn"],
      [304, "author_sort_mismatch", "info"],
      [305, "series_gaps", "info"],
    ]);
    expect(page.issues[3]?.fix).toEqual({ tool: "calibre_update_book", changes: { author_sort: "Author, Real" } });

    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    expect(text).toContain("- Book 301: Good Title 301 — missing_metadata (warn): Missing metadata: publisher, tags.");
    expect(text).toContain("- Book 302: pro-vim-2014 — raw_filename_title (warn):");
    expect(text).toContain(
      "Fix: Run calibre_lookup_metadata with this book_id: it looks the Book up online and proposes its title.",
    );
    expect(text).toContain('authors_suspect (warn): Suspect author value(s): "PRESSMAN;"');
    expect(text).toContain('author_sort "Real Author" differs from "Author, Real". Fix: Verify');
    expect(text).toContain('series_gaps (info): Series "Dune": missing index 2.');
    expect(text.match(/Apply:/g)).toHaveLength(1);
    expect(text).toContain('Apply: calibre_update_book with book_id 304, author_sort "Author, Real".');
    expect(toolParityGaps("calibre_check_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("names every check in the checks enum and the description", async () => {
    const client = await connect();
    const tool = (await client.listTools()).tools.find((t) => t.name === "calibre_check_metadata");
    const checks = JSON.stringify(tool?.inputSchema.properties?.["checks"]);
    for (const check of NEW_CHECKS) expect(checks).toContain(`"${check}"`);
    for (const check of NEW_CHECKS) expect(checks).toContain(`${check}:`);
    expect(tool?.description).toContain("raw file name");
    expect(tool?.description).toContain("series");
    expect(tool?.description).toContain("author sort");
  });
});

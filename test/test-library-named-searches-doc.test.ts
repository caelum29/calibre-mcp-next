// #497: the Test library's Saved searches and Virtual libraries, listed in docs/test-library.md, are
// held to the recordings: names and expressions to each command's `list`, matching Books to the
// recorded search of the name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LIBRARY, recordingFileName, WRITE_TARGETS, writeRecordingName } from "./fakes/record-targets.js";
import { search } from "./fakes/record-targets/shared.js";

const WHERE = "docs/test-library.md";
const SECTION = "## Saved searches and Virtual libraries";
const DOC = readFileSync(join(import.meta.dirname, "..", WHERE), "utf8");

/** The JSON body of the recording named `name`, parsed with `schema`. */
function recordingJson<T>(name: string, schema: z.ZodType<T>): T {
  const file = join(import.meta.dirname, "fixtures", "content-server", `${name}.json`);
  return z.object({ json: schema }).parse(JSON.parse(readFileSync(file, "utf8"))).json;
}

/** The body rows of the table under `### <heading>` in the section, backticks taken off. */
function tableRows(heading: string): string[][] {
  const section = DOC.split(`${SECTION}\n`)[1];
  if (section === undefined) throw new Error(`${WHERE} has no "${SECTION}" heading`);
  const table = section.split(/^## /m)[0]?.split(`### ${heading}\n`)[1];
  if (table === undefined) throw new Error(`${WHERE} has no "### ${heading}" under "${SECTION}"`);
  return table
    .split(/^#{2,3} /m)[0]!
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim().replace(/^`(.*)`$/, "$1")),
    );
}

/** What the local-write server answers to `list` of one command. */
function recordedList<T>(command: string, schema: z.ZodType<T>): T {
  const target = `/cdb/cmd/${command}/0?library_id=${LIBRARY}`;
  const write = WRITE_TARGETS.find(
    (candidate) =>
      candidate.target === target &&
      (candidate.server ?? "local-write") === "local-write" &&
      JSON.stringify(candidate.body) === JSON.stringify({ json: ["list"] }),
  );
  if (!write) throw new Error(`no record target for ${command} list`);
  return recordingJson(writeRecordingName(write), schema);
}

const SavedSearches = z.object({ result: z.record(z.string(), z.string()) });
const VirtualLibraries = z.object({
  result: z.tuple([z.literal(true), z.record(z.string(), z.tuple([z.string(), z.number()]))]),
});

/** The ids of the recorded search for `term`, ascending, as the doc writes them. */
function matchingBooks(term: string): string {
  const { book_ids: ids } = recordingJson(
    recordingFileName(search(term)),
    z.looseObject({ book_ids: z.array(z.number()) }),
  );
  return ids.toSorted((a, b) => a - b).join(", ");
}

const byRow = (rows: string[][]): string[] => rows.map((row) => row.join(" | ")).toSorted();
const savedSearches = (): [string, string][] => Object.entries(recordedList("saved_searches", SavedSearches).result);

describe("docs/test-library.md, Saved searches and Virtual libraries", () => {
  it("lists every recorded Saved search with its expression and matching Books", () => {
    const doc = tableRows("Saved searches");
    const recorded = savedSearches().map(([name, expression]) => [
      name,
      expression,
      matchingBooks(`search:"=${name}"`),
    ]);

    expect(recorded).not.toEqual([]);
    expect(byRow(doc), `${WHERE}: write the Saved searches table as the recordings have it`).toEqual(byRow(recorded));
  });

  it("lists every recorded Virtual library with its expression and matching Books", () => {
    const doc = tableRows("Virtual libraries");
    const libraries = Object.entries(recordedList("virtual_libraries", VirtualLibraries).result[1]);
    const recorded = libraries.map(([name, [expression]]) => [name, expression, matchingBooks(`vl:"${name}"`)]);

    expect(recorded).not.toEqual([]);
    expect(byRow(doc), `${WHERE}: write the Virtual libraries table as the recordings have it`).toEqual(
      byRow(recorded),
    );
    // Calibre's own count of each Virtual library agrees with the search of it
    expect(libraries.map(([, [, count]]) => count)).toEqual(recorded.map((row) => row[2]!.split(", ").length));
  });

  it("has a Virtual library that references a Saved search, so a removal has a reference to name", () => {
    const expressions = tableRows("Virtual libraries").map((row) => row[1] ?? "");
    const referenced = tableRows("Saved searches").filter(([name]) =>
      expressions.some((expression) => expression.includes(`search:"=${name}"`)),
    );

    expect(referenced).not.toEqual([]);
  });
});

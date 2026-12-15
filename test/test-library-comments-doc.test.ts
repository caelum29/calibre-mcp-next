// docs/test-library.md records what Calibre does with a Comments value written through set-fields (#514,
// grill #477, ADR-0045). The recordings own the facts: this test holds each row of the doc's table to the
// recorded set-fields answer and the recorded /ajax/book read-back, and holds the table to the cases the
// ticket asked for, on the built-in `comments` and on the custom `html` column `#review`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LIBRARY, OPEN_TARGETS, WRITE_TARGETS, type WriteTarget, writeRecordingName } from "./fakes/record-targets.js";

const WHERE = "docs/test-library.md";
const HEADING = "## Comments written through set-fields";
const COVERAGE = "docs/content-server-coverage.md";
const COLUMNS = ["comments", "#review"] as const;

/** A case of the probe: its name in the doc and what its sent value must look like. */
interface Case {
  name: string;
  /** Whether the Book must already hold Comments (a clear), or none (a fresh Book). */
  clears?: "a Book with Comments" | "a Book with none";
  shape: (sent: string) => boolean;
}

const startsTag = (sent: string): boolean => sent.startsWith("<");
// the ticket's probe list, one entry per bullet: a value that starts with `<`, one with a script,
// plain text, padded ends, an entity, and the two ways to clear
const CASES: readonly Case[] = [
  { name: "html", shape: (sent) => startsTag(sent) },
  { name: "script", shape: (sent) => startsTag(sent) && sent.includes("<script>") },
  { name: "plain", shape: (sent) => sent !== "" && sent === sent.trim() && !sent.includes("<") },
  { name: "padded", shape: (sent) => sent !== sent.trim() && startsTag(sent.trim()) },
  { name: "entity html", shape: (sent) => startsTag(sent) && sent.includes("&amp;") && sent.includes("&nbsp;") },
  { name: "entity plain", shape: (sent) => !sent.includes("<") && sent.includes("&amp;") && sent.includes("&nbsp;") },
  { name: "empty", clears: "a Book with Comments", shape: (sent) => sent === "" },
  { name: "blank", clears: "a Book with Comments", shape: (sent) => sent !== "" && sent.trim() === "" },
  { name: "empty, no Comments", clears: "a Book with none", shape: (sent) => sent === "" },
];

/** One row of the doc's table, its cells as written. */
interface Row {
  column: string;
  name: string;
  book: number;
  sent: string;
  answer: string;
  after: string;
}

/** A value as the doc writes it: a JSON string in backticks, non-ASCII as \uXXXX; `—` for none. */
function cell(value: unknown): string {
  if (typeof value !== "string") return "—";
  const json = JSON.stringify(value).replaceAll(/[^ -~]/g, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return `\\u${code.toString(16).padStart(4, "0")}`;
  });
  return `\`${json}\``;
}

/** The value a cell written by {@link cell} holds. */
function cellValue(text: string): string {
  const match = /^`(".*")`$/.exec(text);
  if (!match) throw new Error(`${WHERE}: "${text}" is not a JSON string in backticks`);
  return z.string().parse(JSON.parse(match[1] ?? ""));
}

/** The rows of the doc's Comments table. */
function docRows(markdown: string): Row[] {
  const section = markdown.split(new RegExp(`^${HEADING}$`, "m"))[1];
  if (section === undefined) throw new Error(`${WHERE} has no "${HEADING}" section`);
  return (section.split(/^#{1,2} /m)[0] ?? "")
    .split("\n")
    .filter((line) => /^\|\s*`?(?:comments|#review)`?\s*\|/.test(line))
    .map((line) => {
      const [column = "", name = "", book = "", sent = "", answer = "", after = ""] = line
        .split("|")
        .slice(1, -1)
        .map((text) => text.trim());
      return { column: column.replaceAll("`", ""), name, book: Number(book), sent, answer, after };
    });
}

// the parts of a recording the doc's cells are made of; Calibre sends no `comments` key once they are cleared
const SetFieldsAnswer = z.record(
  z.string(),
  z.looseObject({ comments: z.string().optional(), "#review": z.string().optional() }),
);
const ReadBack = z.looseObject({
  comments: z.string().nullable(),
  user_metadata: z.looseObject({ "#review": z.looseObject({ "#value#": z.string().nullable() }) }),
});

/** The parsed body of the recording of `write`, by the recorder's file name for it. */
function recordedJson<T>(write: WriteTarget, schema: z.ZodType<T>): T {
  const file = join(import.meta.dirname, "fixtures", "content-server", `${writeRecordingName(write)}.json`);
  return z.object({ status: z.literal(200), json: schema }).parse(JSON.parse(readFileSync(file, "utf8"))).json;
}

const setFieldsOf = (book: number): WriteTarget[] =>
  WRITE_TARGETS.filter((write) => write.method === "POST" && write.target === `/cdb/set-fields/${book}/${LIBRARY}`);
/** The string a set-fields write puts in `column`, if its body does. */
const changeOf = (write: WriteTarget, column: string): string | undefined => {
  const json = write.body && "json" in write.body ? write.body.json : undefined;
  const changes = z.object({ changes: z.record(z.string(), z.string().nullable()) }).safeParse(json).data?.changes;
  return changes?.[column] ?? undefined;
};
const readBackOf = (book: number): WriteTarget | undefined =>
  WRITE_TARGETS.find((write) => write.method === "GET" && write.target === `/ajax/book/${book}/${LIBRARY}`);

/** What Calibre answered to the row's write, and what /ajax/book showed after, written as the doc does. */
function recordedCells(row: Row): { answer: string; after: string } | undefined {
  const sent = cellValue(row.sent);
  const write = setFieldsOf(row.book).find((candidate) => changeOf(candidate, row.column) === sent);
  const readBack = readBackOf(row.book);
  if (!write || !readBack) return undefined;
  const answer = recordedJson(write, SetFieldsAnswer)[String(row.book)]?.[
    row.column === "comments" ? "comments" : "#review"
  ];
  const book = recordedJson(readBack, ReadBack);
  const after = row.column === "comments" ? book.comments : book.user_metadata["#review"]["#value#"];
  return { answer: cell(answer), after: cell(after) };
}

const DOC = readFileSync(join(import.meta.dirname, "..", WHERE), "utf8");

describe("docs/test-library.md, Comments written through set-fields", () => {
  it("has a row for each case of the probe, on the built-in comments and on the custom #review", () => {
    const rows = docRows(DOC);
    const missing = CASES.flatMap(({ name }) =>
      COLUMNS.flatMap((column) =>
        rows.some((row) => row.column === column && row.name === name) ? [] : [`${column}: ${name}`],
      ),
    );
    expect(missing, `${WHERE}: the "${HEADING}" table lacks a row for each of these`).toEqual([]);
  });

  it("sends each case's kind of value, as its name says", () => {
    const wrong = docRows(DOC).flatMap((row) =>
      CASES.find(({ name }) => name === row.name)?.shape(cellValue(row.sent)) ? [] : [`${row.column}: ${row.name}`],
    );
    expect(wrong, `${WHERE}: the sent value does not fit the case's name`).toEqual([]);
  });

  it("holds each row to the recorded set-fields answer and the recorded /ajax/book read-back", () => {
    const mismatches = docRows(DOC).flatMap((row) => {
      const cells = recordedCells(row);
      if (!cells) return [`${row.column}: ${row.name}: no recorded write and read-back for Book ${row.book}`];
      return [
        ...(cells.answer === row.answer
          ? []
          : [`${row.column}: ${row.name}: answer ${row.answer}, recorded ${cells.answer}`]),
        ...(cells.after === row.after
          ? []
          : [`${row.column}: ${row.name}: after ${row.after}, recorded ${cells.after}`]),
      ];
    });
    expect(mismatches, `${WHERE}: write each row as the recordings have it`).toEqual([]);
  });

  it("reads each Book back on a target no open read of the Test library names", () => {
    const shared = docRows(DOC).filter((row) => OPEN_TARGETS.includes(`/ajax/book/${row.book}/${LIBRARY}`));
    expect(shared.map((row) => `${row.column}: ${row.name}: Book ${row.book}`)).toEqual([]);
  });

  it("clears Comments both from a Book that had some and from one that had none", () => {
    const wrong = docRows(DOC).flatMap((row) => {
      const clears = CASES.find(({ name }) => name === row.name)?.clears;
      if (!clears) return [];
      const before = setFieldsOf(row.book).filter((write) => {
        const change = changeOf(write, row.column);
        return change !== undefined && change !== "";
      });
      const had = before.length > 0;
      return had === (clears === "a Book with Comments") ? [] : [`${row.column}: ${row.name}`];
    });
    expect(wrong, `${WHERE}: a clear starts on the Book its name says`).toEqual([]);
  });

  it("is linked from the set-fields row of the Content Server coverage", () => {
    const coverage = readFileSync(join(import.meta.dirname, "..", COVERAGE), "utf8");
    const row = coverage.split("\n").find((line) => line.startsWith("| `/cdb/set-fields/"));
    expect(row, `${COVERAGE}: the set-fields row`).toContain("test-library.md#comments-written-through-set-fields");
  });
});

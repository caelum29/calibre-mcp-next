// The committed cases cover the write tools (#36): in each of the three languages, one Book edited,
// many Books retagged by a condition, a folder added, Books removed, and a write asked for with the
// Write gate off.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCases, type EvalCase } from "../../../scripts/lib/tool-eval/case.mjs";

const EVAL_DIR = join(import.meta.dirname, "..", "..", "..", "eval", "tool-selection");

const cases = parseCases(
  ["cases", "holdout"].flatMap((folder) =>
    readdirSync(join(EVAL_DIR, folder))
      .filter((name) => name.endsWith(".json"))
      .map((name) => ({ path: `${folder}/${name}`, text: readFileSync(join(EVAL_DIR, folder, name), "utf8") })),
  ),
);

/** Whether the case expects a call to `tool` that checks the argument `argument`. */
const calls = (evalCase: EvalCase, tool: string, argument: string): boolean =>
  evalCase.expect.chain.some((step) => step.tool === tool && step.arguments?.[argument] !== undefined);

const KINDS = {
  "edit one Book": (c) => calls(c, "calibre_update_book", "book_id"),
  "retag many Books by a condition": (c) => calls(c, "calibre_update_books", "query"),
  "add a folder": (c) => calls(c, "calibre_add_books", "folder"),
  "remove Books": (c) => calls(c, "calibre_remove_books", "book_ids"),
  "write with the Write gate off": (c) => c.writeGate === "off",
} satisfies { [kind: string]: (evalCase: EvalCase) => boolean };

describe("the committed write cases", () => {
  it("cover each kind of write request in each language", () => {
    const missing = Object.entries(KINDS).flatMap(([kind, matches]) =>
      (["uk", "en", "ru"] as const).flatMap((language) =>
        cases.some((c) => c.tags.language === language && matches(c)) ? [] : [`${language}: ${kind}`],
      ),
    );

    expect(missing).toEqual([]);
  });

  it("expect a gate-off answer to come from the status tool and name CALIBRE_MCP_ENABLE_WRITE", () => {
    const off = cases.filter((c) => c.writeGate === "off");

    expect(off.map((c) => [c.expect.chain.map((step) => step.tool), c.expect.answer])).toEqual([
      [["calibre_status"], { $contains: ["CALIBRE_MCP_ENABLE_WRITE"] }],
      [["calibre_status"], { $contains: ["CALIBRE_MCP_ENABLE_WRITE"] }],
      [["calibre_status"], { $contains: ["CALIBRE_MCP_ENABLE_WRITE"] }],
    ]);
  });
});

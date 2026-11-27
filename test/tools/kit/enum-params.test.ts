// Which tool parameters count as enums for the arguments summary (#68 review): only those whose
// declared input schema is a closed set, read from the schema's JSON Schema, never guessed from a value.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { enumParams } from "../../../src/tools/kit/enum-params.js";

describe("enumParams", () => {
  it("names the enum, literal, literal-union and enum-array parameters, optional or not", () => {
    const schema = z.object({
      mode: z.enum(["fts", "meta"]),
      sort: z.enum(["title", "date"]).optional(),
      kind: z.literal("book"),
      either: z.union([z.literal("a"), z.literal("b")]),
      formats: z.array(z.enum(["EPUB", "PDF"])),
      author: z.string(),
      limit: z.number().int().default(20),
      tags: z.array(z.string()),
    });
    expect([...enumParams(schema)].toSorted((a, b) => a.localeCompare(b))).toEqual([
      "either",
      "formats",
      "kind",
      "mode",
      "sort",
    ]);
  });

  it("names nothing for a tool without an input schema", () => {
    expect(enumParams(undefined).size).toBe(0);
  });
});

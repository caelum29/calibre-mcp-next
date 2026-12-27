// PROTOTYPE (#851), never merged: prints the size of each model-facing tool of tools/list, part by part.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { connectStdio, fakeSettings } from "../helpers.js";
import { catalogSize } from "./catalog-lint.js";

const len = (value: unknown): number => (value === undefined ? 0 : JSON.stringify(value).length);

it("prints per-tool sizes", async () => {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    settings: { ...fakeSettings, writeEnabled: true },
  });
  const tools = (await connected.client.listTools()).tools;
  const rows = tools.map((t) => ({
    name: t.name,
    all: len(t),
    description: (t.description ?? "").length,
    input: len(t.inputSchema),
    output: len(t.outputSchema),
  }));
  const lines = rows
    .toSorted((a, b) => b.all - a.all)
    .map((r) => `${r.name}\t${r.all}\tdesc ${r.description}\tin ${r.input}\tout ${r.output}`);
  const out = process.env.SIZES_OUT ?? "reports/prototype-851-sizes.tsv";
  writeFileSync(out, [`TOTAL ${catalogSize(tools)} chars, ${tools.length} tools`, ...lines].join("\n") + "\n");
  await connected.close();
});

// Edges of `pnpm test-library:call` (#510) found by mutation testing: a value that merely contains
// `:=` stays a string, and the connection is closed after the call, also when the tool is unknown.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCallArgs, runCall } from "../../../scripts/lib/test-library/call.mjs";

describe("parseCallArgs edges", () => {
  it("keeps a := inside a value as text", () => {
    expect(parseCallArgs(["t", "x=a:=1"])).toEqual({ tool: "t", args: { x: "a:=1" }, url: undefined });
  });
});

describe("runCall closes the connection", () => {
  it.each([["calibre_status"], ["calibre_nope"]])("after a call to %s", async (tool) => {
    const root = mkdtempSync(join(tmpdir(), "test-library-call-edges-"));
    try {
      const source = join(root, "test-library");
      mkdirSync(source);
      writeFileSync(join(source, "metadata.db"), "db");
      let closed = 0;
      await runCall({
        argv: [tool],
        env: {},
        source,
        tmpRoot: root,
        spawner: { start: () => Promise.resolve({ stop: () => Promise.resolve() }) },
        connect: () =>
          Promise.resolve({
            catalog: [{ name: "calibre_status", inputSchema: { type: "object" } }],
            alwaysLoaded: new Set<string>(),
            runner: { call: () => Promise.resolve({ text: "ok", isError: false }) },
            close: () => {
              closed += 1;
              return Promise.resolve();
            },
          }),
        print: () => undefined,
        log: () => undefined,
      });
      expect(closed).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

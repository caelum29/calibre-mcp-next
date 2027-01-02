// The JSON-lines log adapter as Nest's logger: Nest's own lines and `new Logger(context)` lines
// reach the injected stderr writer as Server log records, filtered by CALIBRE_MCP_LOG_LEVEL.
import { Injectable, Logger, Module, type OnModuleInit } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { createJsonlLog, processLog } from "../../../src/adapters/log/jsonl-log.js";
import { describeServerLogContract } from "../../contracts/server-log.contract.js";

const PREFIX = "[calibre-mcp] ";
const NOW = new Date("2026-11-26T16:09:45.000Z");
const HOME = "/Users/reader";
// z.record keeps the keys in the order they were written, so the key-order check reads the line as is.
const LINE = z.record(z.string(), z.json());

function capture(logLevel?: string) {
  const lines: string[] = [];
  const log = createJsonlLog({ write: (s) => void lines.push(s), now: () => NOW, pid: 4242, home: HOME, logLevel });
  const records = () => lines.map((l) => LINE.parse(JSON.parse(l.slice(PREFIX.length))));
  return { log, lines, records };
}

@Injectable()
class Greeter implements OnModuleInit {
  private readonly log = new Logger("Greeter");
  onModuleInit(): void {
    this.log.log("ready");
  }
}

@Module({ providers: [Greeter] })
class GreeterModule {}

afterEach(() => {
  vi.restoreAllMocks();
  // Nest keeps the last logger in a static; drop it so no later test writes into an old capture.
  Logger.overrideLogger(false);
});

describe("JSON-lines log as the Nest logger", () => {
  it("writes Nest's own lines and a Logger(context) line as prefixed records in the fixed key order", async () => {
    const { log, lines, records } = capture();
    const app = await NestFactory.createApplicationContext(GreeterModule, { logger: log });
    await app.close();
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => l.startsWith(PREFIX) && l.endsWith("\n") && !l.slice(0, -1).includes("\n"))).toBe(true);
    expect(records().map((r) => Object.keys(r))).toEqual(lines.map(() => ["ts", "lvl", "msg", "pid", "meta"]));
    expect(records()).toContainEqual({
      ts: NOW.toISOString(),
      lvl: "info",
      msg: "ready",
      pid: 4242,
      meta: { context: "Greeter" },
    });
  });

  it("writes an error with its stack cut to 6 frames and the home directory as ~", () => {
    const { log, records } = capture();
    const stack = ["Error: boom", ...Array.from({ length: 9 }, (_, i) => `    at f${i} (${HOME}/a.js:${i}:1)`)].join(
      "\n",
    );
    Logger.overrideLogger(log);
    new Logger("Main").error("uncaught exception, exiting", stack);
    expect(records()).toEqual([
      {
        ts: NOW.toISOString(),
        lvl: "error",
        msg: "uncaught exception, exiting",
        pid: 4242,
        meta: {
          context: "Main",
          stack:
            "Error: boom | at f0 (~/a.js:0:1) | at f1 (~/a.js:1:1) | at f2 (~/a.js:2:1) | at f3 (~/a.js:3:1) | at f4 (~/a.js:4:1) | at f5 (~/a.js:5:1) | …",
        },
      },
    ]);
  });

  it("writes an error logged without a stack with its context only", () => {
    const { log, records } = capture();
    Logger.overrideLogger(log);
    new Logger("Ctx").error("boom");
    expect(records()).toMatchObject([{ lvl: "error", msg: "boom", meta: { context: "Ctx" } }]);
  });

  // A lone stack-shaped string on error is the stack, not a context: Nest calls it that way without one.
  it("reads error(msg, stack) with no context as the stack", () => {
    const { log, records } = capture();
    log.error("boom", "Error: boom\n    at f (/srv/a.js:1:1)");
    expect(records()[0]?.["meta"]).toEqual({ stack: "Error: boom | at f (/srv/a.js:1:1)" });
  });

  // Nest passes an undefined stack before the context; it is dropped, not kept as an extra param.
  it("reads error(msg, undefined, context) as the context with no stack", () => {
    const { log, records } = capture();
    log.error("boom", undefined, "Ctx");
    expect(records()[0]?.["meta"]).toEqual({ context: "Ctx" });
  });

  it("maps Nest's levels onto the Server log's", () => {
    const { log, records } = capture("debug");
    log.verbose("v", "C");
    log.debug("d", "C");
    log.log("l", "C");
    log.warn("w", "C");
    log.fatal("f", "C");
    expect(records().map((r) => [r["msg"], r["lvl"]])).toEqual([
      ["v", "debug"],
      ["d", "debug"],
      ["l", "info"],
      ["w", "warn"],
      ["f", "error"],
    ]);
  });

  it("keeps extra arguments and a non-string message as bounded meta", () => {
    const { log, records } = capture();
    log.log({ libraries: 2 }, "C");
    log.warn("odd", { at: `${HOME}/x` }, "C");
    log.error(new Error("bad"), "C");
    expect(records()).toMatchObject([
      { msg: "(value)", meta: { context: "C", value: { libraries: 2 } } },
      { msg: "odd", meta: { context: "C", params: [{ at: "~/x" }] } },
      { msg: "bad", meta: { context: "C", err: { name: "Error", message: "bad" } } },
    ]);
  });
});

describe("CALIBRE_MCP_LOG_LEVEL", () => {
  it("drops info lines at warn", () => {
    const { log, records } = capture("warn");
    log.log("noise", "C");
    log.warn("kept", "C");
    log.error("also kept", undefined, "C");
    expect(records().map((r) => r["msg"])).toEqual(["kept", "also kept"]);
  });

  it.each([undefined, "verbose", ""])("reads %j as info: debug dropped, info kept", (value) => {
    const { log, records } = capture(value);
    log.debug("hidden", "C");
    log.log("shown", "C");
    expect(records().map((r) => r["msg"])).toEqual(["shown"]);
  });
});

describe("the process logger", () => {
  it("writes to stderr with this process's pid and the level from the environment, never to stdout", () => {
    const err: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => err.push(String(chunk)) > 0);
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    // A temp Data directory: the process logger also writes the daily file (#69), never in the real home.
    const dataDir = mkdtempSync(path.join(tmpdir(), "cmcp-plog-"));
    onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
    const log = processLog({ CALIBRE_MCP_LOG_LEVEL: "warn", CALIBRE_MCP_DATA_DIR: dataDir });
    log.log("dropped", "C");
    log.warn("kept", "C");
    expect(stdout).not.toHaveBeenCalled();
    expect(err.map((l) => LINE.parse(JSON.parse(l.slice(PREFIX.length))))).toMatchObject([
      { lvl: "warn", msg: "kept", pid: process.pid, ts: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) },
    ]);
  });

  it("keeps a daily log file in the Data directory unless it is asked for none", () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "cmcp-plog-"));
    onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
    const env = { CALIBRE_MCP_DATA_DIR: dataDir };

    expect(processLog(env).snapshot().logFile).toContain(path.join(dataDir, "logs"));
    expect(processLog(env, { file: false }).snapshot().logFile).toBeNull();
  });
});

describe("Content Server retry lines (#70)", () => {
  it("writes cs retry at warn and cs gave up at error with the event's fields", () => {
    const { log, records } = capture();
    const event = { attempt: 1, httpStatus: 503, retryable: true, path: "/ajax/search/L", libraryId: "L" };
    log.contentServerRetry(event);
    log.contentServerGaveUp({ attempt: 2, retryable: true, path: "/ajax/library-info" });
    expect(records()).toEqual([
      { ts: NOW.toISOString(), lvl: "warn", msg: "cs retry", pid: 4242, meta: event },
      {
        ts: NOW.toISOString(),
        lvl: "error",
        msg: "cs gave up",
        pid: 4242,
        meta: { attempt: 2, retryable: true, path: "/ajax/library-info" },
      },
    ]);
  });
});

describe("unknown datatype lines (#430)", () => {
  it("writes unknown datatype at warn with the Library, the column and Calibre's datatype", () => {
    const { log, records } = capture();
    const event = { libraryId: "L", column: "#place", datatype: "geo" };
    log.unknownDatatype(event);
    expect(records()).toEqual([
      { ts: NOW.toISOString(), lvl: "warn", msg: "unknown datatype", pid: 4242, meta: event },
    ]);
  });
});

describeServerLogContract("JSON-lines adapter", () => {
  const { log, records } = capture();
  return {
    log,
    now: NOW,
    ended: () =>
      records()
        .filter((r) => r["msg"] === "tool call")
        .map((r) => ({
          tool: typeof r["tool"] === "string" ? r["tool"] : undefined,
          call: typeof r["call"] === "string" ? r["call"] : undefined,
          isError: z.object({ isError: z.boolean() }).parse(r["meta"]).isError,
        })),
  };
});

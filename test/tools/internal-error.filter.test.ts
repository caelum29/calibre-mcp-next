import { Logger, type LoggerService } from "@nestjs/common";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InternalErrorFilter } from "../../src/tools/internal-error.filter.js";

function host(type: string, args: unknown[]): ExecutionContextHost {
  const h = new ExecutionContextHost(args);
  h.setType(type);
  return h;
}

// Nest has no public getter for the installed logger; a subclass may read it.
class InstalledLogger extends Logger {
  static current(): LoggerService | undefined {
    return this.staticInstanceRef;
  }
}

describe("InternalErrorFilter", () => {
  const filter = new InternalErrorFilter();
  let logged: unknown[][];
  let previous: LoggerService | undefined;

  beforeEach(() => {
    logged = [];
    previous = InstalledLogger.current();
    const record =
      (level: string) =>
      (...entry: unknown[]) =>
        logged.push([level, ...entry]);
    Logger.overrideLogger({ log: record("log"), warn: record("warn"), error: record("error") });
  });

  afterEach(() => {
    Logger.overrideLogger(previous ?? false);
  });

  const thrown = new Error("boom");

  it.each([
    ["an Error", thrown, thrown.stack],
    ["a non-Error", "not an Error", "not an Error"],
  ])("logs %s thrown by a tool and answers with an [internal] result", (_what, exception, trace) => {
    const result = filter.catch(exception, host("mcp", [{}, { kind: "tool", name: "x" }]));
    expect(result).toEqual({
      content: [{ type: "text", text: "[internal] x failed unexpectedly; retry once, then report the bug." }],
      isError: true,
    });
    expect(logged).toEqual([["error", "tool threw: x", trace, "InternalErrorFilter"]]);
  });

  it.each([
    ["an HTTP request", host("http", [])],
    ["a resource read", host("mcp", [{}, { kind: "resource", name: "r" }])],
  ])("rethrows without logging for %s", (_what, h) => {
    expect(() => filter.catch(thrown, h)).toThrow(thrown);
    expect(logged).toEqual([]);
  });
});

import { Logger, type LoggerService } from "@nestjs/common";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InternalErrorFilter } from "../../../src/tools/pipeline/internal-error.filter.js";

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

  // The filter logs nothing: ToolCallInterceptor's `tool call` line carries the throw (a bug is logged once, #68).
  it.each([
    ["an Error", thrown, thrown.stack],
    ["a non-Error", "not an Error", "not an Error"],
  ])("answers %s thrown by a tool with an [internal] result, logging nothing", (_what, exception, _trace) => {
    const result = filter.catch(exception, host("mcp", [{}, { kind: "tool", name: "x" }]));
    expect(result).toEqual({
      content: [{ type: "text", text: "[internal] x failed unexpectedly; retry once, then report the bug." }],
      isError: true,
    });
    expect(logged).toEqual([]);
  });

  it.each([
    ["an HTTP request", host("http", [])],
    ["a resource read", host("mcp", [{}, { kind: "resource", name: "r" }])],
  ])("rethrows without logging for %s", (_what, h) => {
    expect(() => filter.catch(thrown, h)).toThrow(thrown);
    expect(logged).toEqual([]);
  });
});

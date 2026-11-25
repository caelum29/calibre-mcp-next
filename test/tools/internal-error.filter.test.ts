import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { describe, expect, it } from "vitest";
import { InternalErrorFilter } from "../../src/tools/internal-error.filter.js";

function host(type: string, args: unknown[]): ExecutionContextHost {
  const h = new ExecutionContextHost(args);
  h.setType(type);
  return h;
}

describe("InternalErrorFilter", () => {
  const filter = new InternalErrorFilter();

  it("answers a tool's throw, Error or not, with an [internal] result", () => {
    const result = filter.catch("not an Error", host("mcp", [{}, { kind: "tool", name: "x" }]));
    expect(result).toEqual({
      content: [{ type: "text", text: "[internal] x failed unexpectedly; retry once, then report the bug." }],
      isError: true,
    });
  });

  it.each([
    ["an HTTP request", host("http", [])],
    ["a resource read", host("mcp", [{}, { kind: "resource", name: "r" }])],
  ])("rethrows for %s", (_what, h) => {
    const error = new Error("boom");
    expect(() => filter.catch(error, h)).toThrow(error);
  });
});

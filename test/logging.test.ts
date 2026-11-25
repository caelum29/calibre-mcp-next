import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../src/logging.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logger", () => {
  it("writes one JSON object per line to stderr, never to stdout", () => {
    const err: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => err.push(String(chunk)) > 0);
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const log = createLogger();
    log.log("hello", "Ctx");
    log.error("boom", undefined, "Ctx");
    expect(stdout).not.toHaveBeenCalled();
    expect(err).toHaveLength(2);
    expect(err.every((l) => l.endsWith("\n"))).toBe(true);
    expect(JSON.parse(err[0]!)).toMatchObject({ level: "log", message: "hello", context: "Ctx" });
    expect(JSON.parse(err[1]!)).toMatchObject({ level: "error", message: "boom" });
  });
});

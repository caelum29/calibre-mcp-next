import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logging.js";

describe("logger", () => {
  it("writes one JSON object per line", () => {
    const out: string[] = [];
    const log = createLogger((line) => out.push(line));
    log.info("hello", { a: 1 });
    log.error("boom");
    expect(out).toHaveLength(2);
    expect(out.every((l) => l.endsWith("\n"))).toBe(true);
    expect(JSON.parse(out[0]!)).toMatchObject({ lvl: "info", msg: "hello", meta: { a: 1 } });
    expect(JSON.parse(out[1]!)).not.toHaveProperty("meta");
  });
});

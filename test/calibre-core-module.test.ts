// The shared core binds the Book text ports (#20, ADR-0019): any Slice injects BookTextSource and
// DataDir by token. Nothing here touches the disk or a converter.
import { Test } from "@nestjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOK_TEXT_SOURCE, DATA_DIR, type BookTextSource, type DataDir } from "../src/app/ports.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function core() {
  return Test.createTestingModule({ imports: [CalibreCoreModule] }).compile();
}

describe("CalibreCoreModule", () => {
  it("binds DataDir to CALIBRE_MCP_DATA_DIR when it is set", async () => {
    vi.stubEnv("CALIBRE_MCP_DATA_DIR", "/srv/calibre-mcp-test");
    const dataDir = (await core()).get<DataDir>(DATA_DIR);
    expect(dataDir.root()).toBe("/srv/calibre-mcp-test");
  });

  it("binds a BookTextSource for the Read use-cases", async () => {
    const source = (await core()).get<BookTextSource>(BOOK_TEXT_SOURCE);
    expect(typeof source.bookText).toBe("function");
  });
});

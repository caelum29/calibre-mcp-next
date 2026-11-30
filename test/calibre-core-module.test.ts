// The shared core binds the Book text ports (#20, ADR-0019): any Slice injects BookTextSource and
// DataDir by token. Nothing here touches the disk or a converter.
import { Test } from "@nestjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJsonlLog } from "../src/adapters/log/jsonl-log.js";
import { BOOK_TEXT_SOURCE, type BookTextSource } from "../src/app/ports/book-text.js";
import { CONTENT_SERVER } from "../src/app/ports/content-server.js";
import { LIBRARY_RESOLVER, type LibraryResolver } from "../src/app/ports/library-resolver.js";
import { SERVER_LOG } from "../src/app/ports/log.js";
import { DATA_DIR, type DataDir } from "../src/app/ports/storage.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";
import { aLibrary } from "./fakes/builders.js";
import { FakeContentServer } from "./fakes/fake-content-server.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

// A silent Server log without a file sink: the process logger would write logs/ into the Data directory (#69).
const silentLog = createJsonlLog({
  write: () => undefined,
  now: () => new Date(0),
  pid: 1,
  home: "",
  logLevel: "error",
});

async function core() {
  return Test.createTestingModule({ imports: [CalibreCoreModule.forRoot()] })
    .overrideProvider(SERVER_LOG)
    .useValue(silentLog)
    .compile();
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

  it("exports a LibraryResolver over the Content Server, so the Write Slice can inject it too (#193)", async () => {
    const work = aLibrary({ id: "Work", name: "Work" });
    const server = new FakeContentServer({ info: { libraries: [work], defaultLibraryId: work.id } });
    // A provider outside the core injects the token: only an exported token resolves here.
    const SLICE = Symbol("slice");
    const moduleRef = await Test.createTestingModule({
      imports: [CalibreCoreModule.forRoot()],
      providers: [
        { provide: SLICE, useFactory: (libraries: LibraryResolver) => libraries, inject: [LIBRARY_RESOLVER] },
      ],
    })
      .overrideProvider(SERVER_LOG)
      .useValue(silentLog)
      .overrideProvider(CONTENT_SERVER)
      .useValue(server)
      .compile();
    const libraries = moduleRef.get<LibraryResolver>(SLICE);
    expect(await libraries.resolve({ purpose: "write" })).toEqual({ ok: true, value: "Work" });
  });
});

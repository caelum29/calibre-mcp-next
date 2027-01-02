// The shared core binds the Book text ports (#20, ADR-0019): any Slice injects BookTextSource and
// DataDir by token. Nothing here touches the real Data directory or a converter.
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { createJsonlLog } from "../src/adapters/log/jsonl-log.js";
import { BOOK_TEXT_SOURCE, type BookTextSource } from "../src/app/ports/book-text.js";
import { CONTENT_SERVER } from "../src/app/ports/content-server.js";
import { FIGURE_INVENTORY_SOURCE, type FigureInventorySource } from "../src/app/ports/figure-inventory.js";
import { LIBRARY_RESOLVER, type LibraryResolver } from "../src/app/ports/library-resolver.js";
import { SERVER_LOG, type ServerLog } from "../src/app/ports/log.js";
import { CLOCK, SIGNER, type Clock, type Signer } from "../src/app/ports/runtime.js";
import { DATA_DIR, type DataDir } from "../src/app/ports/storage.js";
import { CalibreCoreModule } from "../src/calibre-core.module.js";
import { aLibrary } from "./fakes/builders.js";
import { aLoadedRuntime } from "./helpers.js";
import { FakeContentServer } from "./fakes/fake-content-server.js";

// A silent Server log without a file sink: the process logger would write logs/ into the Data directory (#69).
const silentLog = createJsonlLog({
  write: () => undefined,
  now: () => new Date(0),
  pid: 1,
  home: "",
  logLevel: "error",
});

async function core(runtime = aLoadedRuntime({ log: silentLog })) {
  return Test.createTestingModule({ imports: [CalibreCoreModule.forRoot(runtime)] }).compile();
}

describe("CalibreCoreModule", () => {
  // one logger, DataDir and Signer per process: the core binds the very objects main.ts was handed (#596)
  it("binds the Server log, the DataDir and the Signer it is given", async () => {
    const runtime = aLoadedRuntime({ log: silentLog, dataDir: { root: () => "/srv/calibre-mcp-test" } });
    const app = await core(runtime);
    expect(app.get<ServerLog>(SERVER_LOG)).toBe(runtime.log);
    expect(app.get<DataDir>(DATA_DIR)).toBe(runtime.dataDir);
    expect(app.get<Signer>(SIGNER)).toBe(runtime.signer);
  });

  it("binds the system Clock (#34)", async () => {
    const before = Date.now();
    const now = (await core()).get<Clock>(CLOCK).now();
    expect(now >= before && now <= Date.now()).toBe(true);
  });

  it("binds a BookTextSource for the Read use-cases", async () => {
    const source = (await core()).get<BookTextSource>(BOOK_TEXT_SOURCE);
    expect(typeof source.bookText).toBe("function");
  });

  it("exports the Figure inventory for the Slices that name Figures (#965)", async () => {
    const SLICE = Symbol("slice");
    const moduleRef = await Test.createTestingModule({
      imports: [CalibreCoreModule.forRoot(aLoadedRuntime({ log: silentLog }))],
      providers: [
        {
          provide: SLICE,
          useFactory: (figures: FigureInventorySource) => figures,
          inject: [FIGURE_INVENTORY_SOURCE],
        },
      ],
    })
      .overrideProvider(CONTENT_SERVER)
      .useValue(new FakeContentServer())
      .compile();
    const figures = moduleRef.get<FigureInventorySource>(SLICE);
    expect(await figures.figures({ libraryId: "Work", bookId: 1 })).toMatchObject({ ok: false });
  });

  it("exports a LibraryResolver over the Content Server, so the Write Slice can inject it too (#193)", async () => {
    const work = aLibrary({ id: "Work", name: "Work" });
    const server = new FakeContentServer({ info: { libraries: [work], defaultLibraryId: work.id } });
    // A provider outside the core injects the token: only an exported token resolves here.
    const SLICE = Symbol("slice");
    const moduleRef = await Test.createTestingModule({
      imports: [CalibreCoreModule.forRoot(aLoadedRuntime({ log: silentLog }))],
      providers: [
        { provide: SLICE, useFactory: (libraries: LibraryResolver) => libraries, inject: [LIBRARY_RESOLVER] },
      ],
    })
      .overrideProvider(CONTENT_SERVER)
      .useValue(server)
      .compile();
    const libraries = moduleRef.get<LibraryResolver>(SLICE);
    expect(await libraries.resolve({ purpose: "write" })).toEqual({ ok: true, value: "Work" });
  });
});

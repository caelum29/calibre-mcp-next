// The Library capability of the Content Server adapter against the replay server (ADR-0015, ADR-0046).
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { replay, settings } from "./replay-adapter.js";

describe("libraryInfo, anonymous", () => {
  it("reads the Test library and the Calibre version from the Server header", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: true,
      value: {
        libraries: [{ id: "test-library", name: "test-library" }],
        defaultLibraryId: "test-library",
        calibreVersion: { text: "9.20.0", major: 9, minor: 20, patch: 0 },
        authScheme: "none",
      },
    });
    expect(server.requests.map((r) => r.authorization)).toEqual([undefined]);
  });

  it("returns login_required when the server answers 401 and no login is set", async () => {
    const server = await replay({ login: { scheme: "digest", username: "reader", password: "pw" } });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "login_required", retryable: false, url: server.url } });
  });
});

describe("ftsEnabled", () => {
  it("reads fts_enabled for a Library from the recorded interface data", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).ftsEnabled("test-library")).toEqual({
      ok: true,
      value: true,
    });
  });

  it("calls a Library the server does not know bad_response", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).ftsEnabled("nolib");
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });
});

describe("bookCount", () => {
  it("asks for a search with zero results and reads its total", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).bookCount("test-library")).toEqual({ ok: true, value: 18 });
    expect(server.requests.map((r) => r.target)).toEqual(["/ajax/search/test-library?num=0"]);
  });

  it.each(['{"total_num": "8"}', '{"total_num": -1}', "[]"])(
    "calls a total it cannot read bad_response: %s",
    async (body) => {
      const server = await replay({ intercept: () => ({ body }) });
      const result = await createContentServer(settings(server.url)).bookCount("test-library");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );
});

// #223: a read sent as POST (ADR-0025), on the read path; every failure folds into `unknown`
describe("writeAccess", () => {
  it("sends one POST with no body to set_metadata at version 999 of the Library", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(server.requests.map(({ method, target, body }) => ({ method, target, size: body.length }))).toEqual([
      { method: "POST", target: "/cdb/cmd/set_metadata/999?library_id=test-library", size: 0 },
    ]);
  });

  it("answers a 500 with unknown, naming the status, and does not retry it", async () => {
    const server = await replay({ intercept: () => ({ status: 500 }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "unknown", reason: "HTTP 500" });
    expect(server.requests).toHaveLength(1);
  });

  it("answers a 404 without the version text with unknown", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "Not Found" }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "unknown", reason: "HTTP 404" });
  });

  it("answers a probe that never gets an answer with unknown, not a failure", async () => {
    const server = await replay({ intercept: () => ({ hold: true }) });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 20, maxRetries: 0 }));
    expect(await adapter.writeAccess("test-library")).toEqual({ access: "unknown", reason: "the probe timed out" });
  });

  it("shortens a long refusal to Calibre's first 300 characters", async () => {
    const server = await replay({ intercept: () => ({ status: 403, body: ` ${"x".repeat(400)} ` }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "refused", reason: "x".repeat(300) });
  });
});

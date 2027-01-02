// The limits of a Format download (#959, ADR-0063), the adapter over the replay server on the manual clock: an
// attempt ends after 10 s without a byte, the caller's end ends them all, a download still receiving then says so,
// and a cancelled call stops before, during and between the attempts. Hand-made answers (ADR-0015 exception): a
// recording has no pace.
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { DownloadLimits, ContentServerSettings } from "../../../src/app/ports/content-server.js";
import { FakeServerLog } from "../../fakes/fake-server-log.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import type { Canned } from "../../fakes/replay-server.js";
import { replay, settings } from "./replay-adapter.js";

const PDF_3 = { libraryId: "test-library", bookId: 3, format: "pdf" };
const START = 1_000_000;
/** The limits a real server runs with; the total is for every other read. */
const REAL = { requestTimeoutMs: 10_000, totalDeadlineMs: 25_000 };

/** A body of these chunks, with `gapMs` between one arriving and the next being sent. */
async function* paced(clock: ManualClock, chunks: Iterable<string>, gapMs: number): AsyncGenerator<string> {
  let first = true;
  for (const chunk of chunks) {
    if (!first) {
      await clock.untilRead();
      clock.advance(gapMs);
    }
    first = false;
    yield chunk;
  }
}

/** A second chunk that comes too late when the gap is the whole stall. */
const LATE = ["%PDF", " too late"];

/** Chunks without an end. */
function* endless(): Generator<string> {
  for (;;) yield "more ";
}

/** An answer that never comes, while `ms` pass. */
const silentFor =
  (ms: number) =>
  (clock: ManualClock): Canned => {
    clock.advance(ms);
    return { hold: true };
  };

/** One download of Book 3's PDF, Calibre answering each attempt with `answer`. */
async function download(
  answer: (clock: ManualClock, attempt: number) => Canned,
  { limits = {}, over = {}, clock = new ManualClock() }: DownloadOptions = {},
) {
  const log = new FakeServerLog();
  const server = await replay({ intercept: (_t, attempt) => answer(clock, attempt) });
  const adapter = createContentServer(settings(server.url, { ...REAL, ...over }), log, clock);
  const result = await adapter.formatFile(PDF_3, { endsAt: undefined, ...limits });
  return { result, server, log, tookMs: clock.now() - START };
}

interface DownloadOptions {
  limits?: Partial<DownloadLimits>;
  over?: Partial<ContentServerSettings>;
  clock?: ManualClock;
}

const bytesOf = (text: string) => ({ ok: true, value: new Uint8Array(Buffer.from(text)) });
const aborted = { ok: false, error: { code: "conversion_aborted", retryable: true, format: "pdf" } };

describe("a Format download, its stall", () => {
  it("succeeds while bytes keep coming, for longer than one request may take", async () => {
    const { result, tookMs } = await download((clock) => ({ chunks: paced(clock, ["%PDF", "-1.4", "\nend"], 9000) }), {
      limits: { endsAt: START + 45_000 },
    });
    expect(result).toEqual(bytesOf("%PDF-1.4\nend"));
    expect(tookMs).toBe(18_000);
  });

  it("has no total of its own when the caller gives no end", async () => {
    const chunks = Array.from({ length: 30 }, (_, i) => `chunk ${i};`);
    const { result, server, tookMs } = await download((clock) => ({ chunks: paced(clock, chunks, 9000) }));
    expect(result).toEqual(bytesOf(chunks.join("")));
    expect(server.requests).toHaveLength(1);
    expect(tookMs).toBe(261_000);
  });

  it("ends an attempt after 10 s without a byte and starts the file again", async () => {
    const { result, server, log } = await download(
      (clock, attempt) => (attempt === 1 ? { chunks: paced(clock, LATE, 10_000) } : { body: "%PDF whole" }),
      { limits: { endsAt: START + 25_000 } },
    );
    expect(result).toEqual(bytesOf("%PDF whole"));
    expect(server.requests).toHaveLength(2);
    expect(log.retries).toEqual([
      { attempt: 1, retryable: true, path: "/get/PDF/3/test-library", libraryId: "test-library" },
    ]);
  });

  it("gives up after the configured retries, as a Content Server that did not answer", async () => {
    const { result, server, log } = await download((clock) => ({ chunks: paced(clock, LATE, 10_000) }));
    expect(result).toStrictEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 3 },
    });
    expect(server.requests).toHaveLength(3);
    expect(log.gaveUps).toHaveLength(1);
  });

  it("is retried by the number of retries alone when the caller gives no end", async () => {
    const { server } = await download(() => ({ status: 503 }), { over: { retryBaseDelayMs: 20_000, maxRetries: 3 } });
    expect(server.requests).toHaveLength(4);
  });
});

describe("a Format download, its total", () => {
  it("ends a download at the caller's moment and says that bytes were still coming", async () => {
    const { result, server, log } = await download((clock) => ({ chunks: paced(clock, endless(), 9000) }), {
      limits: { endsAt: START + 45_000 },
    });
    expect(result).toStrictEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1, stillReceiving: true },
    });
    expect(server.requests).toHaveLength(1);
    expect(log.gaveUps).toHaveLength(1);
  });

  it("is not called still receiving when no byte came", async () => {
    const { result, server } = await download(silentFor(5000), { limits: { endsAt: START + 5000 } });
    expect(result).toStrictEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
  });

  it("counts the attempts before, so the last one gets only what is left", async () => {
    const { result, server, tookMs } = await download(silentFor(10_000), {
      limits: { endsAt: START + 15_000 },
      over: { maxRetries: 5 },
    });
    expect(result).toMatchObject({ ok: false, error: { code: "timeout", attempts: 2 } });
    expect(server.requests).toHaveLength(2);
    // 10 s, a backoff of 1 ms, and the 10 s the test lets pass in the attempt cut at 15 s
    expect(tookMs).toBe(20_001);
  });
});

describe("a Format download, cancelled", () => {
  it("sends nothing for a call that is already cancelled", async () => {
    const { result, server } = await download(() => ({ body: "%PDF" }), { limits: { signal: AbortSignal.abort() } });
    expect(result).toEqual(aborted);
    expect(server.requests).toEqual([]);
  });

  it("stops while Calibre has not answered, with no retry and no line in the Server log", async () => {
    const call = new AbortController();
    const cancel = (): Canned => {
      call.abort();
      return { hold: true };
    };
    const { result, server, log } = await download(cancel, { limits: { signal: call.signal } });
    expect(result).toEqual(aborted);
    expect(server.requests).toHaveLength(1);
    expect([log.retries, log.gaveUps]).toEqual([[], []]);
  });

  it("stops in the middle of the file", async () => {
    const call = new AbortController();
    async function* cancelledHalfWay(clock: ManualClock) {
      yield "%PDF";
      await clock.untilRead();
      call.abort();
      // the file never ends: only the cancel stops the download
      await new Promise<never>(() => {});
    }
    const { result, log } = await download((clock) => ({ chunks: cancelledHalfWay(clock) }), {
      limits: { signal: call.signal },
    });
    expect(result).toEqual(aborted);
    expect([log.retries, log.gaveUps]).toEqual([[], []]);
  });

  it("stops in the wait before a retry and starts no other attempt", async () => {
    const call = new AbortController();
    const clock = new ManualClock();
    clock.duringSleep = () => call.abort();
    const { result, server, log } = await download(() => ({ status: 503 }), { clock, limits: { signal: call.signal } });
    expect(result).toEqual(aborted);
    expect(server.requests).toHaveLength(1);
    expect(log.gaveUps).toEqual([]);
  });
});

/** Never resolves: only a cancel or a limit ends what waits for it. */
const forever = () => new Promise<never>(() => {});

/**
 * Three chunks of which at least the first is read by the time this goes on. Each wait proves one more read of the
 * clock after the last advance: the request's start, the headers, the first chunk.
 */
async function* aFewBytes(clock: ManualClock): AsyncGenerator<string> {
  yield* paced(clock, ["%PDF", "-1", ".4"], 1);
  await clock.untilRead();
}

/** A few bytes, then none while `ms` pass. */
async function* thenSilence(clock: ManualClock, ms: number): AsyncGenerator<string> {
  yield* aFewBytes(clock);
  clock.advance(ms);
  await forever();
}

// Added after the review of #959: what the tests above leave open about bytes that did arrive.
describe("a Format download, bytes before the cut", () => {
  it("counts the stall from the last byte, and a file that stalled is not one still being received", async () => {
    const { result, server } = await download((clock) => ({ chunks: thenSilence(clock, 10_000) }), {
      over: { maxRetries: 0 },
      limits: { endsAt: START + 45_000 },
    });
    expect(result).toStrictEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
  });

  it("calls a file still being received when its total ends less than a stall after its last byte", async () => {
    const { result } = await download((clock) => ({ chunks: thenSilence(clock, 6000) }), {
      limits: { endsAt: START + 5000 },
    });
    expect(result).toMatchObject({ ok: false, error: { code: "timeout", stillReceiving: true } });
  });

  it("gives the last attempt only the time that is left", async () => {
    const clock = new ManualClock();
    await download(silentFor(10_000), { clock, limits: { endsAt: START + 15_000 }, over: { maxRetries: 5 } });
    // 10 s of the stall, then 15 s less those 10 s and a backoff of 1 ms
    expect(clock.requested).toEqual([10_000, 4999]);
  });

  it("stops a cancelled call after bytes arrived", async () => {
    const call = new AbortController();
    async function* cancelledLater(clock: ManualClock): AsyncGenerator<string> {
      yield* aFewBytes(clock);
      call.abort();
      await forever();
    }
    const { result, server } = await download((clock) => ({ chunks: cancelledLater(clock) }), {
      limits: { signal: call.signal },
    });
    expect(result).toEqual(aborted);
    expect(server.requests).toHaveLength(1);
  });

  it("writes no line for a retry that the cancel kept from starting", async () => {
    const call = new AbortController();
    const clock = new ManualClock();
    clock.duringSleep = () => call.abort();
    const { log } = await download(() => ({ status: 503 }), { clock, limits: { signal: call.signal } });
    expect([log.retries, log.gaveUps]).toEqual([[], []]);
  });
});

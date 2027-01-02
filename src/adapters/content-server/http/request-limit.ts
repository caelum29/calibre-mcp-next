// What ends one round trip of the transport, and how its body is read under that limit: a whole request within its
// timeout, or a Format download for as long as bytes keep coming (ADR-0063).
import type { DownloadLimits } from "../../../app/ports/content-server.js";
import type { Clock } from "./clock.js";

/** The limit of one round trip, made when it starts. */
export interface RequestLimit {
  /** Aborts the request; with a `TimeoutError` when its time is up. */
  signal: AbortSignal;
  readBody(response: Response): Promise<Uint8Array>;
  /** Whether the total of a download cut it off while bytes were still coming. */
  stillReceiving(): boolean;
}

/** A request and its whole body, until `signal` aborts. */
export const wholeRequest = (signal: AbortSignal): RequestLimit => ({
  signal,
  readBody: async (response) => new Uint8Array(await response.arrayBuffer()),
  stillReceiving: () => false,
});

/** A download that ends after `stallMs` without a byte, at `endsAt`, or when the call is cancelled. */
export function downloadLimit(
  clock: Clock,
  { stallMs, endsAt = Number.POSITIVE_INFINITY, signal }: DownloadLimits & { stallMs: number },
): RequestLimit {
  const ended = new AbortController();
  let lastByteAt = clock.now();
  let received = false;
  let cutWhileReceiving = false;
  // One timer at a time, set again when bytes came meanwhile: a timer per chunk would be thousands for a large file.
  const watch = (): void => {
    const timer = clock.timeout(Math.max(1, Math.min(lastByteAt + stallMs, endsAt) - clock.now()));
    const check = (): void => {
      const now = clock.now();
      const stalled = now >= lastByteAt + stallMs;
      if (!stalled && now < endsAt) {
        watch();
        return;
      }
      cutWhileReceiving = received && !stalled;
      ended.abort(timer.reason);
    };
    timer.addEventListener("abort", check, { once: true });
  };
  watch();
  return {
    signal: signal ? AbortSignal.any([ended.signal, signal]) : ended.signal,
    async readBody(response) {
      // the headers are bytes too
      lastByteAt = clock.now();
      const chunks: Uint8Array[] = [];
      // typed here: a Response's chunks are `any`
      const body: AsyncIterable<Uint8Array> | Uint8Array[] = response.body ?? [];
      for await (const chunk of body) {
        lastByteAt = clock.now();
        received = true;
        chunks.push(chunk);
      }
      return joined(chunks);
    },
    stillReceiving: () => cutWhileReceiving,
  };
}

function joined(chunks: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

// The wire tap's stream wrapping (#72): bytes pass through both streams unchanged, however they are
// chunked, and the watcher sees each newline-delimited frame once, without its newline.
import { PassThrough, type Readable } from "node:stream";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { tapStdio } from "../../../src/adapters/log/wire-tap.js";

function lines() {
  const client: string[] = [];
  const server: string[] = [];
  return {
    client,
    server,
    watcher: { fromClient: (l: string) => void client.push(l), fromServer: (l: string) => void server.push(l) },
  };
}

function drain(stream: Readable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

/** Feed `chunks` through the tapped stdin and the tapped stdout; return what came out of each. */
async function pass(chunks: Buffer[]) {
  const seen = lines();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const tapped = tapStdio({ stdin, stdout }, seen.watcher);
  const inOut = drain(tapped.stdin);
  const outOut = drain(stdout);
  for (const c of chunks) {
    stdin.write(c);
    tapped.stdout.write(c);
  }
  stdin.end();
  tapped.stdout.end();
  return { fromStdin: await inOut, fromStdout: await outOut, ...seen };
}

const frame = (id: number): string => `{"jsonrpc":"2.0","id":${id},"method":"ping","params":{"text":"é ✓ \\u2028"}}`;

describe("tapStdio", () => {
  it("passes a frame split across chunks and two frames in one chunk unchanged, seeing each frame once", async () => {
    const text = `${frame(1)}\n${frame(2)}\n${frame(3)}\n`;
    const bytes = Buffer.from(text);
    const cut = [10, 70 + Buffer.byteLength(frame(2))];
    const chunks = [bytes.subarray(0, cut[0]), bytes.subarray(cut[0], cut[1]), bytes.subarray(cut[1])];
    const r = await pass(chunks);
    expect([r.fromStdin.equals(bytes), r.fromStdout.equals(bytes)]).toEqual([true, true]);
    expect([r.client, r.server]).toEqual([
      [frame(1), frame(2), frame(3)],
      [frame(1), frame(2), frame(3)],
    ]);
  });

  it("keeps every byte and every frame however the stream is chunked, multi-byte characters included", async () => {
    const text = `${frame(1)}\n${frame(2)}\r\n\n${frame(3)}\n`;
    const bytes = Buffer.from(text);
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 1, max: bytes.length - 1 }), { maxLength: 12 }),
        async (cuts) => {
          const at = [0, ...cuts.toSorted((a, b) => a - b), bytes.length];
          const chunks = at.slice(1).map((end, i) => bytes.subarray(at[i], end));
          const r = await pass(chunks);
          expect(r.fromStdin.equals(bytes) && r.fromStdout.equals(bytes)).toBe(true);
          expect(r.client).toEqual([frame(1), frame(2), frame(3)]);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("keeps passing bytes when the watcher throws", async () => {
    const stdin = new PassThrough();
    const tapped = tapStdio(
      { stdin, stdout: new PassThrough() },
      {
        fromClient: () => {
          throw new Error("bug");
        },
        fromServer: () => undefined,
      },
    );
    const out = drain(tapped.stdin);
    stdin.end(`${frame(1)}\n`);
    expect((await out).toString()).toBe(`${frame(1)}\n`);
  });

  it("passes a frame over the watch limit unchanged without watching it, and watches the next one", async () => {
    const seen = lines();
    const stdin = new PassThrough();
    const tapped = tapStdio({ stdin, stdout: new PassThrough() }, seen.watcher, { maxFrameChars: 50 });
    const out = drain(tapped.stdin);
    const big = `{"jsonrpc":"2.0","id":9,"method":"x","params":{"t":"${"y".repeat(100)}"}}`;
    stdin.write(big.slice(0, 60));
    stdin.end(`${big.slice(60)}\n${frame(1)}\n`);
    expect((await out).toString()).toBe(`${big}\n${frame(1)}\n`);
    expect(seen.client).toEqual([frame(1)]);
  });

  it("hands an error of the source stdin on to the stream the server reads", async () => {
    const stdin = new PassThrough();
    const tapped = tapStdio({ stdin, stdout: new PassThrough() }, lines().watcher);
    const failed = new Promise<Error>((resolve) => {
      tapped.stdin.once("error", resolve);
    });
    stdin.destroy(new Error("pipe broke"));
    expect((await failed).message).toBe("pipe broke");
  });
});

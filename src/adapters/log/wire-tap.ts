// The wire tap (ADR-0020): wraps the stdin and stdout streams the process entry gives McpStdioServer,
// passing every byte unchanged and handing each newline-delimited frame to a watcher. One adapter, so
// #64 can delete it once @nestjs/mcp lets us observe the SDK's rejections.
import { StringDecoder } from "node:string_decoder";
import { Transform, type Readable, type Writable } from "node:stream";
import type { WireWatcher } from "../../domain/diagnosis/wire-frames.js";

/** What sees the frames; it never changes them. */
export type FrameWatcher = Pick<WireWatcher, "fromClient" | "fromServer">;

/** The two streams McpStdioServer.listen() takes. */
export interface StdioStreams {
  stdin: Readable;
  stdout: Writable;
}

// A frame longer than this is not watched (a Book's text can be large); its bytes still pass.
const MAX_FRAME_CHARS = 16 * 1024 * 1024;

/** How the tap watches; tests lower the frame limit. */
export interface TapOptions {
  maxFrameChars?: number;
}

/** Wrap `streams` so `watcher` sees every frame; the bytes passed on are the bytes received. */
export function tapStdio(streams: StdioStreams, watcher: FrameWatcher, options: TapOptions = {}): StdioStreams {
  const max = options.maxFrameChars ?? MAX_FRAME_CHARS;
  const stdin = streams.stdin.pipe(watching((line) => watcher.fromClient(line), max));
  // pipe() does not pass a source error on: forward it, so the server sees its stdin fail as before.
  streams.stdin.once("error", (error) => stdin.destroy(error));
  const stdout = watching((line) => watcher.fromServer(line), max);
  // pipe() never ends process.stdout itself, so the entry's stdout stays open as before.
  stdout.pipe(streams.stdout);
  return { stdin, stdout };
}

// Watching must never touch the stream: a watcher bug costs one observation, never a frame.
function safely(watch: () => void): void {
  try {
    watch();
  } catch {
    // dropped on purpose: the bytes have already been handed on unchanged
  }
}

// Hands each chunk on untouched, then splits a decoded copy into frames for the watcher.
function watching(onFrame: (line: string) => void, maxFrameChars: number): Transform {
  const decoder = new StringDecoder("utf8");
  let partial = "";
  let skipping = false;
  const feed = (text: string): void => {
    let rest = text;
    for (let nl = rest.indexOf("\n"); nl !== -1; nl = rest.indexOf("\n")) {
      const line = (partial + rest.slice(0, nl)).replace(/\r$/, "");
      rest = rest.slice(nl + 1);
      partial = "";
      if (!skipping && line.trim() !== "") safely(() => onFrame(line));
      skipping = false;
    }
    partial += rest;
    if (partial.length > maxFrameChars) {
      partial = "";
      skipping = true;
    }
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      safely(() => feed(decoder.write(chunk)));
      done(null, chunk);
    },
  });
}

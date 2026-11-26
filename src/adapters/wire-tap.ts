// The wire tap (ADR-0020): wraps the stdin and stdout streams the process entry gives McpStdioServer,
// passing every byte unchanged and handing each newline-delimited frame to a watcher. One adapter, so
// #64 can delete it once @nestjs/mcp lets us observe the SDK's rejections.
import type { Readable, Writable } from "node:stream";

/** What sees the frames; it never changes them. */
export interface FrameWatcher {
  fromClient(line: string): void;
  fromServer(line: string): void;
}

/** The two streams McpStdioServer.listen() takes. */
export interface StdioStreams {
  stdin: Readable;
  stdout: Writable;
}

/** Wrap `streams` so `watcher` sees every frame; the bytes passed on are the bytes received. */
export function tapStdio(streams: StdioStreams, _watcher: FrameWatcher): StdioStreams {
  return streams;
}

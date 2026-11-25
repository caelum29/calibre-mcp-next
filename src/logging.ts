// Logger. stdout carries the JSON-RPC stream on stdio, so every log line goes to stderr, one
// JSON object per line. oxlint's no-console rule keeps stray console.log out of src/.
type Level = "info" | "error";

/** Flat fields attached to a log line. */
export type LogMeta = Readonly<Record<string, string | number | boolean | null>>;

export interface Logger {
  info(msg: string, meta?: LogMeta): void;
  error(msg: string, meta?: LogMeta): void;
}

export function createLogger(write: (line: string) => void = (line) => process.stderr.write(line)): Logger {
  const emit = (lvl: Level, msg: string, meta?: LogMeta): void => {
    write(`${JSON.stringify({ ts: new Date().toISOString(), lvl, msg, ...(meta && { meta }) })}\n`);
  };
  return {
    info: (msg, meta) => emit("info", msg, meta),
    error: (msg, meta) => emit("error", msg, meta),
  };
}

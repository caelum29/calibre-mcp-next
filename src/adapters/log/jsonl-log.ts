// JSON-lines log adapter (ADR-0020): every line the server writes goes to stderr as one Server log
// record, prefixed `[calibre-mcp] ` so it can be found in Claude Desktop's host log, which mixes every
// MCP server. main.ts installs it as Nest's logger, so Nest's own lines and `new Logger(context)`
// lines share the record. It is also the ServerLog port: a tool call's scope puts `tool` and `call`
// on every line written during the call. stdout stays the JSON-RPC stream.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import type { ServerLog } from "../../app/ports/log.js";
import { createDataDir } from "../storage/data-dir.js";
import { openLogFile, type LogFile } from "./log-file.js";
import {
  formatRecord,
  levelEnabled,
  parseLevel,
  redactHome,
  STRING_MAX,
  type LogLevel,
  type LogRecord,
} from "../../domain/diagnosis/log-record.js";
import type { ContentServerRetry } from "../../domain/content-server/content-server-retry.js";
import { createProcessRecord } from "../../domain/diagnosis/process-record.js";
import { toolCallLevel, type ToolCallRecord } from "../../domain/diagnosis/tool-call.js";

const PREFIX = "[calibre-mcp] ";
// ConsoleLogger's own test for "this string argument is a stack trace".
const STACK_FORMAT = /^(.)+\n\s+at .+:\d+:\d+/;

type NestMethod = (message: unknown, ...params: unknown[]) => void;

/** The logger Nest calls: the methods of its LoggerService, structurally (adapters stay free of Nest). */
export interface JsonlLog {
  log: NestMethod;
  error: NestMethod;
  warn: NestMethod;
  debug: NestMethod;
  verbose: NestMethod;
  fatal: NestMethod;
}

/** What the adapter writes with: injected so tests own stderr and the clock. */
export interface JsonlLogDeps {
  /** Receives one finished line, newline included. */
  write: (line: string) => void;
  now: () => Date;
  pid: number;
  /** Written as `~` wherever it appears. */
  home: string;
  /** Raw CALIBRE_MCP_LOG_LEVEL; anything unknown reads as info. */
  logLevel: string | undefined;
  /** Directory of the daily log file; stderr only without it. */
  logDir?: string | undefined;
}

/** The `msg` of each ServerLog method that writes a line; the README lists them (ADR-0020). */
export const SERVER_LOG_EVENTS = {
  toolCallEnded: "tool call",
  contentServerRetry: "cs retry",
  contentServerGaveUp: "cs gave up",
  unknownDatatype: "unknown datatype",
  argumentsRejected: "arguments rejected",
  resultRejected: "result rejected",
  unknownTool: "unknown tool",
  indexRunStarted: "index run started",
  indexRunEnded: "index run ended",
  indexBookFailed: "index book failed",
} as const satisfies Record<Exclude<keyof ServerLog, "withCall" | "snapshot">, string>;

// One sink per directory per process: two adapters on one directory (tests build several) share it,
// and a broken directory must cost one warning, not one per instance.
const logFiles = new Map<string, LogFile>();

interface CallScope {
  tool: string;
  call: string;
}

// Module-wide, not per instance: every adapter of the process must see the call in progress.
const callScope = new AsyncLocalStorage<CallScope>();

interface LogEvent {
  lvl: LogLevel;
  msg: string;
  client?: string | undefined;
  meta: object | undefined;
}

/** Build the adapter over injected I/O. */
export function createJsonlLog(deps: JsonlLogDeps): JsonlLog & ServerLog {
  const min = parseLevel(deps.logLevel);
  const started = deps.now().getTime();
  let file: LogFile | undefined;
  const processRecord = createProcessRecord(deps.now);
  const write = ({ lvl, msg, client, meta }: LogEvent, always = false): void => {
    if (!always && !levelEnabled(lvl, min)) return;
    const at = deps.now();
    const scope = callScope.getStore();
    const rec: LogRecord = { ts: at.toISOString(), lvl, msg, pid: deps.pid, ...scope, meta };
    if (client !== undefined) rec.client = client;
    const line = `${formatRecord(rec, deps.home)}\n`;
    deps.write(`${PREFIX}${line}`);
    file?.append(line, at);
  };
  if (deps.logDir !== undefined) {
    const facts = { events: Object.values(SERVER_LOG_EVENTS), stringMax: STRING_MAX };
    const dir = deps.logDir;
    file = logFiles.get(dir);
    if (file === undefined) {
      file = openLogFile(dir, facts, (err) =>
        // Past the level filter: losing the file must never go unnoticed.
        write({ lvl: "warn", msg: "log file sink disabled", meta: { dir, err } }, true),
      );
      logFiles.set(dir, file);
    }
  }
  // Counted even when the level filters the line out: Recent errors reads the counts, not the lines.
  const retryEvent = (kind: "retry" | "gaveUp", event: ContentServerRetry): void => {
    if (kind === "retry") processRecord.contentServerRetry();
    else processRecord.contentServerGaveUp();
    write(
      kind === "retry"
        ? { lvl: "warn", msg: SERVER_LOG_EVENTS.contentServerRetry, meta: event }
        : { lvl: "error", msg: SERVER_LOG_EVENTS.contentServerGaveUp, meta: event },
    );
  };
  const emit =
    (lvl: LogLevel, withStack = false): NestMethod =>
    (message, ...params) => {
      write({ lvl, ...nestLine(message, params, withStack) });
    };
  return {
    // A short random id: unique enough to join one call's lines within a day's file.
    withCall: (tool, fn) => callScope.run({ tool, call: randomBytes(4).toString("hex") }, fn),
    toolCallEnded: (record: ToolCallRecord) => {
      const { client, ...meta } = record;
      processRecord.toolCallEnded(callScope.getStore()?.tool, record);
      write({ lvl: toolCallLevel(record), msg: SERVER_LOG_EVENTS.toolCallEnded, client, meta });
    },
    contentServerRetry: (event) => retryEvent("retry", event),
    contentServerGaveUp: (event) => retryEvent("gaveUp", event),
    // The column reads as text meanwhile; a server that knows the datatype shows it better.
    unknownDatatype: (event) => write({ lvl: "warn", msg: SERVER_LOG_EVENTS.unknownDatatype, meta: event }),
    // The SDK refused the call before Nest saw it: the model sent a shape the schema does not take.
    argumentsRejected: (event) => write({ lvl: "warn", msg: SERVER_LOG_EVENTS.argumentsRejected, meta: event }),
    // Our structuredContent broke our own output schema: a bug, so a Server fault in Recent errors.
    resultRejected: (event) => {
      write({ lvl: "error", msg: SERVER_LOG_EVENTS.resultRejected, meta: event });
      processRecord.resultRejected(event);
    },
    unknownTool: (event) => write({ lvl: "warn", msg: SERVER_LOG_EVENTS.unknownTool, meta: event }),
    indexRunStarted: (event) => write({ lvl: "info", msg: SERVER_LOG_EVENTS.indexRunStarted, meta: event }),
    indexRunEnded: (event) => write({ lvl: "info", msg: SERVER_LOG_EVENTS.indexRunEnded, meta: event }),
    indexBookFailed: (event) => write({ lvl: "warn", msg: SERVER_LOG_EVENTS.indexBookFailed, meta: event }),
    snapshot: () => {
      const now = deps.now();
      return {
        pid: deps.pid,
        uptimeMs: now.getTime() - started,
        // The model reads this in calibre_status: the home directory is `~`, as in every log line.
        logFile: redactPath(file?.pathAt(now) ?? null, deps.home),
        ...processRecord.snapshot(),
      };
    },
    log: emit("info"),
    error: emit("error", true),
    warn: emit("warn"),
    debug: emit("debug"),
    verbose: emit("debug"),
    fatal: emit("error", true),
  };
}

/**
 * The process's own logger: stderr and the daily file under the Data directory's `logs/`, the wall
 * clock, and the level from the environment. Without `file`, stderr only and no `logs/` is made
 * (#991).
 */
export function processLog(env: NodeJS.ProcessEnv, { file = true } = {}): JsonlLog & ServerLog {
  return createJsonlLog({
    logDir: file ? path.join(createDataDir(env).root(), "logs") : undefined,
    write: (line) => void process.stderr.write(line),
    now: () => new Date(),
    pid: process.pid,
    home: homedir(),
    logLevel: env["CALIBRE_MCP_LOG_LEVEL"],
  });
}

/** What a Nest call carries besides its message; bounded by formatRecord on write. */
interface NestMeta {
  context?: string;
  stack?: string;
  params?: unknown[];
  err?: Error;
  value?: unknown;
}

interface NestLine {
  msg: string;
  meta: NestMeta | undefined;
}

/**
 * Read Nest's call convention: a trailing string is the context, and for error and fatal the
 * argument before it is the stack (or undefined), as ConsoleLogger reads them.
 */
function nestLine(message: unknown, params: readonly unknown[], withStack: boolean): NestLine {
  const rest = [...params];
  const meta: NestMeta = {};
  const last = rest.at(-1);
  if (typeof last === "string" && !(withStack && rest.length === 1 && STACK_FORMAT.test(last))) {
    meta.context = last;
    rest.pop();
  }
  const stack = rest.at(-1);
  if (
    withStack &&
    rest.length > 0 &&
    (stack === undefined || (typeof stack === "string" && STACK_FORMAT.test(stack)))
  ) {
    rest.pop();
    if (typeof stack === "string") meta.stack = stack;
  }
  if (rest.length > 0) meta.params = rest;
  const msg = messageText(message, meta);
  return { msg, meta: Object.keys(meta).length > 0 ? meta : undefined };
}

// A string message is the event text; anything else goes into meta so `msg` stays a string.
function messageText(message: unknown, meta: NestMeta): string {
  if (typeof message === "string") return message;
  if (message instanceof Error) {
    meta.err = message;
    return message.message;
  }
  meta.value = message;
  return "(value)";
}

function redactPath(file: string | null, home: string): string | null {
  return file === null ? null : redactHome(file, home);
}

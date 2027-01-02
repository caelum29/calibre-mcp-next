// The Server log port, implemented in src/adapters/log/ (ADR-0020), and ToolSchemas, which its argument
// summaries read; ToolSchemas is implemented by src/tools/pipeline/registry-tool-schemas.ts.
import type { ContentServerRetry } from "../../domain/content-server/content-server-retry.js";
import type { UnknownDatatype } from "../../domain/content-server/unknown-datatype.js";
import type { ServerSnapshot } from "../../domain/diagnosis/recent-errors.js";
import type { RejectionEvents } from "../../domain/diagnosis/sdk-rejections.js";
import type { ToolCallRecord } from "../../domain/diagnosis/tool-call.js";
import type { IndexBookFailed, IndexRunEnded, IndexRunStarted } from "../../domain/index-run/index-run-record.js";

/**
 * The Server log's events (ADR-0020): one method per event, never a free-form message, so the
 * `msg` an agent greps for stays stable. Written by the tool call interceptor, the Content Server adapter,
 * the SDK rejections extension and the command line; use-cases never write it.
 */
export interface ServerLog extends RejectionEvents {
  /** Run one tool call: every line written while `fn` runs carries `tool` and a fresh `call` id. */
  withCall<T>(tool: string, fn: () => Promise<T>): Promise<T>;
  /** The `tool call` line that closes the call in progress, at the level its outcome calls for. */
  toolCallEnded(record: ToolCallRecord): void;
  /** `cs retry`: a Content Server request failed and will be tried again. */
  contentServerRetry(event: ContentServerRetry): void;
  /** `cs gave up`: the attempts or the deadline ran out. */
  contentServerGaveUp(event: ContentServerRetry): void;
  /** `unknown datatype`: a custom column has a datatype Calibre did not have when this server was written (#430). */
  unknownDatatype(event: UnknownDatatype): void;
  /** `index run started`: a run over an Index knows its Books. */
  indexRunStarted(event: IndexRunStarted): void;
  /** `index run ended`, also when it was stopped. */
  indexRunEnded(event: IndexRunEnded): void;
  /** `index book failed`: a Book the run skipped. */
  indexBookFailed(event: IndexBookFailed): void;
  /** What calibre_status shows about this process: Recent errors, retries, log file, pid, uptime. */
  snapshot(): ServerSnapshot;
}

/** DI token for {@link ServerLog}. */
export const SERVER_LOG = Symbol("ServerLog");

/** What the declared tool schemas say, for summaries that must not guess (ADR-0020). */
export interface ToolSchemas {
  /** The parameters of `tool` whose values form a closed set; none for an unknown tool. */
  enumKeys(tool: string): ReadonlySet<string>;
}

/** DI token for {@link ToolSchemas}. */
export const TOOL_SCHEMAS = Symbol("ToolSchemas");

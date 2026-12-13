// What the process environment decides, built once and handed to AppModule.forRoot as values
// (ADR-0019, #596): only main.ts reads the environment, and nothing below it sees it.
import type { ConverterPaths } from "./adapters/converters/local-text-extractor.js";
import type { JsonlLog } from "./adapters/log/jsonl-log.js";
import type { ServerLog } from "./app/ports/log.js";
import type { Settings, Signer } from "./app/ports/runtime.js";
import type { DataDir } from "./app/ports/storage.js";

/** The values the composition root binds; the process has one of each. */
export interface LoadedRuntime {
  settings: Settings;
  log: JsonlLog & ServerLog;
  dataDir: DataDir;
  converters: ConverterPaths;
  signer: Signer;
}

/** Build the values from `env`; `logReady` gets the log before anything in `env` can be refused. */
export function loadRuntime(_env: NodeJS.ProcessEnv, _logReady?: (log: LoadedRuntime["log"]) => void): LoadedRuntime {
  throw new Error("not implemented");
}

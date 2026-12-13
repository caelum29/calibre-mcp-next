// What the process environment decides, built once and handed to AppModule.forRoot as values
// (ADR-0019, #596): only main.ts reads the environment, and the Nest modules get values, never `env`.
import { findConverters, type ConverterPaths } from "./adapters/converters/local-text-extractor.js";
import { processLog, type JsonlLog } from "./adapters/log/jsonl-log.js";
import { loadSettings } from "./adapters/runtime/env-settings.js";
import { createHmacSigner } from "./adapters/runtime/hmac-signer.js";
import { createDataDir } from "./adapters/storage/data-dir.js";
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
export function loadRuntime(env: NodeJS.ProcessEnv, logReady?: (log: LoadedRuntime["log"]) => void): LoadedRuntime {
  const log = processLog(env);
  logReady?.(log);
  const dataDir = createDataDir(env);
  return {
    settings: loadSettings(env),
    log,
    dataDir,
    converters: findConverters(env),
    signer: createHmacSigner({ env, dataDir }),
  };
}

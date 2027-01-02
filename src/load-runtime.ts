// What the process environment decides, built once and handed to the server and the command line as values
// (ADR-0019, #596): only main.ts reads the environment, and the Nest modules get values, never `env`.
import { findConverters, type ConverterPaths } from "./adapters/converters/local-text-extractor.js";
import { processLog, type JsonlLog } from "./adapters/log/jsonl-log.js";
import { loadSettings, textCacheBytes } from "./adapters/runtime/env-settings.js";
import { createHmacSigner } from "./adapters/runtime/hmac-signer.js";
import { DIST_ENTRY } from "./adapters/runtime/node-runtime.js";
import { createDataDir } from "./adapters/storage/data-dir.js";
import { createTransformersEmbedder } from "./adapters/models/transformers-embedder.js";
import { createModelFiles, modelsDirPath, namedModelsDir } from "./adapters/storage/model-files.js";
import type { Embedder } from "./app/ports/embedder.js";
import type { ServerLog } from "./app/ports/log.js";
import type { Settings, Signer } from "./app/ports/runtime.js";
import type { DataDir } from "./app/ports/storage.js";
import { wholeCommand, type CommandName } from "./domain/diagnosis/whole-command.js";

/** The values the composition root binds; the process has one of each. */
export interface LoadedRuntime {
  settings: Settings;
  log: JsonlLog & ServerLog;
  dataDir: DataDir;
  /** How big the Book text cache may grow (CALIBRE_MCP_TEXT_CACHE_MB); undefined = its default. */
  textCacheBytes?: number | undefined;
  converters: ConverterPaths;
  signer: Signer;
  /** Where the two search models lie (CALIBRE_MCP_MODELS_DIR, ADR-0067). */
  modelsDir: string;
  /** The model of the Index; its files are read when it is first needed. */
  embedder: Embedder;
  /** The whole command a text asks the user to run (ADR-0067). */
  command: (name: CommandName) => string;
}

/**
 * Build the values from `env`; `logReady` gets the log before anything in `env` can be refused.
 * `models download` with a models folder of its own keeps the log on stderr, so that it writes
 * nothing into the Data directory (#991); every other run keeps the log file (ADR-0020).
 */
export function loadRuntime(
  env: NodeJS.ProcessEnv,
  logReady?: (log: LoadedRuntime["log"]) => void,
  { downloadsModels = false } = {},
): LoadedRuntime {
  const log = processLog(env, { file: !downloadsModels || namedModelsDir(env) === undefined });
  logReady?.(log);
  const dataDir = createDataDir(env);
  const modelsDir = modelsDirPath(env, dataDir);
  return {
    settings: loadSettings(env),
    log,
    dataDir,
    textCacheBytes: textCacheBytes(env),
    converters: findConverters(env),
    signer: createHmacSigner({ env, dataDir }),
    modelsDir,
    embedder: createTransformersEmbedder({ files: createModelFiles(modelsDir) }),
    command: (name) => wholeCommand(DIST_ENTRY, name),
  };
}

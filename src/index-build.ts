// `index build` of the command line (ADR-0060): boots the core and the Semantic Slice without McpModule, writes the
// progress of one run on stderr and the run into the Server log, and ends on a signal without leaving a converter.
import { Module, type DynamicModule, type INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createIndexFiles, indexFolder } from "./adapters/index-store/index-files.js";
import { freeBytesAt } from "./adapters/storage/model-files.js";
import { ADVANCE_INDEX, type AdvanceIndex } from "./app/advance-index.js";
import { LIBRARY_RESOLVER, type LibraryResolver } from "./app/ports/library-resolver.js";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { describeSetting } from "./domain/diagnosis/command-setting.js";
import { parseBuildArgs, type BuildArgs } from "./domain/index-run/build-args.js";
import { indexBookFailed, indexRunEnded } from "./domain/index-run/index-run-record.js";
import {
  BUILD_FREE_BYTES,
  describeAgainAlone,
  describeLackOfRoom,
  describeRefusal,
  describeRefusedFlag,
  type BuildCommands,
  type IndexPlace,
  describeRun,
  describeRunEvent,
} from "./domain/index-run/index-run-text.js";
import type { IndexRunEvent } from "./domain/index-run/index-run.js";
import type { LoadedRuntime } from "./load-runtime.js";
import { SemanticModule } from "./semantic.module.js";

/** What the command talks to beside the runtime; a test replaces it. */
export interface BuildTerminal {
  write: (text: string) => void;
  /** Bytes free on the disk of a folder. */
  freeBytes?: (folder: string) => Promise<number>;
}

/** What a build needs, and no MCP server. */
@Module({})
class IndexBuildModule {
  static forRoot(runtime: LoadedRuntime): DynamicModule {
    return { module: IndexBuildModule, imports: [CalibreCoreModule.forRoot(runtime), SemanticModule] };
  }
}

/** The exit code a shell gives a process that the signal ended: 128 and its number. */
const SIGNAL_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

/** What the signals to this process ask for. */
interface StopSignals {
  signal: AbortSignal;
  /** The exit code of the first one, if any came. */
  exitCode(): number | undefined;
  ignore(): void;
}

/**
 * The first signal cancels the run, which ends after its current batch; the second ends the process at once. A signal
 * without a handler would end it past the "exit" handler that kills the converters.
 */
function listenForSignals(): StopSignals {
  const controller = new AbortController();
  let code: number | undefined;
  const handlers = Object.entries(SIGNAL_CODES).map(([name, exitCode]) => {
    const handler = (): void => {
      if (code !== undefined) process.exit(exitCode);
      code = exitCode;
      controller.abort();
    };
    process.on(name, handler);
    return () => process.off(name, handler);
  });
  return {
    signal: controller.signal,
    exitCode: () => code,
    ignore: () => {
      for (const off of handlers) off();
    },
  };
}

// A closed terminal takes no more lines, and the run must still free its claim. Never taken off again: the error of the
// last line may come after the run.
const ignoreWriteErrors = (): void => undefined;

/** Runs `index build` with what follows it, and answers the exit code: 0 when the run got to every Book. */
export async function runIndexBuild(
  args: readonly string[],
  runtime: LoadedRuntime,
  terminal: BuildTerminal,
): Promise<number> {
  const parsed = parseBuildArgs(args);
  if (parsed.ok) return withApp(runtime, (app, stop) => startBuild(app, parsed.value, { runtime, terminal, stop }));
  const { error } = parsed;
  if (error.reason !== "again_alone") {
    terminal.write(describeRefusedFlag(error));
    return 1;
  }
  return withApp(runtime, async (app) => {
    terminal.write(describeWhere(runtime));
    const library = await app
      .get<LibraryResolver>(LIBRARY_RESOLVER)
      .resolve({ requested: error.library, purpose: "write" });
    if (!library.ok) terminal.write(describeRefusal(library.error, commandsOf(runtime)));
    terminal.write(describeAgainAlone(indexPlace(runtime, library.ok ? library.value : undefined)));
    return 1;
  });
}

const describeWhere = ({ settings, dataDir, modelsDir }: LoadedRuntime): string =>
  describeSetting({ contentServer: settings.serverUrl, dataDir: dataDir.root(), modelsDir });

/** Runs `run` on a booted application, whose converters end and whose claim is freed when it is over. */
async function withApp(
  runtime: LoadedRuntime,
  run: (app: INestApplicationContext, stop: StopSignals) => Promise<number>,
): Promise<number> {
  const stop = listenForSignals();
  process.stderr.off("error", ignoreWriteErrors).on("error", ignoreWriteErrors);
  // no Nest lines: the terminal shows the command's own
  const options = { logger: false, abortOnError: false } as const;
  const app = await NestFactory.createApplicationContext(IndexBuildModule.forRoot(runtime), options);
  try {
    return await run(app, stop);
  } finally {
    await app.close();
    stop.ignore();
  }
}

/** The Index file of a Library, or the folder of them all when it is not known which Library is meant. */
function indexPlace({ dataDir, embedder }: LoadedRuntime, libraryId: string | undefined): IndexPlace {
  const root = dataDir.root();
  if (libraryId === undefined) return { folder: indexFolder(root) };
  return { file: createIndexFiles({ dataDir: root, embedder: embedder.description }).pathOf(libraryId) };
}

const commandsOf = ({ command }: LoadedRuntime): BuildCommands => ({
  download: command("models download"),
  build: command("index build"),
});

interface RunContext {
  runtime: LoadedRuntime;
  terminal: BuildTerminal;
  stop: StopSignals;
}

/** Says where the build works and looks at the disk, then makes one run. */
async function startBuild(app: INestApplicationContext, args: BuildArgs, context: RunContext): Promise<number> {
  const { write, freeBytes = freeBytesAt } = context.terminal;
  const folder = context.runtime.dataDir.root();
  write(describeWhere(context.runtime));
  const free = await freeBytes(folder);
  if (free < BUILD_FREE_BYTES) {
    write(describeLackOfRoom(folder, free));
    return 1;
  }
  const isDone = await build(app.get<AdvanceIndex>(ADVANCE_INDEX), args, context);
  return context.stop.exitCode() ?? (isDone ? 0 : 1);
}

/** One run, told to the terminal and to the Server log; true when it got to every Book. */
async function build(
  advance: AdvanceIndex,
  { library, selection }: BuildArgs,
  { runtime, terminal: { write }, stop }: RunContext,
): Promise<boolean> {
  const startedAt = performance.now();
  const again = selection?.again ?? false;
  let libraryId = "";
  const report = (event: IndexRunEvent): void => {
    write(describeRunEvent(event, again));
    if (event.kind === "started") {
      libraryId = event.libraryId;
      runtime.log.indexRunStarted({ libraryId, books: event.waiting, selected: event.selected, again });
    } else if (event.kind === "skipped") runtime.log.indexBookFailed(indexBookFailed(libraryId, event));
  };
  const run = await advance({
    library,
    // as a write does: hours of work must not go to a Library nobody named
    purpose: "write",
    selection,
    writer: "index build",
    signal: stop.signal,
    report,
  });
  const commands = commandsOf(runtime);
  if (!run.ok) {
    write(describeRefusal(run.error, commands));
    return false;
  }
  write(describeRun(run.value, commands.build));
  runtime.log.indexRunEnded(indexRunEnded(run.value, Math.round(performance.now() - startedAt)));
  return run.value.stopped === undefined;
}

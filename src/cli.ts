// The command line (ADR-0060): main.ts hands the arguments here. A command boots the application
// without McpModule and writes for the human at the terminal, on stderr; stdout stays empty.
import { Module, type DynamicModule } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createModelFiles } from "./adapters/storage/model-files.js";
import { createDownloadModels, DOWNLOAD_MODELS, type DownloadModels } from "./app/download-models.js";
import { MODEL_FILES, type ModelFiles } from "./app/ports/models.js";
import {
  describeDownloaded,
  describeDownloadError,
  describeStart,
  describeStep,
  describeUsage,
} from "./domain/models/download-text.js";
import { PINNED_FILES } from "./domain/models/model-pins.js";
import { runIndexBuild } from "./index-build.js";
import type { LoadedRuntime } from "./load-runtime.js";
import { provideOverPorts } from "./provide-over-ports.js";

/** What `models download` needs, and nothing of the server. */
@Module({})
class CliModule {
  static forRoot({ modelsDir }: LoadedRuntime): DynamicModule {
    return {
      module: CliModule,
      providers: [
        { provide: MODEL_FILES, useFactory: () => createModelFiles(modelsDir) },
        provideOverPorts(DOWNLOAD_MODELS, createDownloadModels, { files: MODEL_FILES }),
      ],
    };
  }
}

/** Whether `args` names `models download`, which takes no flag. */
export const isModelsDownload = (args: readonly string[]): boolean => args.join(" ") === "models download";

/** Whether `args` begins with `index build`, whose flags follow. */
const isIndexBuild = ([noun, verb]: readonly string[]): boolean => noun === "index" && verb === "build";

const toStderr = (text: string): void => void process.stderr.write(`${text}\n`);

/** Runs the command `args` names and answers the exit code; 0 only when all it asked for is done. */
export async function runCommandLine(
  args: readonly string[],
  runtime: LoadedRuntime,
  write = toStderr,
): Promise<number> {
  const { command, modelsDir } = runtime;
  if (isIndexBuild(args)) return runIndexBuild(args.slice(2), runtime, { write });
  if (!isModelsDownload(args)) {
    write(describeUsage({ download: command("models download"), build: command("index build") }));
    return 1;
  }
  const setting = { contentServer: runtime.settings.serverUrl, dataDir: runtime.dataDir.root(), modelsDir };
  write(describeStart(setting, PINNED_FILES));
  // no Nest lines: the terminal shows the command's own
  const app = await NestFactory.createApplicationContext(CliModule.forRoot(runtime), {
    logger: false,
    abortOnError: false,
  });
  try {
    const files = app.get<ModelFiles>(MODEL_FILES);
    const result = await app.get<DownloadModels>(DOWNLOAD_MODELS)((step) =>
      write(describeStep(step, (file) => files.pathOf(file))),
    );
    write(
      result.ok
        ? describeDownloaded(result.value, modelsDir)
        : describeDownloadError(result.error, command("models download")),
    );
    return result.ok ? 0 : 1;
  } finally {
    await app.close();
  }
}

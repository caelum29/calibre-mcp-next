// What both model adapters share: the model library, loaded offline from the models folder on the first call that needs
// it, and runs that fail as values. The only file that names the library, so a server without an Index never pays for it.
import { join } from "node:path";
import type { ModelFiles } from "../../app/ports/models.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { ModelError, ModelRunError } from "../../domain/models/model-error.js";
import type { ModelFile } from "../../domain/models/model-file.js";

/** Several texts in, one row of numbers for each out. */
export interface TextPipeline {
  (texts: string[], options: { pooling: "mean"; normalize: boolean }): Promise<{ tolist(): number[][] }>;
  tokenizer: { encode(text: string): number[] };
}

/** One question and one text in, what the classifier takes out. */
export type PairTokenizer = (
  questions: string[],
  options: { text_pair: string[]; padding: boolean; truncation: boolean; max_length: number },
) => object;

/** One logit per pair; its sigmoid is the score. */
export type PairClassifier = (inputs: object) => Promise<{ logits: { sigmoid(): { tolist(): number[][] } } }>;

/** The parts of @huggingface/transformers that the two adapters use. */
export interface ModelLibrary {
  env: {
    version: string;
    backends: { onnx: { versions?: { node?: string } } };
    allowRemoteModels: boolean;
    localModelPath: string;
    useFSCache: boolean;
    logLevel: number;
  };
  LogLevel: { NONE: number };
  pipeline(task: "feature-extraction", repository: string, options: { dtype: "q8" }): Promise<TextPipeline>;
  AutoTokenizer: { from_pretrained(repository: string): Promise<PairTokenizer> };
  AutoModelForSequenceClassification: {
    from_pretrained(repository: string, options: { dtype: "q8" }): Promise<PairClassifier>;
  };
}

/** Where a model comes from. */
export interface ModelSource {
  files: Pick<ModelFiles, "folder" | "pathOf" | "held">;
  /** The pinned files of the model; a test gives small ones. */
  pins?: readonly ModelFile[];
  /** Loads the model library; a test gives one without a model. */
  library?: () => Promise<ModelLibrary>;
}

/** A model that is loaded when it is first needed. Nothing it does throws: a late failure could end the process. */
export interface LazyModel<T> {
  /** The model. Calls at once wait for one load, and a load that failed is tried again by the next call. */
  load(): Promise<Result<T, ModelError>>;
  /** What `run` gives, or why the model gave nothing. */
  attempt<O>(run: () => Promise<O>): Promise<Result<O, ModelError>>;
  /** `run` on one input after another, none started once `signal` is cancelled. */
  attemptEach<I, O>(
    { inputs, signal }: { inputs: readonly I[]; signal: AbortSignal | undefined },
    run: (input: I) => Promise<O>,
  ): Promise<Result<O[], ModelRunError>>;
}

const importLibrary = (): Promise<ModelLibrary> => import("@huggingface/transformers");

/** The library, set to read the models folder and nothing else. Its settings are one object per process. */
function offline(library: ModelLibrary, folder: string): ModelLibrary {
  library.env.allowRemoteModels = false;
  library.env.localModelPath = folder;
  // its cache folder is asked before the models folder, and nobody checks the files there
  library.env.useFSCache = false;
  // a line of its own on stderr would stand between the JSON lines of the Server log
  library.env.logLevel = library.LogLevel.NONE;
  return library;
}

/** Why the pinned files cannot be loaded; undefined when each stands right in the folder. */
async function fileError(files: ModelSource["files"], pins: readonly ModelFile[]): Promise<ModelError | undefined> {
  const held = await Promise.all(pins.map(async (file) => ({ path: files.pathOf(file), is: await files.held(file) })));
  const missing = held.filter(({ is }) => is === "missing");
  if (missing.length > 0) return { code: "models_missing", paths: missing.map(({ path }) => path) };
  const wrong = held.find(({ is }) => is === "wrong");
  return wrong && { code: "models_unusable", path: wrong.path, reason: "it does not match its checksum" };
}

/** The model of `pins`, which `open` takes from the library by its repository. */
export function lazyModel<T>(
  { files, pins, library = importLibrary }: ModelSource & { pins: readonly ModelFile[] },
  open: (library: ModelLibrary, repository: string) => Promise<T>,
): LazyModel<T> {
  const repository = pins[0]?.repository;
  if (repository === undefined) throw new Error("a model has at least one file");

  const attempt = async <O>(run: () => Promise<O>): Promise<Result<O, ModelError>> => {
    try {
      return ok(await run());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return err({ code: "models_unusable", path: join(files.folder(), repository), reason });
    }
  };

  const loadNow = async (): Promise<Result<T, ModelError>> => {
    const wrong = await fileError(files, pins);
    if (wrong) return err(wrong);
    return attempt(async () => open(offline(await library(), files.folder()), repository));
  };

  let loading: Promise<Result<T, ModelError>> | undefined;
  return {
    load: () => {
      loading ??= loadNow().then((loaded) => {
        if (!loaded.ok) loading = undefined;
        return loaded;
      });
      return loading;
    },
    attempt,
    attemptEach: async ({ inputs, signal }, run) => {
      const outputs = [];
      for (const input of inputs) {
        if (signal?.aborted) return err({ code: "conversion_aborted" });
        const output = await attempt(() => run(input));
        if (!output.ok) return output;
        outputs.push(output.value);
      }
      return ok(outputs);
    },
  };
}

// What both model adapters share: the model library, loaded offline from the models folder on the first call that needs
// it, and runs that fail as values. The only file that names the library, so a server without an Index never pays for it.
import type { ModelFiles } from "../../app/ports/models.js";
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

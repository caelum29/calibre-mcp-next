// Stands in for @huggingface/transformers in the tests of the model adapters. It keeps every call, and a test can hold
// or break a run. Its vectors are those of the hash embedder; its score is the share of the question's words in the text.
import type { ModelLibrary } from "../../src/adapters/models/lazy-model.js";
import { hashEmbedderTokens, hashVector } from "./hash-embedder.js";

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

function share(question: string, text: string): number {
  const held = new Set(words(text));
  const asked = words(question);
  return asked.filter((word) => held.has(word)).length / asked.length;
}

interface Pair {
  question: string;
  text: string;
  options: unknown;
}

export class FakeModelLibrary {
  /** As the real one starts, so that a test sees what the adapter changes. */
  readonly env = {
    version: "9.8.7",
    backends: { onnx: { versions: { common: "6.5.4", node: "6.5.4" } } },
    allowRemoteModels: true,
    localModelPath: "/models/",
    useFSCache: true,
    logLevel: 30,
  };
  /** How often the adapter imported the library. */
  imports = 0;
  /** What was loaded: the class or task, the repository, the options. */
  readonly loaded: unknown[][] = [];
  /** The texts and the options of each run of the embedder. */
  readonly batches: { texts: string[]; options: unknown }[] = [];
  /** The question, the text and the options of each run of the reranker. */
  readonly pairs: Pair[] = [];
  readonly #tokenized = new Map<object, Pair>();
  /** Called before each load; it throws or waits as the test likes. */
  onLoad: () => Promise<void> = () => Promise.resolve();
  /** Called in each run, as `onLoad` is. */
  onRun: () => Promise<void> = () => Promise.resolve();
  /** What the embedder answers for a text. */
  rowOf: (text: string) => number[] = (text) => [...hashVector(text)];

  /** The library as the adapter imports it. */
  readonly load = (): Promise<ModelLibrary> => {
    this.imports += 1;
    const { env } = this;
    const library: ModelLibrary = {
      env,
      LogLevel: { NONE: 50 },
      pipeline: async (...args: unknown[]) => {
        await this.#load(args);
        return Object.assign((texts: string[], options: unknown) => this.#embed(texts, options), {
          tokenizer: { encode: (text: string) => Array.from({ length: hashEmbedderTokens(text) }, (_, i) => i) },
        });
      },
      AutoTokenizer: {
        from_pretrained: async (...args: unknown[]) => {
          await this.#load(["tokenizer", ...args]);
          return ([question]: string[], { text_pair, ...options }: { text_pair: string[] }) => {
            const [text, ...others] = text_pair;
            if (question === undefined || text === undefined || others.length > 0) throw new Error("not one pair");
            const pair = { question, text, options };
            this.#tokenized.set(pair, pair);
            return pair;
          };
        },
      },
      AutoModelForSequenceClassification: {
        from_pretrained: async (...args: unknown[]) => {
          await this.#load(["classifier", ...args]);
          return async (inputs) => {
            const pair = this.#tokenized.get(inputs);
            if (pair === undefined) throw new Error("not what the tokenizer gave");
            this.pairs.push(pair);
            await this.onRun();
            const score = share(pair.question, pair.text);
            return { logits: { sigmoid: () => ({ tolist: () => [[score]] }) } };
          };
        },
      },
    };
    return Promise.resolve(library);
  };

  async #load(args: unknown[]): Promise<void> {
    this.loaded.push(args);
    await this.onLoad();
  }

  async #embed(texts: string[], options: unknown) {
    this.batches.push({ texts, options });
    await this.onRun();
    return { tolist: () => texts.map(this.rowOf) };
  }
}

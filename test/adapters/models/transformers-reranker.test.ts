// The Reranker adapter over a library without a model: what it puts to the model, one pair per run. Ported from the Old
// server's reranker-load.test.ts and reranker-max-tokens-644.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTransformersReranker } from "../../../src/adapters/models/transformers-reranker.js";
import { rerankerContract } from "../../contracts/reranker.contract.js";
import { FakeModelLibrary } from "../../fakes/fake-model-library.js";
import { modelFolder, REPOSITORY } from "./model-folder.js";

let models: ReturnType<typeof modelFolder>;
let library: FakeModelLibrary;

beforeEach(() => {
  models = modelFolder();
  models.fill();
  library = new FakeModelLibrary();
});
afterEach(() => models.remove());

const connect = () => createTransformersReranker({ ...models.source, library: library.load });

rerankerContract(connect);

describe("the bge reranker", () => {
  it("loads the tokenizer and the q8 model", async () => {
    await connect().rerank("q", ["p1"]);
    expect(library.loaded).toEqual([
      ["tokenizer", REPOSITORY],
      ["classifier", REPOSITORY, { dtype: "q8" }],
    ]);
  });

  it("scores one pair per run, cut to 512 tokens", async () => {
    await connect().rerank("q", ["p1", "p2"]);
    const options = { padding: true, truncation: true, max_length: 512 };
    expect(library.pairs).toEqual([
      { question: "q", text: "p1", options },
      { question: "q", text: "p2", options },
    ]);
  });

  it("loads no model for a call that is cancelled already", async () => {
    await connect().rerank("q", ["p1"], AbortSignal.abort());
    expect(library.imports).toBe(0);
  });

  it("loads no model for no text", async () => {
    await connect().rerank("q", []);
    expect(library.imports).toBe(0);
  });
});

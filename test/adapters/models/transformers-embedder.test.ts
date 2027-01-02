// The Embedder adapter over a library without a model: what it puts to the model and what it makes of the answer.
// Ported from the Old server's embedder.test.ts; its cases on cut vectors are for models that are not here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTransformersEmbedder } from "../../../src/adapters/models/transformers-embedder.js";
import { embedderContract } from "../../contracts/embedder.contract.js";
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

const connect = () => createTransformersEmbedder({ ...models.source, library: library.load });
const connectPassages = async () => {
  const loaded = await connect().forPassages();
  if (!loaded.ok) throw new Error(loaded.error.code);
  return loaded.value;
};

embedderContract(connect);

describe("the e5 embedder", () => {
  it("says which model it is before it loads one", () => {
    expect(connect().description).toEqual({ model: "Xenova/multilingual-e5-small", dimension: 384 });
    expect(library.imports).toBe(0);
  });

  it("loads the q8 model and averages its tokens", async () => {
    await connect().embedQuery("red kites");
    expect(library.loaded).toEqual([["feature-extraction", REPOSITORY, { dtype: "q8" }]]);
    expect(library.batches[0]?.options).toEqual({ pooling: "mean", normalize: true });
  });

  it("puts the words of the model's card before a question and before a passage", async () => {
    await connect().embedQuery("red kites");
    await (await connectPassages()).embedPassages(["Red kites soar."]);
    expect(library.batches.map(({ texts }) => texts)).toEqual([["query: red kites"], ["passage: Red kites soar."]]);
  });

  it("embeds ten passages at a time", async () => {
    await (await connectPassages()).embedPassages(Array.from({ length: 21 }, (_, i) => `text ${i}`));
    expect(library.batches.map(({ texts }) => texts.length)).toEqual([10, 10, 1]);
    expect(library.batches[1]?.texts[0]).toBe("passage: text 10");
  });

  it("makes each vector one of length 1", async () => {
    library.rowOf = () => [3, 4, ...Array.from({ length: 382 }, () => 0)];
    const vector = await connect().embedQuery("red kites");
    if (!vector.ok) throw new Error(vector.error.code);
    expect(vector.value[0]).toBeCloseTo(0.6, 6);
    expect(vector.value[1]).toBeCloseTo(0.8, 6);
  });

  it("gives no PassageEmbedder without its files", async () => {
    models.remove();
    expect(await connect().forPassages()).toMatchObject({ ok: false, error: { code: "models_missing" } });
  });

  it("refuses a vector of another length", async () => {
    library.rowOf = () => [1, 2, 3];
    expect(await connect().embedQuery("red kites")).toMatchObject({
      ok: false,
      error: { code: "models_unusable", reason: "it gave a vector of 3 numbers, not 384" },
    });
  });

  it("gives the versions of the library and of ONNX Runtime as loaded", async () => {
    expect((await connectPassages()).modelLibrary).toBe("@huggingface/transformers 9.8.7, ONNX Runtime 6.5.4");
  });
});

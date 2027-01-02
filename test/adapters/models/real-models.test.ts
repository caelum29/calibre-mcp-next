// The contracts on the real models, which CI has not: on the Mac run it with CALIBRE_MCP_MODELS_DIR naming the folder
// that `models download` filled.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTransformersEmbedder } from "../../../src/adapters/models/transformers-embedder.js";
import { createTransformersReranker } from "../../../src/adapters/models/transformers-reranker.js";
import { createModelFiles, namedModelsDir } from "../../../src/adapters/storage/model-files.js";
import { dot } from "../../../src/domain/ranking/vector.js";
import { embedderContract } from "../../contracts/embedder.contract.js";
import { rerankerContract } from "../../contracts/reranker.contract.js";

const folder = namedModelsDir(process.env);

describe.skipIf(folder === undefined)("the real models (needs CALIBRE_MCP_MODELS_DIR)", () => {
  const files = createModelFiles(folder ?? "");
  const embedder = createTransformersEmbedder({ files });
  const reranker = createTransformersReranker({ files });
  const fetched = vi.fn<typeof fetch>(() => Promise.reject(new Error("no network in this test")));

  beforeAll(() => void vi.stubGlobal("fetch", fetched));
  afterAll(() => {
    vi.unstubAllGlobals();
    expect(fetched).not.toHaveBeenCalled();
  });

  embedderContract(() => embedder);
  rerankerContract(() => reranker);

  it("run on the versions the Baseline was made with (ADR-0057)", async () => {
    const loaded = await embedder.forPassages();
    expect(loaded.ok && loaded.value.modelLibrary).toBe("@huggingface/transformers 4.3.2, ONNX Runtime 1.30.0");
  });

  it("find a text in another language than the question", async () => {
    const loaded = await embedder.forPassages();
    const question = await embedder.embedQuery("книга о программировании");
    if (!loaded.ok || !question.ok) throw new Error("the embedder failed");
    const texts = await loaded.value.embedPassages([
      "учебник по языку программирования и алгоритмам",
      "a recipe for chocolate chip cookies",
    ]);
    if (!texts.ok) throw new Error(texts.error.code);
    const [russian, english] = texts.value;
    expect(dot(question.value, russian!)).toBeGreaterThan(dot(question.value, english!));

    const scores = await reranker.rerank("message delivery guarantees in kafka", [
      "Kafka гарантирует доставку сообщений: at-least-once, at-most-once и exactly-once семантики.",
      "Сборник рецептов украинского борща и вареников.",
    ]);
    if (!scores.ok) throw new Error(scores.error.code);
    expect(scores.value[0]).toBeGreaterThan(scores.value[1]!);
  });
});

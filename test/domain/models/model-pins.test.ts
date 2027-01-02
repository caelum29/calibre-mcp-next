// The pins of #849 and the addresses they give (#991).
import { describe, expect, it } from "vitest";
import { wholeCommand } from "../../../src/domain/diagnosis/whole-command.js";
import { modelFileUrl } from "../../../src/domain/models/model-file.js";
import { PINNED_FILES } from "../../../src/domain/models/model-pins.js";

describe("pinned model files", () => {
  it("are the eight files of #849, each with its size and checksum", () => {
    expect(PINNED_FILES.map((f) => [f.repository, f.path, f.bytes, f.sha256])).toEqual([
      [
        "Xenova/multilingual-e5-small",
        "config.json",
        658,
        "cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1",
      ],
      [
        "Xenova/multilingual-e5-small",
        "tokenizer.json",
        17_082_730,
        "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
      ],
      [
        "Xenova/multilingual-e5-small",
        "tokenizer_config.json",
        443,
        "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
      ],
      [
        "Xenova/multilingual-e5-small",
        "onnx/model_quantized.onnx",
        118_308_185,
        "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
      ],
      [
        "onnx-community/bge-reranker-v2-m3-ONNX",
        "config.json",
        848,
        "122e922dcfed6503c8721e6fe1daf090340c3d95ca7f3aa3a72730b321a51cfd",
      ],
      [
        "onnx-community/bge-reranker-v2-m3-ONNX",
        "tokenizer.json",
        17_082_900,
        "8bf8afbfd11306bd872018c53bfdf2e160a56f8edbcf49933324404791c148d3",
      ],
      [
        "onnx-community/bge-reranker-v2-m3-ONNX",
        "tokenizer_config.json",
        1203,
        "b87c8703482b0300d3da30e201519aa641f6a450f5eb5bf1e624afbf70c74d80",
      ],
      [
        "onnx-community/bge-reranker-v2-m3-ONNX",
        "onnx/model_quantized.onnx",
        570_727_094,
        "912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d",
      ],
    ]);
  });

  it("are fetched by their commit's address", () => {
    expect([...new Set(PINNED_FILES.map(modelFileUrl).map((url) => url.replace(/\/(?:onnx\/)?[^/]+$/, "")))]).toEqual([
      "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78",
      "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/6f5ff65298512715a1e669753bc754d2bc8f367b",
    ]);
    expect(modelFileUrl(PINNED_FILES[3]!)).toBe(
      "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/onnx/model_quantized.onnx",
    );
  });
});

describe("the whole command", () => {
  it("runs the built entry with node, quoted so a path with spaces stays one word", () => {
    expect(wholeCommand("/a b/dist/main.js", "models download")).toBe('node "/a b/dist/main.js" models download');
  });
});

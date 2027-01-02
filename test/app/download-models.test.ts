// `models download` over the port for the model files (#991).
import { describe, expect, it } from "vitest";
import { createDownloadModels } from "../../src/app/download-models.js";
import type { DownloadStep } from "../../src/domain/models/download.js";
import { PINNED_FILES } from "../../src/domain/models/model-pins.js";
import { fakeModelFiles } from "../fakes/fake-model-files.js";

const EVERY_FILE = [
  "Xenova/multilingual-e5-small/config.json",
  "Xenova/multilingual-e5-small/tokenizer.json",
  "Xenova/multilingual-e5-small/tokenizer_config.json",
  "Xenova/multilingual-e5-small/onnx/model_quantized.onnx",
  "onnx-community/bge-reranker-v2-m3-ONNX/config.json",
  "onnx-community/bge-reranker-v2-m3-ONNX/tokenizer.json",
  "onnx-community/bge-reranker-v2-m3-ONNX/tokenizer_config.json",
  "onnx-community/bge-reranker-v2-m3-ONNX/onnx/model_quantized.onnx",
];
// the sizes of the eight files in #849
const ALL_BYTES = 723_204_061;

const run = async (files = fakeModelFiles()) => {
  const steps: DownloadStep[] = [];
  const result = await createDownloadModels({ files })((step) => steps.push(step));
  return { result, steps, calls: files.calls };
};

describe("download models", () => {
  it("clears the partial files, then fetches all eight when none is there", async () => {
    const { result, calls } = await run();

    expect(result).toEqual({ ok: true, value: { downloaded: 8 } });
    expect(calls).toEqual(["clearPartials", ...EVERY_FILE]);
  });

  it("fetches nothing when every file is there and right, whatever room is left", async () => {
    const { result, calls } = await run(fakeModelFiles({ held: () => "right", free: 0 }));

    expect(result).toEqual({ ok: true, value: { downloaded: 0 } });
    expect(calls).toEqual(["clearPartials"]);
  });

  it("fetches only the missing and the wrong files, and says which was wrong", async () => {
    const files = fakeModelFiles({
      held: (file) => (file.path === "config.json" ? "wrong" : "right"),
    });

    const { result, steps, calls } = await run(files);

    expect(result).toEqual({ ok: true, value: { downloaded: 2 } });
    expect(calls.slice(1)).toEqual([EVERY_FILE[0], EVERY_FILE[4]]);
    expect(steps.filter((step) => step.kind === "replacing")).toEqual([
      { kind: "replacing", path: `/models/${EVERY_FILE[0]}` },
      { kind: "replacing", path: `/models/${EVERY_FILE[4]}` },
    ]);
  });

  it("fetches nothing when the missing files do not fit", async () => {
    const { result, calls } = await run(fakeModelFiles({ free: ALL_BYTES - 1 }));

    expect(result).toEqual({
      ok: false,
      error: { code: "disk_full", folder: "/models", needed: ALL_BYTES, free: ALL_BYTES - 1 },
    });
    expect(calls).toEqual(["clearPartials"]);
  });

  it("starts when exactly the missing bytes are free", async () => {
    const { result } = await run(fakeModelFiles({ free: ALL_BYTES }));

    expect(result.ok).toBe(true);
  });

  it("stops at the first file that fails and answers with its failure", async () => {
    const error = { code: "models_unusable", path: `/models/${EVERY_FILE[1]}`, received: 1, expected: 2 } as const;

    const { result, calls } = await run(fakeModelFiles({ fails: { path: EVERY_FILE[1]!, error } }));

    expect(result).toEqual({ ok: false, error });
    expect(calls).toEqual(["clearPartials", EVERY_FILE[0], EVERY_FILE[1]]);
  });

  it("reports each file it starts and at most one line per tenth of the bytes", async () => {
    const { steps } = await run();

    expect(steps.filter((step) => step.kind === "fetching")).toHaveLength(8);
    expect(steps.find((step) => step.kind === "fetching")).toEqual({
      kind: "fetching",
      file: PINNED_FILES[0],
      number: 1,
      of: 8,
    });
    // the fake sends each file as one part: only the big files cross a tenth
    expect(steps.filter((step) => step.kind === "received").at(-1)).toEqual({
      kind: "received",
      done: ALL_BYTES,
      total: ALL_BYTES,
    });
  });
});

// A models folder on disk with small files that stand in for a model, and their pins.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createModelFiles } from "../../../src/adapters/storage/model-files.js";
import type { ModelFile } from "../../../src/domain/models/model-file.js";

const CONTENT = { "config.json": '{"model_type":"bert"}', "onnx/model_quantized.onnx": "no weights at all" };

export const REPOSITORY = "acme/model";

const PINS: readonly ModelFile[] = Object.entries(CONTENT).map(([path, content]) => ({
  repository: REPOSITORY,
  commit: "abc123",
  path,
  bytes: content.length,
  sha256: createHash("sha256").update(content).digest("hex"),
}));

export function modelFolder() {
  const folder = mkdtempSync(join(tmpdir(), "cmcp-models-"));
  const pathOf = (path: string): string => join(folder, REPOSITORY, path);
  const put = (path: string, content: string): void => {
    mkdirSync(dirname(pathOf(path)), { recursive: true });
    writeFileSync(pathOf(path), content);
  };
  return {
    folder,
    /** What an adapter is built over. */
    source: { files: createModelFiles(folder), pins: PINS },
    weights: pathOf("onnx/model_quantized.onnx"),
    config: pathOf("config.json"),
    /** Every file as pinned, as `models download` leaves them. */
    fill: () => {
      for (const [path, content] of Object.entries(CONTENT)) put(path, content);
    },
    /** As `fill`, but the weights hold other bytes of the same length. */
    fillBroken: () => {
      put("config.json", CONTENT["config.json"]);
      put("onnx/model_quantized.onnx", CONTENT["onnx/model_quantized.onnx"].toUpperCase());
    },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

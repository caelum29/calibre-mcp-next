// The label files of the live shadow (#599): `<N>.json` for opus, the scored run, and `sonnet/<N>.json`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Where `model`'s label file of PR `pr` lies under `dir`. */
export const labelFile = (dir, model, pr) => join(dir, model === "opus" ? "" : model, `${pr}.json`);

/** Every `<N>.json` of `model` under `dir`; a folder that is not there holds none. */
export function readLabels(dir, model) {
  const folder = model === "opus" ? dir : join(dir, model);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => /^\d+\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")));
}

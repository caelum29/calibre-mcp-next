// `pnpm figures:golden`: runs the Figures golden set and prints the section a pull request that changes Figures
// code carries (test/eval/figures/README.md).
import { connected, openTier } from "../test/eval/figures/connected.js";
import { goldenMain } from "../test/eval/figures/golden-main.js";

const { code, text } = await goldenMain(process.argv.slice(2), { open: openTier, connected, env: process.env });
process.stdout.write(text);
process.exitCode = code;

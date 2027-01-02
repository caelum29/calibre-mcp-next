// The Vitest config of `pnpm mutate`: the suite without the eval. The gate runs the whole retrieval corpus
// through the ranking, so each mutant of the ranking would pay for it, and mutation is a signal, not a gate
// (ADR-0036, ADR-0057).
import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import base from "./vitest.config.js";

export default mergeConfig(base, defineConfig({ test: { exclude: [...configDefaults.exclude, "test/eval/**"] } }));

// The ranking `pnpm eval --gate` asks. None exists yet: the porting steps of the Semantic slice connect
// each tier here.

import type { Connect } from "./ranking.js";

export const connected: Connect = () => Promise.resolve({ missing: "no ranking is connected" });

// The extraction the Figures golden set measures, and the open tier it runs on.

import { join } from "node:path";

import { fromBookFiles, type Extraction } from "./extraction.js";
import { loadGoldenSet } from "./golden-set.js";
import { figuresOf, unsupported } from "./our-extraction.js";
import type { Tier } from "./tier.js";

export const connected: Extraction = fromBookFiles(figuresOf, unsupported);

/** The committed tier over the book files of the Test library, which only the Mac has (ADR-0058). */
export const openTier: Tier = {
  set: loadGoldenSet(join(import.meta.dirname, "open-tier.json")),
  root: join(import.meta.dirname, "../../../assets/test-library"),
};

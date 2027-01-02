// The word lists the Outline rules read lines and bookmarks by, pinned with the Outline rules version: a word
// added to one can leave every sample Book as it was.
import { CHAPTER_LABEL, CHAPTER_NAME } from "../../../src/domain/outline/pdf-outline.js";
import { CHAPTER_KEYWORD, CITATION, LEGAL } from "../../../src/domain/outline/structure/matter-kind.js";

export const WORDS_IN_LINES: readonly RegExp[] = [CHAPTER_KEYWORD, CITATION, LEGAL, CHAPTER_LABEL, CHAPTER_NAME];

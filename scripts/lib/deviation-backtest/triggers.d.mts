// Types for triggers.mjs, so the TypeScript tests can import it without allowJs.

/** The hard triggers (#587 decision 3) the PR's changed `files` and its `body` fire, each once, in a fixed order. */
export function hardTriggers(files: readonly string[], body: string): string[];

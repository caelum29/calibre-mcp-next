// Types for figures-golden-check.mjs, so the TypeScript tests can import it without allowJs.

/**
 * What `body` lacks of the run of the Figures golden set, one line per reason; empty when it lacks nothing or
 * none of `files`, the files the PR changes relative to the repo root, is Figures code.
 */
export function goldenRunProblems(body: string, files: readonly string[]): string[];

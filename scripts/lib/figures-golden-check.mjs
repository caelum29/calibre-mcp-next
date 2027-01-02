// Whether a PR that changes Figures code carries the run of the Figures golden set (ADR-0058, #964). The open
// tier is skipped in CI, which has no book file, so the merge check asks for the result of `pnpm figures:golden`.

/** What `body` lacks of the golden run, when one of the PR's `files` is Figures code. */
export function goldenRunProblems(body, files) {
  throw new Error(`not implemented: ${body.length}, ${files.length}`);
}

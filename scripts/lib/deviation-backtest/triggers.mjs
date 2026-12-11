// The Deviation backtest's hard triggers (#587 decision 3): paths and a Frozen-test exception that send a
// PR to Artem whatever the classifier says.

/** The hard triggers the PR's changed `files` and its `body` fire, each once, in a fixed order. */
export function hardTriggers(files, body) {
  throw new Error(`not implemented: hardTriggers(${files.length}, ${body.length})`);
}

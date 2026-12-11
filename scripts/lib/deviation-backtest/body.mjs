// The Deviation backtest's body reader (#587): the items of a PR body's `## Deviations` and
// `## Frozen-test exception` sections, Artem's decision on each, and whether it accepted what the PR did.

/** The items of `body`'s `## Deviations` and `## Frozen-test exception` sections, in body order. */
export function parseDecisions(body) {
  throw new Error(`not implemented: parseDecisions(${body.length})`);
}

/** Whether Artem's decision `text` accepts what the PR does, overrides it, or cannot be read. */
export function classifyDecision(text) {
  throw new Error(`not implemented: classifyDecision(${text})`);
}

/** The items of a PR whose body went through `versions`, oldest first. */
export function extractItems(versions) {
  throw new Error(`not implemented: extractItems(${versions.length})`);
}

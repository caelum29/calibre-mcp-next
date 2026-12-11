// The Deviation backtest's verdict reader (#587): the classifier's answer is untrusted text, so it counts
// only when it is a JSON array with one well-formed verdict per item.

/** The classifier's verdicts on `items`, or the problem that keeps its `output` from counting. */
export function parseVerdicts(output, items) {
  throw new Error(`not implemented: parseVerdicts(${output.length}, ${items.length})`);
}

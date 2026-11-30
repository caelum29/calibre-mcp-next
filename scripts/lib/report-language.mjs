// The language check behind the report-language hook (#263): a report to Artem is written in
// Ukrainian, with English terms and identifiers left as they are.

/** Whether a report to Artem is written in Ukrainian, judged by its plain words outside code. */
export function reportLanguage(text) {
  throw new Error(`not implemented: reportLanguage(${text.length} chars)`);
}

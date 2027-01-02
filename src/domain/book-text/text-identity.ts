// A Book text's identity (#914): stub for the failing test.

export const TEXT_RULES_VERSION = 1;

export function textFingerprint(text: string): Promise<string> {
  return Promise.reject(new Error(`not implemented: textFingerprint of ${text.length}`));
}

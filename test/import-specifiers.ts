// The import reader of the architecture test (#265): a module's import specifiers, read from the
// TypeScript scanner's tokens, so a string, template, regex or comment that holds `from "x"` is no import.
// The scanner reads one token at a time without a parser, so this walk tells it when a `/` opens a
// regex and when a `}` closes a template substitution, the two places where tokens depend on context.
import { SyntaxKind } from "typescript/unstable/ast";
import { createScanner, type Scanner } from "typescript/unstable/ast/scanner";

// after one of these a `/` divides: they end a value
const ENDS_VALUE = new Set([
  SyntaxKind.Identifier,
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBracketToken,
  SyntaxKind.CloseBraceToken,
  SyntaxKind.PlusPlusToken,
  SyntaxKind.MinusMinusToken,
  SyntaxKind.ThisKeyword,
  SyntaxKind.SuperKeyword,
  SyntaxKind.TrueKeyword,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
]);

const LITERALS = new Set([
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateTail,
]);

/** Whether a `/` after `previous` divides; otherwise it opens a regex literal. */
function dividesAfter(previous: SyntaxKind | undefined): boolean {
  if (previous === undefined) return false;
  // a contextual keyword (`from`, `type`, `of`) can name a value; a reserved one (`return`) cannot.
  // The contextual keywords are the last token kinds, so no upper bound is needed.
  const contextual = previous >= SyntaxKind.FirstContextualKeyword;
  return ENDS_VALUE.has(previous) || LITERALS.has(previous) || contextual;
}

/** The token at the scanner, rescanned where the previous token decides what it is. */
function rescan(scanner: Scanner, token: SyntaxKind, state: WalkState): SyntaxKind {
  const slash = token === SyntaxKind.SlashToken || token === SyntaxKind.SlashEqualsToken;
  if (slash && !dividesAfter(state.previous)) return scanner.reScanSlashToken();
  if (token === SyntaxKind.CloseBraceToken && state.braces.pop() === TEMPLATE) {
    return scanner.reScanTemplateToken(false);
  }
  return token;
}

// on the brace stack: an open `${` of a template, or a plain `{`
const TEMPLATE = true;

interface WalkState {
  previous: SyntaxKind | undefined;
  beforePrevious: SyntaxKind | undefined;
  braces: boolean[];
}

/** Whether a string literal after these two tokens is an import specifier. */
function isSpecifier(state: WalkState): boolean {
  const { previous, beforePrevious } = state;
  // `… from "x"`, `import "x"`, `import("x")`
  if (previous === SyntaxKind.FromKeyword || previous === SyntaxKind.ImportKeyword) return true;
  return previous === SyntaxKind.OpenParenToken && beforePrevious === SyntaxKind.ImportKeyword;
}

/** Tracks the `{` and `${` that a later `}` closes. */
function trackBraces(token: SyntaxKind, braces: boolean[]): void {
  if (token === SyntaxKind.OpenBraceToken) braces.push(!TEMPLATE);
  if (token === SyntaxKind.TemplateHead || token === SyntaxKind.TemplateMiddle) braces.push(TEMPLATE);
}

/** The specifiers a module imports, in source order, as written. */
export function importSpecifiers(source: string): string[] {
  const scanner = createScanner(true, undefined, source);
  const state: WalkState = { previous: undefined, beforePrevious: undefined, braces: [] };
  const specifiers: string[] = [];
  for (let token = scanner.scan(); token !== SyntaxKind.EndOfFile; token = scanner.scan()) {
    const kind = rescan(scanner, token, state);
    if (kind === SyntaxKind.StringLiteral && isSpecifier(state)) specifiers.push(scanner.getTokenValue());
    trackBraces(kind, state.braces);
    state.beforePrevious = state.previous;
    state.previous = kind;
  }
  return specifiers;
}

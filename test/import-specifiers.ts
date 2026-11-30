// The architecture test's import reader (#265): specifiers from TypeScript scanner tokens, so a string,
// template, regex or comment holding `from "x"` is no import. Without a parser it guesses regex vs division
// from the previous token; a regex right after `)` or a block's `}` is misread as division.
import { SyntaxKind } from "typescript/unstable/ast";
import { createScanner, type Scanner } from "typescript/unstable/ast/scanner";

// after one of these a `/` divides: they end a value
const ENDS_VALUE = new Set([
  SyntaxKind.Identifier,
  SyntaxKind.PrivateIdentifier,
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
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateTail,
]);

/** What a `}` closes: a template's `${` or a plain `{`. */
type Brace = "template" | "block";

interface Walk {
  previous: SyntaxKind | undefined;
  beforePrevious: SyntaxKind | undefined;
  open: Brace[];
}

/** Whether a `/` after `previous` divides; otherwise it opens a regex literal. */
function dividesAfter(previous: SyntaxKind | undefined): boolean {
  if (previous === undefined) return false;
  // a contextual keyword (`from`, `type`, `of`) can name a value; a reserved one (`return`) cannot.
  // The contextual keywords are the last token kinds, so no upper bound is needed.
  return ENDS_VALUE.has(previous) || previous >= SyntaxKind.FirstContextualKeyword;
}

/**
 * The scanned token read in its context: a `/` that cannot divide opens a regex, and a `}` that closes
 * a `${` continues its template. Keeps the stack of open braces those `}` close.
 */
function readInContext(scanner: Scanner, token: SyntaxKind, walk: Walk): SyntaxKind {
  let kind = token;
  const slash = token === SyntaxKind.SlashToken || token === SyntaxKind.SlashEqualsToken;
  if (slash && !dividesAfter(walk.previous)) kind = scanner.reScanSlashToken();
  if (token === SyntaxKind.CloseBraceToken && walk.open.pop() === "template") kind = scanner.reScanTemplateToken(false);
  if (kind === SyntaxKind.OpenBraceToken) walk.open.push("block");
  if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle) walk.open.push("template");
  return kind;
}

/** Whether a string literal after the walk's last two tokens is an import specifier. */
function isSpecifier({ previous, beforePrevious }: Walk): boolean {
  // `… from "x"`, `import "x"`, `import("x")`
  if (previous === SyntaxKind.FromKeyword || previous === SyntaxKind.ImportKeyword) return true;
  return previous === SyntaxKind.OpenParenToken && beforePrevious === SyntaxKind.ImportKeyword;
}

/** The specifiers a module imports, in source order, as written. */
export function importSpecifiers(source: string): string[] {
  const scanner = createScanner(true, undefined, source);
  const walk: Walk = { previous: undefined, beforePrevious: undefined, open: [] };
  const specifiers: string[] = [];
  for (let token = scanner.scan(); token !== SyntaxKind.EndOfFile; token = scanner.scan()) {
    const kind = readInContext(scanner, token, walk);
    if (kind === SyntaxKind.StringLiteral && isSpecifier(walk)) specifiers.push(scanner.getTokenValue());
    walk.beforePrevious = walk.previous;
    walk.previous = kind;
  }
  return specifiers;
}

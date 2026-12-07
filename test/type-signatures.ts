// The architecture test's signature reader (#407): every call signature written in a type, with its
// parameter count, because oxlint's max-params counts a function's parameters but not a method's in an
// interface. Also reads that limit from the lint config, so the two never drift apart.
import { parseSync, Visitor, type ParamPattern, type PropertyKey, type Span, type TSType } from "oxc-parser";
import type { OxlintConfig } from "oxlint";

/**
 * A signature written in a type, named by where it is: `Port.method`, `Port.prop.method`, `Port(…)`,
 * `new Port(…)`, `{…}.method` outside any named type, or `a function type in Port.method` (and `a constructor
 * type in …`) for a callback type in a parameter. Also where it starts and its parameter count.
 */
export interface TypeSignature {
  name: string;
  line: number;
  params: number;
}

// a signature outside any named interface or type alias, e.g. in a parameter's annotation: `{…}.m`
const NO_OWNER = "{…}";

/** A member's key as written: `m`, `"m"`, `1`, or `[…]` for a computed one. */
function keyName(member: { key: PropertyKey; computed: boolean }): string {
  const { key } = member;
  if (!member.computed && key.type === "Identifier") return key.name;
  if (key.type !== "Literal") return "[…]";
  return typeof key.value === "string" || typeof key.value === "number" ? String(key.value) : "[…]";
}

/** Like oxlint's default countThis "except-void": a `this: void` parameter is not counted, any other `this` is. */
function countParams(params: readonly ParamPattern[]): number {
  return params.filter(
    (p) => !(p.type === "Identifier" && p.name === "this" && p.typeAnnotation?.typeAnnotation.type === "TSVoidKeyword"),
  ).length;
}

/** A named interface or type alias, or a member of one, and where its own type starts if it has one. */
interface Scope {
  name: string;
  typeStart: number | undefined;
}

/** Where a type starts, inside any parentheses around it: `p: ((a) => void)` is still p's own function type. */
function typeStart(type: TSType | undefined): number | undefined {
  let inner = type;
  while (inner?.type === "TSParenthesizedType") inner = inner.typeAnnotation;
  return inner?.start;
}

/** Every method, call, construct and function-type signature in a TypeScript module. */
export function typeSignatures(source: string): TypeSignature[] {
  const found: TypeSignature[] = [];
  // the named interfaces and type aliases the walk is in, and the members from the nearest one down
  const owners: Scope[] = [];
  const members: Scope[] = [];
  const path = (...tail: string[]): string =>
    [owners.at(-1)?.name ?? NO_OWNER, ...members.map((m) => m.name), ...tail].join(".");
  const add = (name: string, node: Span & { params: ParamPattern[] }): void => {
    found.push({ name, line: source.slice(0, node.start).split("\n").length, params: countParams(node.params) });
  };
  // a construct signature and a constructor type both read `new Owner(…)`
  const construct = (node: Span & { params: ParamPattern[] }): void => add(`new ${path()}(…)`, node);
  // a function or constructor type is a scope's own type (`p: (a) => void`, `type H = (a) => void`) or sits
  // inside one, e.g. as a method's callback parameter
  const isOwnType = (node: Span): boolean => (members.at(-1) ?? owners.at(-1))?.typeStart === node.start;
  const functionType = (node: Span & { params: ParamPattern[] }): void => {
    if (!isOwnType(node)) return add(`a function type in ${path()}`, node);
    // a function-typed property is reported by the property's name, as a method would be
    return add(members.length > 0 ? path() : `${path()}(…)`, node);
  };
  const constructorType = (node: Span & { params: ParamPattern[] }): void =>
    isOwnType(node) ? construct(node) : add(`a constructor type in ${path()}`, node);
  new Visitor({
    TSInterfaceDeclaration: (node) => owners.push({ name: node.id.name, typeStart: undefined }),
    "TSInterfaceDeclaration:exit": () => owners.pop(),
    TSTypeAliasDeclaration: (node) => owners.push({ name: node.id.name, typeStart: typeStart(node.typeAnnotation) }),
    "TSTypeAliasDeclaration:exit": () => owners.pop(),
    TSPropertySignature: (node) =>
      members.push({ name: keyName(node), typeStart: typeStart(node.typeAnnotation?.typeAnnotation) }),
    "TSPropertySignature:exit": () => members.pop(),
    TSMethodSignature: (node) => {
      add(path(keyName(node)), node);
      members.push({ name: keyName(node), typeStart: undefined });
    },
    "TSMethodSignature:exit": () => members.pop(),
    TSCallSignatureDeclaration: (node) => add(`${path()}(…)`, node),
    TSConstructSignatureDeclaration: construct,
    TSConstructorType: constructorType,
    TSFunctionType: functionType,
  }).visit(parseSync("module.ts", source).program);
  return found;
}

/** The parameter limit of the max-params rule in an oxlint config. */
export function maxParams(config: OxlintConfig): number {
  const rule = config.rules?.["max-params"];
  const option = Array.isArray(rule) ? rule[1] : undefined;
  const limit = typeof option === "object" ? option.max : option;
  if (typeof limit !== "number") {
    throw new TypeError('oxlint.config.ts sets no max-params limit: give the rule as ["error", <max>].');
  }
  return limit;
}

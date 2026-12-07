// The architecture test's signature reader (#407): every call signature written in a type, with its
// parameter count, because oxlint's max-params counts a function's parameters but not a method's in an
// interface. Also reads that limit from the lint config, so the two never drift apart.
import type { OxlintConfig } from "oxlint";

/** A signature written in a type: `Port.method`, `Port(…)` or `new Port(…)`, where it starts, its parameter count. */
export interface TypeSignature {
  name: string;
  line: number;
  params: number;
}

/** Every method, call, construct and function-type signature in a TypeScript module. */
export function typeSignatures(_source: string): TypeSignature[] {
  throw new Error("not implemented");
}

/** The parameter limit of the max-params rule in an oxlint config. */
export function maxParams(_config: OxlintConfig): number {
  throw new Error("not implemented");
}

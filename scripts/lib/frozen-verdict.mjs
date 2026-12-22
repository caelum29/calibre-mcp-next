// Whether a staged change to RED test lines may wait for Artem until merge (#724). Apart from
// frozen-check.mjs, whose CI job runs without `pnpm install`: this one parses with a dependency.

export function frozenVerdict() {
  throw new Error("frozenVerdict: not implemented");
}

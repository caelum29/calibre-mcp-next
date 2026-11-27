// provideOverPorts (ADR-0021): how a module binds a use-case, or a port built over other ports, to
// the ports its factory takes. The map names each port's DI token, so the module never lists Nest's
// positional `inject` array, and TypeScript holds the map to the factory's ports.
import type { FactoryProvider } from "@nestjs/common";

/** One DI token for every port the factory takes, and nothing else. */
export type PortTokens<P> = { [K in keyof P]-?: symbol };

/**
 * A Nest provider for `token` whose value is `factory(ports)`, each port resolved from its token in
 * `tokens`. A map that misses a port, or names one the factory does not take, does not compile.
 */
export function provideOverPorts<P extends object, T>(
  token: symbol,
  factory: (ports: P) => T,
  tokens: NoInfer<PortTokens<P>>,
): FactoryProvider<T> {
  // one key order for both arrays: Nest hands the resolved values back in `inject` order
  const entries: [string, symbol][] = Object.entries(tokens);
  const ports = (values: unknown[]): P =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the compile-time map above guarantees every key of P
    Object.fromEntries(entries.map(([name], i) => [name, values[i]])) as P;
  return {
    provide: token,
    useFactory: (...values: unknown[]) => factory(ports(values)),
    inject: entries.map(([, portToken]) => portToken),
  };
}

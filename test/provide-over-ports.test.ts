// provideOverPorts (ADR-0021): a Slice module binds a use-case's factory to its ports by name. The
// port map is checked against the factory's ports at compile time (`pnpm typecheck` runs this
// file), and at run time each port reaches the factory under its own name.
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { provideOverPorts } from "../src/provide-over-ports.js";

const A = Symbol("A");
const B = Symbol("B");
const C = Symbol("C");
const GREETING = Symbol("Greeting");

interface GreetingPorts {
  a: string;
  b: number;
  c: boolean;
}

type Greeting = () => string;

const createGreeting =
  (ports: GreetingPorts): Greeting =>
  () =>
    `${ports.a}:${ports.b}:${ports.c}`;

async function resolve<T>(provider: ReturnType<typeof provideOverPorts>, token: symbol): Promise<T> {
  const module = await Test.createTestingModule({
    providers: [{ provide: A, useValue: "a" }, { provide: B, useValue: 2 }, { provide: C, useValue: true }, provider],
  }).compile();
  return module.get<T>(token);
}

describe("provideOverPorts", () => {
  it("hands each port to the factory under its own name, whatever order the map lists them", async () => {
    const greeting = await resolve<Greeting>(
      provideOverPorts(GREETING, createGreeting, { c: C, a: A, b: B }),
      GREETING,
    );
    expect(greeting()).toBe("a:2:true");
  });

  it("binds a factory that returns an object, as a port built over other ports", async () => {
    const PAIR = Symbol("Pair");
    const pair = await resolve<{ a: string }>(
      provideOverPorts(PAIR, (ports: { a: string }) => ({ a: ports.a }), { a: A }),
      PAIR,
    );
    expect(pair).toEqual({ a: "a" });
  });

  it("refuses a port map that misses a port or names one the factory does not take", () => {
    // @ts-expect-error: `c` is missing from the map
    provideOverPorts(GREETING, createGreeting, { a: A, b: B });
    // @ts-expect-error: `d` is not a port of createGreeting
    provideOverPorts(GREETING, createGreeting, { a: A, b: B, c: C, d: C });
    // a map with every port and nothing else compiles
    expect(provideOverPorts(GREETING, createGreeting, { a: A, b: B, c: C })).toBeDefined();
  });
});

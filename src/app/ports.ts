// Ports: what use-cases need from the outside world, as interfaces. Adapters in src/adapters/
// implement them; the composition root (src/app.module.ts) binds one to the other through the
// DI tokens below. Tokens are plain symbols, so app/ stays free of the framework.

/** Facts about the running server process. */
export interface RuntimeInfo {
  serverName(): string;
  serverVersion(): string;
  nodeVersion(): string;
  /** Milliseconds since the process started. */
  uptimeMs(): number;
}

/** DI token for {@link RuntimeInfo}: inject with `@Inject(RUNTIME_INFO)`. */
export const RUNTIME_INFO = Symbol("RuntimeInfo");

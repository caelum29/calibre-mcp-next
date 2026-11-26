// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Module } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server.js";
import { loadSettings } from "./adapters/env-settings.js";
import { processLog } from "./adapters/jsonl-log.js";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { CONTENT_SERVER, RUNTIME_INFO, SERVER_LOG, SETTINGS, type ServerLog, type Settings } from "./app/ports.js";

@Module({
  providers: [
    { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
    { provide: SETTINGS, useFactory: () => loadSettings(process.env) },
    // Same sink and level as main.ts's logger; the call scope is shared, so both write `tool` and `call`.
    { provide: SERVER_LOG, useFactory: () => processLog(process.env) },
    {
      provide: CONTENT_SERVER,
      useFactory: (settings: Settings, log: ServerLog) => createContentServer(settings, log),
      inject: [SETTINGS, SERVER_LOG],
    },
  ],
  exports: [RUNTIME_INFO, SETTINGS, CONTENT_SERVER, SERVER_LOG],
})
export class CalibreCoreModule {}

// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Module } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server.js";
import { loadSettings } from "./adapters/env-settings.js";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { CONTENT_SERVER, RUNTIME_INFO, SETTINGS, type Settings } from "./app/ports.js";

@Module({
  providers: [
    { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
    { provide: SETTINGS, useFactory: () => loadSettings(process.env) },
    { provide: CONTENT_SERVER, useFactory: (settings: Settings) => createContentServer(settings), inject: [SETTINGS] },
  ],
  exports: [RUNTIME_INFO, SETTINGS, CONTENT_SERVER],
})
export class CalibreCoreModule {}

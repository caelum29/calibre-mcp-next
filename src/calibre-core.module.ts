// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Module } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server.js";
import { createCryptoNonceSource } from "./adapters/crypto-nonce.js";
import { loadSettings } from "./adapters/env-settings.js";
import { processLog } from "./adapters/jsonl-log.js";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { createSnowballStemmer } from "./adapters/snowball-stemmer.js";
import {
  CONTENT_SERVER,
  NONCE_SOURCE,
  RUNTIME_INFO,
  SERVER_LOG,
  SETTINGS,
  STEMMER,
  type ServerLog,
  type Settings,
} from "./app/ports.js";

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
    { provide: STEMMER, useFactory: createSnowballStemmer },
    { provide: NONCE_SOURCE, useFactory: createCryptoNonceSource },
  ],
  exports: [RUNTIME_INFO, SETTINGS, CONTENT_SERVER, SERVER_LOG, STEMMER, NONCE_SOURCE],
})
export class CalibreCoreModule {}

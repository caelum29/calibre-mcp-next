// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Module } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server.js";
import { createCryptoNonceSource } from "./adapters/crypto-nonce.js";
import { loadSettings } from "./adapters/env-settings.js";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { createSnowballStemmer } from "./adapters/snowball-stemmer.js";
import { CONTENT_SERVER, NONCE_SOURCE, RUNTIME_INFO, SETTINGS, STEMMER, type Settings } from "./app/ports.js";

@Module({
  providers: [
    { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
    { provide: SETTINGS, useFactory: () => loadSettings(process.env) },
    { provide: CONTENT_SERVER, useFactory: (settings: Settings) => createContentServer(settings), inject: [SETTINGS] },
    { provide: STEMMER, useFactory: createSnowballStemmer },
    { provide: NONCE_SOURCE, useFactory: createCryptoNonceSource },
  ],
  exports: [RUNTIME_INFO, SETTINGS, CONTENT_SERVER, STEMMER, NONCE_SOURCE],
})
export class CalibreCoreModule {}

// The Read slice (ADR-0019): its tools and their use-cases. Never imports the Write module.
import { Module } from "@nestjs/common";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { toolProviders } from "./tools/registry.js";
import { bookOutlineSourceProvider } from "./tools/get-book-outline.tool.js";
import { searchInBookPortsProvider } from "./tools/search-in-book.tool.js";
import { statusPortsProvider } from "./tools/status.tool.js";

/** The Read Slice: its tool providers and the ports their use-cases need (ADR-0019). */
@Module({
  imports: [CalibreCoreModule],
  providers: [statusPortsProvider, searchInBookPortsProvider, bookOutlineSourceProvider, ...toolProviders],
})
export class ReadModule {}

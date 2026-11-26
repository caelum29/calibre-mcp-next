// The Read slice (ADR-0019): its tools and their use-cases. Never imports the Write module.
import { Module } from "@nestjs/common";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { toolProviders } from "./tools/registry.js";

@Module({
  imports: [CalibreCoreModule],
  providers: [...toolProviders],
})
export class ReadModule {}

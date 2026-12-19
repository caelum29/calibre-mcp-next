// ToolSchemas over @nestjs/mcp's registry: a tool's enum parameters, read once from its declared input
// schema. The tool call line and the SDK rejections extension summarise arguments with it (ADR-0020).
import { Inject, Injectable } from "@nestjs/common";
import { McpRegistry } from "@nestjs/mcp";
import type { ToolSchemas } from "../../app/ports/log.js";
import { enumParams } from "../kit/enum-params.js";

/** ToolSchemas read from the tools this server registers; a schema never changes while it runs. */
@Injectable()
export class RegistryToolSchemas implements ToolSchemas {
  readonly #enumKeys = new Map<string, ReadonlySet<string>>();

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(McpRegistry) private readonly registry: McpRegistry) {}

  enumKeys(tool: string): ReadonlySet<string> {
    let keys = this.#enumKeys.get(tool);
    if (keys === undefined) {
      keys = enumParams(this.registry.tools.find((t) => t.name === tool)?.inputSchema);
      this.#enumKeys.set(tool, keys);
    }
    return keys;
  }
}

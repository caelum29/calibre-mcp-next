// Which parameters of a tool take a closed set of values, read from its declared input schema. The
// arguments summary keeps only these strings verbatim (ADR-0020): a value's shape says nothing about
// whether it is free text, and a one-word author or tag must not reach the log.
import type { McpSchema } from "@nestjs/mcp";
import { z } from "zod";

// JSON Schema of a closed set: `enum` (z.enum), `const` (z.literal), a union of those, or an array of them.
const closedSet = z.union([z.object({ enum: z.array(z.json()) }), z.object({ const: z.json() })]);
const enumProperty = z.union([
  closedSet,
  z.object({ anyOf: z.array(closedSet) }),
  z.object({ oneOf: z.array(closedSet) }),
  z.object({ items: closedSet }),
]);
const objectSchema = z.object({ properties: z.record(z.string(), z.json()) });

/** The names of the parameters whose declared values form a closed set; none without a schema. */
export function enumParams(inputSchema: McpSchema | undefined): ReadonlySet<string> {
  if (inputSchema === undefined) return new Set();
  const json = objectSchema.safeParse(inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }));
  if (!json.success) return new Set();
  const names = Object.entries(json.data.properties).flatMap(([name, prop]) =>
    enumProperty.safeParse(prop).success ? [name] : [],
  );
  return new Set(names);
}

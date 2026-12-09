// The shape of one catalog scenario, apart from the index so a tool's file imports it without a cycle.
import type { Settings } from "../../../src/app/ports/runtime.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import type { FakeContentServer } from "../../fakes/fake-content-server.js";

export interface Scenario {
  title: string;
  tool: string;
  args: JsonObject;
  server: () => FakeContentServer;
  settings?: Settings;
  /** Other ports' fakes by DI token, such as the Book text source of a tool that reads inside a Book. */
  ports?: () => { token: symbol; value: object }[];
  /** What the call's `tool call` line names: the Library ID the tool resolved and the Book ids it acted on (#120). */
  logged: { libraryId?: string; bookIds?: (number | string)[] };
}

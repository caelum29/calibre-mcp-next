// Catalog scenarios of calibre_status; the order is the one the catalog property takes (its first is used).
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { fakeSettings } from "../../helpers.js";
import { twoLibraries, unreachable, NOTHING, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const asksLogin = () => {
  const server = twoLibraries();
  server.failWith({ code: "login_required", retryable: false, url: fakeSettings.serverUrl });
  return server;
};

export const statusScenarios: Scenario[] = [
  { title: "two Libraries", tool: "calibre_status", args: {}, server: twoLibraries, logged: NOTHING },
  {
    title: "basic login over a network, writes on",
    tool: "calibre_status",
    args: {},
    server: () => new FakeContentServer({ info: { authScheme: "basic" } }),
    settings: { ...fakeSettings, serverUrl: "http://calibre.lan:8080", writeEnabled: true },
    logged: NOTHING,
  },
  // #223: the Write access probe is a POST, sent on the read port, never a write port
  {
    title: "Calibre refuses writes, writes on",
    tool: "calibre_status",
    args: {},
    server: () =>
      new FakeContentServer({
        writeAccess: { access: "refused", reason: "Anonymous users are not allowed to make changes" },
      }),
    settings: WRITES_ON,
    logged: NOTHING,
  },
  { title: "Content Server unreachable", tool: "calibre_status", args: {}, server: unreachable, logged: NOTHING },
  // #870: an answered refusal, so the report says reachable
  { title: "Content Server asks for a login", tool: "calibre_status", args: {}, server: asksLogin, logged: NOTHING },
];

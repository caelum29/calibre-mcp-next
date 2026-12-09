// Catalog scenarios of calibre_cover_board; the order is the one the catalog property takes (its first is used).
import { fakeSettings } from "../../helpers.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { issueWidgetHandle } from "../../../src/domain/widget/widget-handle.js";
import { myBooks, pythonShelf, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const coverBoardScenarios: Scenario[] = [
  // The Widgets' app-only tools (#24), with handles signed by the connection's FakeSigner.
  {
    title: "a search's handle",
    tool: "calibre_cover_board",
    args: {
      handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [101, 102], label: "tags:python" }),
    },
    server: pythonShelf,
    logged: { ...MY, bookIds: [101, 102] },
  },
  {
    title: "garbage handle",
    tool: "calibre_cover_board",
    args: { handle: "garbage" },
    server: pythonShelf,
    logged: NOTHING,
  },
  {
    title: "Book summaries fail",
    tool: "calibre_cover_board",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [101] }) },
    server: () => {
      const server = pythonShelf();
      server.failSummariesWith({ code: "server_error", retryable: true, url: fakeSettings.serverUrl, status: 503 });
      return server;
    },
    logged: MY,
  },
];

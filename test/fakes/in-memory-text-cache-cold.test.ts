// The in-memory TextCache evicts the cold entries of a batch read as the file adapter does.
import { describeColdTextCache } from "../contracts/text-cache-cold.contract.js";
import { InMemoryTextCache } from "./in-memory-text-cache.js";

describeColdTextCache("in-memory fake", (maxBytes) => Promise.resolve(new InMemoryTextCache(maxBytes)));

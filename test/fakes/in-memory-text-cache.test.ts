// The in-memory TextCache keeps the port's promises, so use-case tests over it hold for the adapter.
import { describeTextCacheContract } from "../contracts/text-cache.contract.js";
import { InMemoryTextCache } from "./in-memory-text-cache.js";

describeTextCacheContract("in-memory fake", (maxBytes) => Promise.resolve(new InMemoryTextCache(maxBytes)));

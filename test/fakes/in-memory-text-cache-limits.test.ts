// The in-memory TextCache keeps the size-limit edges the file adapter keeps.
import { describeTextCacheLimits } from "../contracts/text-cache-limits.contract.js";
import { InMemoryTextCache } from "./in-memory-text-cache.js";

describeTextCacheLimits("in-memory fake", (maxBytes) => Promise.resolve(new InMemoryTextCache(maxBytes)));

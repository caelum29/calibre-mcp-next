// The fakes of the two model ports keep the contracts that the real models keep on the Mac.
import { ANSWERS, rerankerContract } from "../contracts/reranker.contract.js";
import { embedderContract } from "../contracts/embedder.contract.js";
import { FakeReranker } from "./fake-reranker.js";
import { hashEmbedder } from "./hash-embedder.js";

embedderContract(() => hashEmbedder);
rerankerContract(() => new FakeReranker((text) => (text === ANSWERS ? 0.9 : 0.1)));

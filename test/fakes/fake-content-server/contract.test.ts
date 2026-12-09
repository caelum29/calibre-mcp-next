import { describeContentServerContract } from "../../contracts/content-server.contract.js";
import { testLibraryFake } from "../test-library-fake.js";

describeContentServerContract("FakeContentServer", (writes) => Promise.resolve(testLibraryFake(writes)));

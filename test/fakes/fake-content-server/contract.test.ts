import { describeContentServerContract } from "../../contracts/content-server.contract.js";
import { testLibraryFake } from "../test-library-fake.js";

describeContentServerContract("FakeContentServer", (state) => Promise.resolve(testLibraryFake(state)));

// The in-memory Stemmer keeps the port's contract.
import { describeStemmerContract } from "../contracts/stemmer.contract.js";
import { createFakeStemmer } from "./fake-stemmer.js";

describeStemmerContract("in-memory fake", createFakeStemmer);

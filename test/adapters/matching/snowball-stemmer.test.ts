// The Snowball adapter keeps the Stemmer port's contract.
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { describeStemmerContract } from "../../contracts/stemmer.contract.js";

describeStemmerContract("Snowball", createSnowballStemmer);

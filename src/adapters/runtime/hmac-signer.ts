// The Signer port over HMAC-SHA256 (ADR-0019): the key comes from CALIBRE_MCP_SECRET, else from a
// key file generated in the Data directory (mode 0600) on first use, so every server process on one
// Data directory verifies what another signed. Nothing touches the disk before the first token.
import type { Signer } from "../../app/ports/runtime.js";
import type { DataDir } from "../../app/ports/storage.js";

/** Where the key comes from: the environment, else the Data directory. */
export interface HmacSignerInputs {
  env: NodeJS.ProcessEnv;
  dataDir: DataDir;
}

/** A {@link Signer} over HMAC-SHA256 with the key `inputs` name. */
export function createHmacSigner(inputs: HmacSignerInputs): Signer {
  return {
    sign: () => {
      throw new Error(`not implemented: sign ${inputs.dataDir.root()}`);
    },
    verify: () => {
      throw new Error(`not implemented: verify ${inputs.dataDir.root()}`);
    },
  };
}

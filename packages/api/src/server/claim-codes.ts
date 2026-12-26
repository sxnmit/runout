// The server's side of claim codes (decision 0046): a fresh code from the
// secure random source, and the hash it is stored and found by. The code
// itself never reaches the database, a log or an error report.

import { createHash, randomBytes } from "node:crypto";
import { CLAIM_CODE_BYTES, claimCodeFromBytes, claimCodeHashInput } from "@runout/domain/claims";

/** A new code: 40 bits from node's secure source. Tests pass their own bytes. */
export const newClaimCode = (bytes: () => Uint8Array = () => randomBytes(CLAIM_CODE_BYTES)) => claimCodeFromBytes(bytes());

/** The sha256 a normalized code is stored and found by (64 hex characters). */
export const claimCodeHash = (code: string) => createHash("sha256").update(claimCodeHashInput(code), "utf8").digest("hex");

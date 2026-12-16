/** The witness: an independent party that co-signs every entry of the DID logs it watches. */
import { createDidWebvhWitnessProof } from '@agentdid/sdk';
import type { AgentSigner, DidWebvhWitnessCollector } from '@agentdid/sdk';

// #region approve
export function witnessService(signer: AgentSigner): DidWebvhWitnessCollector {
  // Given the log as it is about to be published, it signs the newest entry.
  return async ({ log, witnessFile }) => [
    await createDidWebvhWitnessProof({ log, witnessFile, signer }),
  ];
}
// #endregion

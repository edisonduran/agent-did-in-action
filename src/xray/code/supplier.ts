/** The supplier's invoicing agent: it signs every invoice it issues. */
import { canonicalizeJson } from '@agentdid/sdk';
import type { AgentIdentity } from '@agentdid/sdk';
import type { SignedInvoice } from '../engine/types';
import type { AgentKeys } from './agent';

export async function signInvoice(
  identity: AgentIdentity,
  issuer: AgentKeys,
  invoice: Record<string, string>,
): Promise<SignedInvoice> {
  // #region sign
  // One fixed text for this JSON: the exact bytes that get signed.
  const payload = canonicalizeJson(invoice);
  const signature = await identity.signMessage(payload, issuer.privateKey);
  // The invoice travels with who signed it and with which key.
  return { did: issuer.did, keyId: issuer.keyId, payload, signature };
  // #endregion
}

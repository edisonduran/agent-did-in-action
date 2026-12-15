/** The company's payments agent: it checks the invoice it was sent, then signs the payment order. */
import type { AgentCapability, AgentDidClient, AgentIdentity } from '@agentdid/sdk';
import type { SignedInvoice, SignedRequest } from '../engine/types';

/** What an agent holds: its DID, the id of its key in the DID document, and the private half of that key. */
export interface AgentKeys {
  did: string;
  keyId: string;
  privateKey: string;
}

type UnsignedRequest = Omit<SignedRequest, 'headers'>;

// #region verifyInvoice
export async function invoiceIsAuthentic(
  client: AgentDidClient,
  invoice: SignedInvoice,
): Promise<boolean> {
  // Resolves the issuer's DID from the issuer's own host, verifies its log, and
  // checks the signature with the key the invoice names. Throws
  // `IdentityCompositionError` if that key may not sign for that DID.
  const { did, payload, signature, keyId } = invoice;
  return client.verifySignature(did, payload, signature, keyId);
}
// #endregion

// #region request
export function paymentRequest(url: string, payment: Record<string, string>) {
  return { method: 'POST', url, body: JSON.stringify(payment) };
}
// #endregion

export async function signRequest(
  identity: AgentIdentity,
  agent: AgentKeys,
  request: UnsignedRequest,
  capability?: AgentCapability,
): Promise<SignedRequest> {
  // #region sign
  // One call. It returns the header fields to add to the request: Agent-DID,
  // Date, Content-Digest, Signature-Input and Signature.
  const headers = await identity.signHttpRequest({
    method: request.method,
    url: request.url,
    body: request.body,
    agentDid: agent.did,
    verificationMethodId: agent.keyId,
    agentPrivateKey: agent.privateKey,
    expiresInSeconds: 300,
    // A delegated capability, if any. It travels in Agent-DID-Capability,
    // which the signature then covers too.
    ...(capability ? { capability } : {}),
  });
  return { ...request, headers };
  // #endregion
}

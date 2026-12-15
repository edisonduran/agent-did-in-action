/** The bank's API: the verifier. It trusts no header until the DID's own log proves it. */
import { AgentDidClient, InMemoryAgentRegistry, InMemoryNonceStore, WebvhDIDDocumentSource } from '@agentdid/sdk';
import type { NonceStore, WebvhDIDDocumentSourceConfig } from '@agentdid/sdk';
import type { SignedRequest } from '../engine/types';

type Fetch = WebvhDIDDocumentSourceConfig['fetchFn'];

export interface BankPolicy {
  allowedControllers: string[];
  nonceStore: NonceStore;
}

// #region resolver
export function bankVerifier(fetchFn: Fetch, clock: () => Date) {
  // A did:webvh DID names its own host: the bank fetches did.jsonl (and
  // did-witness.json) from there and verifies the whole log before it believes
  // any key. `fetchFn` is left out in production, where the SDK uses the
  // network. Here it reads the demo's in-memory web: the page makes no request.
  const source = new WebvhDIDDocumentSource({ fetchFn });
  const client = new AgentDidClient({ clock });
  client.useProductionResolver({
    registry: new InMemoryAgentRegistry(),
    documentSource: source,
    webvhDocumentSource: source,
    cacheTtlMs: 0, // read the log again for every request
  });
  return client;
}
// #endregion

// #region policy
export function bankPolicy(customers: string[], clock: () => Date): BankPolicy {
  const now = () => Math.floor(clock().getTime() / 1000);
  return {
    // The bank's customers. A valid signature from anyone else is refused.
    allowedControllers: customers,
    // Remembers each signature's nonce until that signature expires.
    nonceStore: new InMemoryNonceStore({ now }),
  };
}
// #endregion

// #region resolve
export async function lookUp(bank: AgentDidClient, agentDid: string) {
  // The agent's keys, from its verified log.
  const document = await bank.resolveDocument(agentDid);
  // Who answers for the agent: its controller, and that controller's own.
  const controllers = await bank.resolveControllerChain(agentDid);
  return { document, controllers };
}
// #endregion

export async function verifyPayment(bank: AgentDidClient, request: SignedRequest, policy: BankPolicy) {
  // #region verify
  // One call. `result.ok` decides; if false, `result.reason` says which check.
  const result = await bank.verifyHttpRequestSignatureDetailed({
    method: request.method,
    url: request.url,
    body: request.body,
    headers: request.headers,
    nonceStore: policy.nonceStore,
    allowedControllers: policy.allowedControllers,
  });
  // #endregion
  return result;
}

export async function verifyDelegatedPayment(
  bank: AgentDidClient,
  request: SignedRequest,
  policy: BankPolicy,
  owners: Record<string, string[]>,
) {
  // #region verifyCapability
  // The same checks, plus the capability the request carries: is it for this
  // URL and method, was it given to this agent, did the URL's owner grant it?
  const result = await bank.verifyHttpCapabilityInvocation({
    method: request.method,
    url: request.url,
    body: request.body,
    headers: request.headers,
    nonceStore: policy.nonceStore,
    allowedControllers: policy.allowedControllers,
    rootControllers: owners, // target URL -> the DIDs that may delegate it
  });
  // #endregion
  return result;
}

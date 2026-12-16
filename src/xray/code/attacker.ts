/**
 * The attacker. Everything it tries, as code: it can read and edit what travels, it controls a web
 * server, and for a while it holds the agent's private key. It never holds the organization's control key.
 */
import { canonicalizeJson } from '@agentdid/sdk';
import type { AgentDidClient, AgentIdentity } from '@agentdid/sdk';
import type { SignedInvoice, SignedRequest } from '../engine/types';
import { signRequest } from './agent';
import { createOrganization } from './company';
import { contentDigest } from './inside';
import { signInvoice } from './supplier';

type Changes = Record<string, string>;

// #region alterInvoice
export function alterInvoice(invoice: SignedInvoice, changes: Changes) {
  // Same signature, different content.
  const altered = { ...JSON.parse(invoice.payload), ...changes };
  return { ...invoice, payload: canonicalizeJson(altered) };
}
// #endregion

// #region forgeInvoice
export async function forgeInvoice(
  identity: AgentIdentity,
  ownPrivateKey: string,
  victimDid: string,
  invoice: Record<string, string>,
): Promise<SignedInvoice> {
  // A real signature, made with the attacker's own key, under the supplier's
  // DID and a key id the attacker made up.
  const claimed = { did: victimDid, keyId: `${victimDid}#key-2` };
  const keys = { ...claimed, privateKey: ownPrivateKey };
  return signInvoice(identity, keys, invoice);
}
// #endregion

// #region alterBody
export function alterBody(request: SignedRequest, changes: Changes) {
  // Same headers and signature, different body.
  const body = JSON.stringify({ ...JSON.parse(request.body), ...changes });
  return { ...request, headers: { ...request.headers }, body };
}
// #endregion

// #region fixDigest
export async function fixDigest(request: SignedRequest) {
  // Anyone can compute a hash: the header now matches the altered body.
  const digest = await contentDigest(request.body);
  const headers = { ...request.headers, 'Content-Digest': digest };
  return { ...request, headers };
}
// #endregion

// #region signAs
export async function signAs(
  identity: AgentIdentity,
  privateKey: string,
  victim: { did: string; keyId: string },
  request: Omit<SignedRequest, 'headers'>,
): Promise<SignedRequest> {
  // A well-formed request that names the victim's DID and key, signed with
  // whatever private key the attacker has.
  return signRequest(identity, { ...victim, privateKey }, request);
}
// #endregion

// #region twin
export function registerLookalike(client: AgentDidClient) {
  // Anyone can create a DID. This one is valid in every respect, on a domain
  // one letter away from the real one, and no witness watches its log.
  return createOrganization(client, {
    name: 'Oruanta Logística',
    domain: 'oruanta.example',
    agent: {
      path: 'tesorero-7',
      name: 'Tesorero-7',
      description: 'Supplier payments agent',
    },
  });
}
// #endregion

// #region swapKey
export function swapKeyInLog(didLog: string, realKey: string, ownKey: string) {
  // On the web server it controls: the agent's public key replaced with its
  // own, everywhere in did.jsonl.
  return didLog.split(realKey).join(ownKey);
}
// #endregion

// #region internalDid
export function internalDid(scid: string, internalHost: string): string {
  // A DID whose "host" is a machine inside the verifier's network: resolving it
  // would make the bank call that machine.
  return `did:webvh:${scid}:${internalHost}:admin`;
}
// #endregion

interface LogEntry {
  state: {
    verificationMethod: Array<Record<string, unknown>>;
    assertionMethod: string[];
    authentication: string[];
  };
}

// #region eraseRevocation
export function eraseRevocation(didLog: string): string {
  // Edits the newest entry of did.jsonl so the stolen key looks active again.
  const lines = didLog.trim().split('\n');
  const last = JSON.parse(lines[lines.length - 1]) as LogEntry;
  const stolen = last.state.verificationMethod[0];
  delete stolen.revoked;
  delete stolen.deactivated;
  last.state.assertionMethod.push(String(stolen.id));
  last.state.authentication.push(String(stolen.id));
  return `${[...lines.slice(0, -1), JSON.stringify(last)].join('\n')}\n`;
}
// #endregion

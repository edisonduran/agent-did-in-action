/**
 * Nothing in this file is needed to sign: `identity.signHttpRequest` already did all of it. These functions
 * open its result with the SDK's public helpers and the browser's own crypto, to show each value it holds.
 */
import {
  buildSignatureBase,
  decodePublicKeyMultibase,
  parseSignatureHeader,
  parseSignatureInputHeader,
  requestUrlFormProblem,
} from '@agentdid/sdk';
import type { SignedRequest } from '../engine/types';

const utf8 = new TextEncoder();

// #region url
export function urlProblem(url: string): string | undefined {
  // The verifier rebuilds @authority, @path and @query from the URL it
  // received, so the URL must already be normalized. `undefined` means it is.
  return requestUrlFormProblem(url);
}
// #endregion

// #region digest
export async function sha256(body: string): Promise<Uint8Array> {
  const hash = await crypto.subtle.digest('SHA-256', utf8.encode(body));
  return new Uint8Array(hash);
}
export async function contentDigest(body: string): Promise<string> {
  const hash = await sha256(body);
  return `sha-256=:${btoa(String.fromCharCode(...hash))}:`; // Content-Digest
}
// #endregion

// #region input
export function signatureInput(request: SignedRequest) {
  // `input.components`: what is signed, in order.
  // `input.params`: created, expires, nonce, keyid, alg, tag.
  const inputs = parseSignatureInputHeader(request.headers['Signature-Input']);
  const input = inputs.get('sig1');
  if (!input) throw new Error('The signed request has no sig1 signature');
  return input;
}
// #endregion

// #region base
export function signatureBase(request: SignedRequest): string {
  // The text that is actually signed: one line per covered component, then one
  // line with the parameters.
  const { method, url, headers } = request;
  return buildSignatureBase({ method, url, headers }, signatureInput(request));
}
// #endregion

// #region signature
export function signatureBytes(request: SignedRequest): Uint8Array {
  const signatures = parseSignatureHeader(request.headers['Signature']);
  return signatures.get('sig1') ?? new Uint8Array();
}
// #endregion

// #region byHand
export async function verifiesByHand(request: SignedRequest, key: string) {
  // The check a verifier does, here without the SDK: Ed25519 over the signature
  // base, with the public key from the DID document.
  const raw = new Uint8Array(decodePublicKeyMultibase(key));
  const ed = { name: 'Ed25519' };
  const pub = await crypto.subtle.importKey('raw', raw, ed, false, ['verify']);
  const signature = new Uint8Array(signatureBytes(request));
  const base = utf8.encode(signatureBase(request));
  return crypto.subtle.verify(ed, pub, signature, base);
}
// #endregion

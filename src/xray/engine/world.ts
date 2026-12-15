/**
 * X-ray heist: the world, on the published @agentdid/sdk.
 *
 * Three organizations (the company, its supplier, the attacker), one witness and one bank. Each party has
 * its own `AgentDidClient`, so nobody shares memory: the bank learns a DID the way a real verifier does, by
 * fetching `did.jsonl` (and `did-witness.json`) from the DID's host and verifying the whole log. The "web"
 * is an in-memory map of URL to file text, which is also what the attacker edits when it takes over a host.
 *
 * Every accept/reject in the demo is the return value of an SDK call. The demo only adds the evidence it
 * shows next to each stage (recomputed digests, parsed parameters, which log entry fails).
 */

import {
  AgentDidClient,
  AgentIdentity,
  InMemoryAgentRegistry,
  InMemoryNonceStore,
  LocalKeySigner,
  WebvhDIDDocumentSource,
  buildSignatureBase,
  createDidWebvhWitnessProof,
  decodePublicKeyMultibase,
  didKeyFromPublicKey,
  encodePublicKeyMultibase,
  parseSignatureHeader,
  parseSignatureInputHeader,
  requestUrlFormProblem,
} from '@agentdid/sdk';
import type { AgentCapability, DidDocument, NonceStore } from '@agentdid/sdk';
import type {
  Anatomy,
  Evidence,
  KeyRole,
  LogEntryView,
  LogView,
  SignedInvoice,
  SignedRequest,
  StageId,
  StageView,
  Verdict,
} from './types';

export const BANK_ORIGIN = 'https://api.bancocumbre.example';
export const PAYMENTS_URL = `${BANK_ORIGIN}/v1/payments`;
const SIGNATURE_LIFETIME_SECONDS = 300;

export interface Org {
  key: 'orvanta' | 'supplier' | 'attacker';
  /** The client the organization's DIDs were created in. */
  client: AgentDidClient;
  controllerSigner: LocalKeySigner;
  controllerDid: string;
  /** The controller's own key, listed under `capabilityDelegation` and `capabilityInvocation`. */
  controllerKeyId: string;
  controllerKey: string;
  did: string;
  keyId: string;
  privateKey: string;
  publicKey: string;
}

/** Per-scene scratch space: what earlier steps of the scene produced. */
export interface Scratch {
  invoice?: SignedInvoice;
  request?: SignedRequest;
  anatomy?: Anatomy;
  key2?: { privateKey: string; keyId: string };
  goodLog?: string;
  capability?: AgentCapability;
}

export interface World {
  witness: { signer: LocalKeySigner; did: string };
  orvanta: Org;
  supplier: Org;
  attacker: Org;
  /** The files as first published. Scenes start from a copy. */
  baseWeb: Map<string, string>;
  web: Map<string, string>;
  /** URLs the verifiers fetched since the list was last cleared. */
  fetched: string[];
  /** How far the bank's clock is ahead of real time. */
  offsetMs: number;
  /** The company's client for this scene: a fresh import of its published logs. */
  company: AgentDidClient;
  bank: AgentDidClient;
  agentVerifier: AgentDidClient;
  nonces: NonceStore;
  roles: Map<string, KeyRole>;
  baseRoles: Map<string, KeyRole>;
  paid: number;
  fraud: number;
  s: Scratch;
}

/* ---------- small helpers ---------- */

const encoder = new TextEncoder();
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const sha256 = async (text: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));

/** Where a did:webvh log lives (did:webvh v1.0 DID-to-HTTPS transformation). */
export function logUrl(did: string): string {
  const parts = did.split(':');
  const host = decodeURIComponent(parts[3] ?? '');
  const path = parts.length > 4 ? parts.slice(4).join('/') : '.well-known';
  return `https://${host}/${path}/did.jsonl`;
}
export const witnessUrl = (did: string): string => logUrl(did).replace(/did\.jsonl$/, 'did-witness.json');
export const fragment = (keyId: string): string => keyId.slice(keyId.indexOf('#') + 1);

function publish(web: Map<string, string>, client: AgentDidClient, did: string): void {
  web.set(logUrl(did), client.exportDidWebvhHistory(did));
  const witnessFile = client.exportDidWebvhWitnessFile(did);
  if (witnessFile) web.set(witnessUrl(did), witnessFile);
}
/** The company publishes the current log of its agent. */
export const publishAgentLog = (w: World): void => publish(w.web, w.company, w.orvanta.did);

/* ---------- creation ---------- */

async function createOrg(
  key: Org['key'],
  domain: string,
  orgName: string,
  agent: { path: string; name: string; description: string },
  witness: World['witness'] | undefined,
  web: Map<string, string>,
): Promise<Org> {
  const client = new AgentDidClient({
    collectWitnessProofs: async (request) =>
      witness
        ? [await createDidWebvhWitnessProof({ log: request.log, witnessFile: request.witnessFile, signer: witness.signer })]
        : [],
  });
  const [controllerSigner] = LocalKeySigner.generate();
  // The organization's own DID: self-controlled, its key able to endorse its agents and to delegate.
  const controller = await client.createAgent(controllerSigner, {
    name: orgName,
    signer: controllerSigner,
    webvh: { domain: `id.${domain}`, controllerDid: '{DID}', controllerSigner },
    additionalVerificationRelationships: ['capabilityInvocation', 'capabilityDelegation'],
  });
  const created = await client.createAgent(controllerSigner, {
    name: agent.name,
    description: agent.description,
    webvh: {
      domain: `agents.${domain}`,
      controllerDid: controller.document.id,
      controllerSigner,
      pathSegments: [agent.path],
      ...(witness ? { witness: { threshold: 1, witnesses: [witness.did] } } : {}),
    },
    additionalVerificationRelationships: ['capabilityInvocation'],
  });
  publish(web, client, controller.document.id);
  publish(web, client, created.document.id);
  const keyId = String(created.document.assertionMethod?.[0]);
  return {
    key,
    client,
    controllerSigner,
    controllerDid: controller.document.id,
    controllerKeyId: String(controller.document.capabilityDelegation?.[0]),
    controllerKey: encodePublicKeyMultibase(await controllerSigner.getPublicKey()),
    did: created.document.id,
    keyId,
    privateKey: created.agentPrivateKey,
    publicKey: created.document.verificationMethod.find((m) => m.id === keyId)?.publicKeyMultibase ?? '',
  };
}

function makeVerifier(w: World): AgentDidClient {
  const source = new WebvhDIDDocumentSource({
    fetchFn: async (url: string) => {
      w.fetched.push(url);
      const text = w.web.get(url);
      return text === undefined
        ? { ok: false, status: 404, text: async () => '' }
        : { ok: true, status: 200, text: async () => text };
    },
  });
  const client = new AgentDidClient({ clock: () => new Date(Date.now() + w.offsetMs) });
  // cacheTtlMs 0: this verifier re-fetches the log for every request, so a revocation takes effect at once.
  client.useProductionResolver({
    registry: new InMemoryAgentRegistry(),
    documentSource: source,
    webvhDocumentSource: source,
    cacheTtlMs: 0,
  });
  return client;
}

export async function createWorld(): Promise<World> {
  const [witnessSigner] = LocalKeySigner.generate();
  const witness = { signer: witnessSigner, did: didKeyFromPublicKey(await witnessSigner.getPublicKey()) };
  const baseWeb = new Map<string, string>();
  const orvanta = await createOrg('orvanta', 'orvanta.example', 'Orvanta Logística',
    { path: 'tesorero-7', name: 'Tesorero-7', description: 'Supplier payments agent' }, witness, baseWeb);
  const supplier = await createOrg('supplier', 'acerosnordica.example', 'Aceros Nórdica',
    { path: 'cobros', name: 'Cobros', description: 'Invoicing agent' }, witness, baseWeb);
  // One letter away from the real domain, and no witness: nobody vouches for this log but its owner.
  const attacker = await createOrg('attacker', 'oruanta.example', 'Oruanta Logística',
    { path: 'tesorero-7', name: 'Tesorero-7', description: 'Supplier payments agent' }, undefined, baseWeb);
  const baseRoles = new Map<string, KeyRole>([
    [orvanta.controllerKey, 'orvanta-control'],
    [orvanta.publicKey, 'orvanta-agent'],
    [supplier.controllerKey, 'supplier-control'],
    [supplier.publicKey, 'supplier-agent'],
    [attacker.controllerKey, 'attacker-control'],
    [attacker.publicKey, 'attacker-agent'],
    [encodePublicKeyMultibase(await witnessSigner.getPublicKey()), 'witness'],
  ]);
  const w = { witness, orvanta, supplier, attacker, baseWeb, baseRoles } as World;
  await resetWorld(w);
  return w;
}

/** Back to the moment after the identities were published: same DIDs, same keys, nothing else. */
export async function resetWorld(w: World): Promise<void> {
  w.web = new Map(w.baseWeb);
  w.fetched = [];
  w.offsetMs = 0;
  w.paid = 0;
  w.fraud = 0;
  w.s = {};
  w.roles = new Map(w.baseRoles);
  w.nonces = new InMemoryNonceStore({ now: () => Math.floor((Date.now() + w.offsetMs) / 1000) });
  w.bank = makeVerifier(w);
  w.agentVerifier = makeVerifier(w);
  const { witness } = w;
  w.company = new AgentDidClient({
    collectWitnessProofs: async (request) => [
      await createDidWebvhWitnessProof({ log: request.log, witnessFile: request.witnessFile, signer: witness.signer }),
    ],
  });
  await w.company.importDidWebvhHistory(w.baseWeb.get(logUrl(w.orvanta.controllerDid)) ?? '');
  await w.company.importDidWebvhHistory(
    w.baseWeb.get(logUrl(w.orvanta.did)) ?? '',
    w.baseWeb.get(witnessUrl(w.orvanta.did)),
  );
}

/* ---------- signing ---------- */

export interface SignOptions {
  body: string;
  method?: string;
  url?: string;
  /** Claim another DID / key id / private key than the signer's own (what an attacker does). */
  did?: string;
  keyId?: string;
  privateKey?: string;
  capability?: AgentCapability;
}

export async function signRequest(w: World, org: Org, o: SignOptions): Promise<SignedRequest> {
  const identity = new AgentIdentity({
    controllerSigner: org.controllerSigner,
    client: org.key === 'orvanta' ? w.company : org.client,
  });
  const method = o.method ?? 'POST';
  const url = o.url ?? PAYMENTS_URL;
  const headers = await identity.signHttpRequest({
    method,
    url,
    body: o.body,
    agentPrivateKey: o.privateKey ?? org.privateKey,
    agentDid: o.did ?? org.did,
    verificationMethodId: o.keyId ?? org.keyId,
    expiresInSeconds: SIGNATURE_LIFETIME_SECONDS,
    ...(o.capability ? { capability: o.capability } : {}),
  });
  return { method, url, body: o.body, headers };
}

/**
 * A payload signature (RFC-001 §6.2.3) over the invoice's canonical JSON. `claim` lets an attacker put
 * another DID and key id on a signature made with its own key.
 */
export async function signInvoice(org: Org, canonical: string, claim: { did?: string; keyId?: string } = {}): Promise<SignedInvoice> {
  const identity = new AgentIdentity({ controllerSigner: org.controllerSigner, client: org.client });
  return {
    did: claim.did ?? org.did,
    keyId: claim.keyId ?? org.keyId,
    payload: canonical,
    signature: await identity.signMessage(canonical, org.privateKey),
  };
}

/* ---------- anatomy of a signed request ---------- */

export async function contentDigest(body: string): Promise<string> {
  return `sha-256=:${toBase64(await sha256(body))}:`;
}

export async function dissect(req: SignedRequest, publicKeyMultibase: string): Promise<Anatomy> {
  const url = new URL(req.url);
  const digest = await sha256(req.body);
  const label = 'sig1';
  const input = parseSignatureInputHeader(req.headers['Signature-Input']).get(label);
  if (!input) throw new Error('The signed request has no sig1 signature');
  const base = buildSignatureBase({ method: req.method, url: req.url, headers: req.headers }, input);
  const baseLines = base.split('\n').map((line) => {
    const cut = line.indexOf(': ');
    return { name: line.slice(0, cut), value: line.slice(cut + 2) };
  });
  const param = (name: string): string | number => {
    const found = input.params.find(([k]) => k === name)?.[1];
    return typeof found === 'string' || typeof found === 'number' ? found : '';
  };
  const signature = parseSignatureHeader(req.headers['Signature']).get(label) ?? new Uint8Array();
  let crossCheck: Anatomy['crossCheck'] = 'unavailable';
  try {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(decodePublicKeyMultibase(publicKeyMultibase)), { name: 'Ed25519' }, false, ['verify']);
    crossCheck = (await crypto.subtle.verify('Ed25519', key, new Uint8Array(signature), encoder.encode(base))) ? 'ok' : 'failed';
  } catch {
    crossCheck = 'unavailable'; // this runtime has no Ed25519 in WebCrypto
  }
  const did = /^\w+="([^"]*)"/.exec(req.headers['Agent-DID'])?.[1] ?? '';
  const didParts = did.split(':');
  const head = [`${req.method} ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`, 'Content-Type: application/json'];
  for (const name of ['Agent-DID', 'Agent-DID-Capability', 'Date', 'Content-Digest', 'Signature-Input', 'Signature']) {
    if (req.headers[name]) head.push(`${name}: ${req.headers[name]}`);
  }
  return {
    method: req.method,
    url: req.url,
    authority: url.host,
    path: url.pathname,
    query: url.search || '?',
    urlProblem: requestUrlFormProblem(req.url),
    body: req.body,
    bodyBytes: encoder.encode(req.body).length,
    digestHex: toHex(digest),
    digestBase64: toBase64(digest),
    digestMatches: req.headers['Content-Digest'] === `sha-256=:${toBase64(digest)}:`,
    did,
    didParts: { scid: didParts[2] ?? '', host: didParts[3] ?? '', path: didParts.slice(4).join('/') },
    label,
    components: baseLines.slice(0, -1).map((l) => l.name),
    params: {
      created: Number(param('created')),
      expires: Number(param('expires')),
      nonce: String(param('nonce')),
      keyid: String(param('keyid')),
      alg: String(param('alg')),
      tag: String(param('tag')),
    },
    base,
    baseLines,
    baseBytes: encoder.encode(base).length,
    signatureHex: toHex(signature),
    crossCheck,
    publicKeyMultibase,
    headers: req.headers,
    wire: `${head.join('\n')}\n\n${req.body}`,
  };
}

/* ---------- reading a did:webvh log ---------- */

interface RawEntry {
  versionId: string;
  versionTime: string;
  parameters: { witness?: { witnesses?: unknown[] } };
  state: { verificationMethod?: Array<{ id: string; publicKeyMultibase?: string; deactivated?: string; revoked?: string }> };
  proof?: Array<{ verificationMethod?: string }>;
}

/**
 * Which entry of a served log the SDK refuses: each prefix is imported into a throwaway client, so the
 * verdict and the message are the SDK's own.
 */
async function diagnoseLog(text: string, witnessFile: string | undefined): Promise<{ brokenAt: number | null; message?: string }> {
  const lines = text.trim().split('\n');
  for (let n = 1; n <= lines.length; n++) {
    try {
      await new AgentDidClient().importDidWebvhHistory(`${lines.slice(0, n).join('\n')}\n`, witnessFile);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { brokenAt: n, message: message.replace(/^did:webvh log verification failed: /, '') };
    }
  }
  return { brokenAt: null };
}

export async function logView(
  w: World,
  did: string,
  o: { title: LogView['title']; verified: boolean; twinOf?: string; keySwap?: LogView['keySwap'] },
): Promise<LogView> {
  const text = w.web.get(logUrl(did)) ?? '';
  const witnessFile = w.web.get(witnessUrl(did));
  let raw: RawEntry[] = [];
  try {
    raw = text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as RawEntry);
  } catch {
    raw = [];
  }
  const approved = new Set<string>();
  try {
    for (const entry of JSON.parse(witnessFile ?? '[]') as Array<{ versionId: string }>) approved.add(entry.versionId);
  } catch {
    /* an unreadable witness file approves nothing */
  }
  const hasWitness = (raw[0]?.parameters.witness?.witnesses?.length ?? 0) > 0;
  const diagnosis = o.verified ? await diagnoseLog(text, witnessFile) : { brokenAt: null };
  const entries: LogEntryView[] = raw.map((entry, i) => {
    const n = i + 1;
    const signerKey = (entry.proof?.[0]?.verificationMethod ?? '').split('#')[1] ?? '';
    const broken = diagnosis.brokenAt;
    return {
      n,
      versionId: entry.versionId,
      versionTime: entry.versionTime,
      signer: w.roles.get(signerKey) ?? 'unknown',
      witnessed: hasWitness ? approved.has(entry.versionId) : null,
      keys: (entry.state.verificationMethod ?? []).map((m) => ({
        id: fragment(m.id),
        publicKey: m.publicKeyMultibase ?? '',
        state: m.revoked ? 'revoked' : m.deactivated ? 'retired' : 'active',
        role: w.roles.get(m.publicKeyMultibase ?? '') ?? 'unknown',
      })),
      ok: !o.verified ? null : broken === null || n < broken ? true : n === broken ? false : null,
      ...(o.verified && n === broken ? { sdkMessage: diagnosis.message } : {}),
    };
  });
  return { kind: 'log', title: o.title, did, url: logUrl(did), verified: o.verified, entries, twinOf: o.twinOf, keySwap: o.keySwap };
}

/* ---------- verification ---------- */

const PLAIN_STAGES: StageId[] = ['headers', 'digest', 'profile', 'time', 'resolve', 'key', 'signature', 'trust', 'replay'];
const CAPABILITY_STAGES: StageId[] = ['headers', 'digest', 'profile', 'time', 'capscope', 'resolve', 'key', 'signature', 'trust', 'capchain', 'replay'];

/** The stage each SDK reason belongs to, following the order of the SDK's checks. */
const STAGE_OF: Record<string, StageId> = {
  missing_headers: 'headers', url_not_normalized: 'headers', malformed_headers: 'headers',
  digest_mismatch: 'digest',
  tag_mismatch: 'profile', alg_unsupported: 'profile', params_missing: 'profile', components_missing: 'profile',
  components_order: 'profile', signed_component_missing: 'profile', keyid_not_bound: 'profile', did_not_allowed: 'profile',
  created_skew: 'time', expires_before_created: 'time', lifetime_exceeded: 'time', expired: 'time',
  capability_missing: 'capscope', capability_too_large: 'capscope', invoker_not_controller: 'capscope', target_mismatch: 'capscope',
  did_resolution_failed: 'resolve', controller_not_bound: 'resolve',
  keyid_not_authorized: 'key', key_purpose_violation: 'key',
  signature_invalid: 'signature', signature_false: 'signature',
  controller_not_allowed: 'trust',
  malformed_capability: 'capchain', unsupported_proof: 'capchain', chain_too_long: 'capchain', root_controller_unknown: 'capchain',
  attenuation_violation: 'capchain', delegator_mismatch: 'capchain', did_deactivated: 'capchain', key_not_authorized: 'capchain',
  action_not_allowed: 'capchain',
  nonce_replayed: 'replay',
};

const LITERAL_OR_LOCAL_HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i;

function stagesFrom(order: StageId[], failed: StageId | undefined, reason: string | undefined, ev: Partial<Record<StageId, Evidence>>): StageView[] {
  const failedAt = failed ? order.indexOf(failed) : -1;
  return order.map((id, i) => ({
    id,
    status: failedAt === -1 || i < failedAt ? 'pass' : i === failedAt ? 'fail' : 'skip',
    ...(i === failedAt && reason ? { reason } : {}),
    ev: ev[id] ?? {},
  }));
}

function evictAll(w: World, client: AgentDidClient, extra?: string): void {
  for (const org of [w.orvanta, w.supplier, w.attacker]) {
    client.evictCachedResolution(org.did);
    client.evictCachedResolution(org.controllerDid);
  }
  if (extra) client.evictCachedResolution(extra);
}

function orgOfController(w: World, controllerDid: string | undefined): string {
  return [w.orvanta, w.supplier, w.attacker].find((o) => o.controllerDid === controllerDid)?.key ?? 'unknown';
}

/** What the demo can show about why a DID did not resolve: a blocked target, or the entry the SDK refuses. */
async function resolutionEvidence(w: World, did: string, fetched: string[]): Promise<Evidence> {
  const host = decodeURIComponent(did.split(':')[3] ?? '');
  if (fetched.length === 0 && LITERAL_OR_LOCAL_HOST.test(host)) return { blocked: true, host, fetched: 0 };
  const text = w.web.get(logUrl(did));
  if (text === undefined) return { missing: true, fetched: fetched.length };
  const diagnosis = await diagnoseLog(text, w.web.get(witnessUrl(did)));
  return { brokenAt: diagnosis.brokenAt ?? undefined, sdkMessage: diagnosis.message, fetched: fetched.length };
}

async function keyEvidence(client: AgentDidClient, did: string, keyId: string): Promise<{ ev: Evidence; doc?: DidDocument }> {
  try {
    const doc = await client.resolveDocument(did);
    const method = (doc.verificationMethod ?? []).find((m) => m.id === keyId);
    const state = !method ? 'missing' : method.revoked ? 'revoked' : method.deactivated ? 'retired' : 'active';
    return { ev: { key: fragment(keyId), state, since: method?.revoked ?? method?.deactivated }, doc };
  } catch {
    return { ev: { key: fragment(keyId), state: 'unknown' } };
  }
}

/** The bank verifies an HTTP request. With `capability`, the endpoint requires a delegated capability (RFC-001 §6.7). */
export async function bankVerify(w: World, req: SignedRequest, o: { capability?: boolean } = {}): Promise<Verdict> {
  const did = /^\w+="([^"]*)"/.exec(req.headers['Agent-DID'] ?? '')?.[1] ?? '';
  evictAll(w, w.bank, did);
  w.fetched = [];
  const common = {
    method: req.method,
    url: req.url,
    body: req.body,
    headers: req.headers,
    nonceStore: w.nonces,
    allowedControllers: [w.orvanta.controllerDid],
  };
  const result = o.capability
    ? await w.bank.verifyHttpCapabilityInvocation({ ...common, rootControllers: { [PAYMENTS_URL]: [w.orvanta.controllerDid] } })
    : await w.bank.verifyHttpRequestSignatureDetailed(common);
  const fetched = [...w.fetched];
  const reason = result.ok ? undefined : result.reason;

  // Evidence shown next to each stage. None of it decides anything: the verdict above already did.
  const ev: Partial<Record<StageId, Evidence>> = {};
  let keyId = '';
  ev.headers = { did };
  ev.digest = { announced: req.headers['Content-Digest'] ?? '', computed: await contentDigest(req.body) };
  try {
    const input = parseSignatureInputHeader(req.headers['Signature-Input']).get('sig1');
    const param = (name: string) => input?.params.find(([k]) => k === name)?.[1];
    const nowSeconds = Math.floor((Date.now() + w.offsetMs) / 1000);
    keyId = String(param('keyid') ?? '');
    ev.profile = { components: input?.components.length ?? 0, tag: String(param('tag') ?? ''), alg: String(param('alg') ?? '') };
    ev.time = { age: nowSeconds - Number(param('created')), left: Number(param('expires')) - nowSeconds };
    ev.replay = { nonce: String(param('nonce') ?? '') };
    if (input) ev.signature = { baseBytes: encoder.encode(buildSignatureBase({ method: req.method, url: req.url, headers: req.headers }, input)).length };
  } catch {
    /* unreadable headers: the SDK already said so */
  }
  let failed = reason ? STAGE_OF[reason] ?? 'headers' : undefined;
  if (failed === 'resolve') {
    ev.resolve = await resolutionEvidence(w, did, fetched);
  } else if (!failed || PLAIN_STAGES.indexOf(failed) > PLAIN_STAGES.indexOf('resolve') || failed === 'capchain') {
    const text = w.web.get(logUrl(did)) ?? '';
    evictAll(w, w.bank, did);
    const key = await keyEvidence(w.bank, did, keyId);
    ev.resolve = { fetched: fetched.length, urls: fetched, entries: text.trim().split('\n').filter(Boolean).length, witnessed: w.web.has(witnessUrl(did)) };
    ev.key = key.ev;
    const controller = typeof key.doc?.controller === 'string' ? key.doc.controller : undefined;
    ev.trust = { org: orgOfController(w, controller), controller: controller ?? '' };
    // The SDK reports a signature by a retired or revoked key as `signature_invalid`. The DID document
    // shows which of the two it was, so the failure is drawn on the key, where it belongs.
    if (reason === 'signature_invalid' && (key.ev.state === 'revoked' || key.ev.state === 'retired')) failed = 'key';
  }
  if (o.capability) {
    const cap = w.s.capability;
    ev.capscope = { target: cap?.invocationTarget ?? '', url: req.url.split('?')[0] };
    ev.capchain = { method: req.method, allowed: cap?.allowedAction ?? [], delegator: orgOfController(w, cap?.proof.verificationMethod.split('#')[0]) };
  }
  return {
    checker: 'bank',
    sdkCall: o.capability ? 'verifyHttpCapabilityInvocation' : 'verifyHttpRequestSignatureDetailed',
    ok: result.ok,
    reason,
    stages: stagesFrom(o.capability ? CAPABILITY_STAGES : PLAIN_STAGES, failed, reason, ev),
  };
}

/** The agent verifies a signed invoice before acting on it. */
export async function agentVerifyInvoice(w: World, invoice: SignedInvoice): Promise<Verdict> {
  evictAll(w, w.agentVerifier, invoice.did);
  w.fetched = [];
  let ok = false;
  let reason: string | undefined;
  try {
    ok = await w.agentVerifier.verifySignature(invoice.did, invoice.payload, invoice.signature, invoice.keyId);
    // `verifySignature` answers true or false; the demo names the false "signature_false".
    if (!ok) reason = 'signature_false';
  } catch (error) {
    // IdentityCompositionError carries the reason (for example key_purpose_violation).
    reason = (error as { reason?: string }).reason ?? (error instanceof Error ? error.name : 'error');
  }
  const fetched = [...w.fetched];
  const ev: Partial<Record<StageId, Evidence>> = {};
  let failed: StageId | undefined = reason ? STAGE_OF[reason] ?? 'resolve' : undefined;
  evictAll(w, w.agentVerifier, invoice.did);
  const key = await keyEvidence(w.agentVerifier, invoice.did, invoice.keyId);
  if (key.ev.state === 'unknown') {
    failed = reason ? 'resolve' : failed;
    ev.resolve = await resolutionEvidence(w, invoice.did, fetched);
  } else {
    const text = w.web.get(logUrl(invoice.did)) ?? '';
    ev.resolve = { fetched: fetched.length, urls: fetched, entries: text.trim().split('\n').filter(Boolean).length, witnessed: w.web.has(witnessUrl(invoice.did)) };
  }
  ev.key = key.ev;
  ev.signature = { payloadBytes: encoder.encode(invoice.payload).length };
  return { checker: 'agent', sdkCall: 'verifySignature', ok, reason, stages: stagesFrom(['resolve', 'key', 'signature'], failed, reason, ev) };
}

/**
 * X-ray heist: language-neutral view model.
 *
 * The engine (world + story) produces `View` objects made of data only: DIDs, header values, reason codes,
 * evidence numbers. Every sentence the audience reads lives in `src/xray/i18n`, so the Spanish and English
 * versions render the same run of the same SDK calls.
 */

import type { AgentCapability } from '@agentdid/sdk';

export type NodeId = 'ctrl' | 'host' | 'wit' | 'agent' | 'net' | 'bank' | 'sup' | 'hack' | 'ledger';

/** Who holds a key, as far as the story is concerned. */
export type KeyRole =
  | 'orvanta-control'
  | 'orvanta-agent'
  | 'orvanta-agent-2'
  | 'supplier-control'
  | 'supplier-agent'
  | 'attacker-control'
  | 'attacker-agent'
  | 'witness'
  | 'unknown';

export interface SignedRequest {
  method: string;
  url: string;
  body: string;
  headers: Record<string, string>;
}

/** Every intermediate value between "the agent decided to pay" and the bytes on the wire. */
export interface Anatomy {
  method: string;
  url: string;
  authority: string;
  path: string;
  query: string;
  /** `undefined` when the SDK accepts the URL as normalized. */
  urlProblem: string | undefined;
  body: string;
  bodyBytes: number;
  digestHex: string;
  digestBase64: string;
  /** True when the demo's own SHA-256 equals the `Content-Digest` the SDK produced. */
  digestMatches: boolean;
  did: string;
  didParts: { scid: string; host: string; path: string };
  label: string;
  /** Covered components, serialized as they appear in `Signature-Input`. */
  components: string[];
  params: { created: number; expires: number; nonce: string; keyid: string; alg: string; tag: string };
  /** The RFC 9421 signature base, from the SDK's `buildSignatureBase`. */
  base: string;
  baseLines: Array<{ name: string; value: string }>;
  baseBytes: number;
  signatureHex: string;
  /** Independent check of the SDK's signature with the browser's own Ed25519 (WebCrypto). */
  crossCheck: 'ok' | 'failed' | 'unavailable';
  publicKeyMultibase: string;
  headers: Record<string, string>;
  /** The request exactly as it goes on the wire. */
  wire: string;
}

export type StageId =
  | 'headers'
  | 'digest'
  | 'profile'
  | 'time'
  | 'capscope'
  | 'resolve'
  | 'key'
  | 'signature'
  | 'trust'
  | 'capchain'
  | 'replay';

export type Evidence = Record<string, string | number | boolean | string[] | undefined>;

export interface StageView {
  id: StageId;
  status: 'pass' | 'fail' | 'skip';
  /** The SDK's reason code, on the stage it belongs to. */
  reason?: string;
  ev: Evidence;
}

export interface Verdict {
  /** Who checks: the bank (HTTP request) or the agent (a signed invoice). */
  checker: 'bank' | 'agent';
  /** The SDK call that produced `ok` / `reason`. */
  sdkCall: string;
  ok: boolean;
  reason?: string;
  /** What that call returned or threw, untouched. */
  returned: Returned;
  stages: StageView[];
}

/** The outcome of an SDK call, as the code panel prints it. */
export type Returned = { value: unknown } | { thrown: { name: string; reason?: string } };

/** The source files of `src/xray/code`, one per party. */
export type CodeFile = 'company' | 'witness' | 'supplier' | 'agent' | 'inside' | 'bank' | 'attacker';

/** The code a step ran: `#region`s of one file and, for a check, what the SDK answered. */
export interface CodeRef {
  file: CodeFile;
  regions: string[];
  returned?: Returned;
}

export interface LogEntryView {
  n: number;
  versionId: string;
  versionTime: string;
  signer: KeyRole;
  /** `null` when the log names no witness. */
  witnessed: boolean | null;
  keys: Array<{ id: string; publicKey: string; state: 'active' | 'retired' | 'revoked'; role: KeyRole }>;
  /** `true` verified, `false` this is where the SDK stops, `null` not evaluated. */
  ok: boolean | null;
  /** The SDK's own error message for the entry that fails. */
  sdkMessage?: string;
}

export interface LogView {
  kind: 'log';
  title: 'own' | 'served' | 'bank' | 'impostor' | 'org';
  did: string;
  url: string;
  verified: boolean;
  entries: LogEntryView[];
  /** Shown next to the DID of an impostor, to compare. */
  twinOf?: string;
  /** A public key the attacker replaced in the served file. */
  keySwap?: { from: string; to: string };
}

export interface SignedInvoice {
  did: string;
  keyId: string;
  /** RFC 8785 canonical JSON: the exact bytes that were signed. */
  payload: string;
  signature: string;
}

export interface KeyCard {
  role: KeyRole;
  publicKey: string;
  note: 'hsm' | 'in-agent' | 'stolen' | 'still-hsm';
}

export type PlateA =
  | { kind: 'cast' }
  | { kind: 'keys'; keys: KeyCard[] }
  | { kind: 'policy'; controllerDid: string }
  | LogView
  | { kind: 'invoice'; invoice: SignedInvoice; changed?: string[]; original?: Record<string, string> }
  | { kind: 'toolcall'; call: { name: string; args: Record<string, string> }; injected?: boolean }
  | { kind: 'build'; an: Anatomy; upTo: BuildPart; fresh?: BuildPart }
  | { kind: 'wire'; an: Anatomy }
  | {
      kind: 'http';
      req: SignedRequest;
      changedBody?: string[];
      original?: Record<string, string>;
      changedHeaders?: string[];
      note?: 'exact-copy' | 'later-copy' | 'stolen-key' | 'internal-did' | 'injected';
      twinOf?: string;
    }
  | { kind: 'capability'; cap: AgentCapability; delegator: string }
  | { kind: 'summary'; scores: Score[] };

/** Parts of the request, in the order the agent produces them. */
export type BuildPart = 'request' | 'digest' | 'date' | 'did' | 'input' | 'signature';

export type OpId =
  | 'decide'
  | 'request'
  | 'url'
  | 'digest'
  | 'date'
  | 'did'
  | 'components'
  | 'params'
  | 'base'
  | 'sign'
  | 'wire';

export type PlateB =
  | { kind: 'none' }
  | { kind: 'legend' }
  | { kind: 'limits' }
  | { kind: 'op'; op: OpId; an?: Anatomy }
  | { kind: 'json'; title: 'did-document' | 'capability' | 'revoked-key' | 'controller-document'; json: unknown }
  | { kind: 'files'; files: Array<{ url: string; bytes: number }> }
  | { kind: 'fetch'; urls: string[] }
  | { kind: 'checks'; verdict: Verdict };

export interface Score {
  /** Attack number (1 to 7); 0 for the legitimate payment. */
  attack: number;
  id: string;
  ok: boolean;
  checker: 'bank' | 'agent';
  stage?: StageId;
  reason?: string;
}

export interface View {
  a: PlateA;
  b: PlateB;
  focus?: NodeId[];
  /** Nodes the attacker has compromised at this step. */
  hit?: NodeId[];
  /** Path of the envelope across the stage. */
  move?: NodeId[];
  packet?: 'ok' | 'evil';
  /** Overrides of a node's "inside" line (i18n key). */
  organs?: Partial<Record<NodeId, string>>;
  stamp?: { node: NodeId; ok: boolean };
  /** Requests the bank has accepted, and how many of those were the attacker's. */
  paid: number;
  fraud: number;
  /** Minutes the bank's clock is ahead of real time (only the replay scene moves it). */
  bankClockAheadMin: number;
  score?: Score;
  /** The SDK code this step ran, in the order it ran. Empty when the step calls nothing. */
  code: CodeRef[];
}

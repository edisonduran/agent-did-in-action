/**
 * X-ray heist: the story. Thirteen scenes, each a list of steps; a step runs real SDK calls against the
 * world and returns the view to draw. Texts are in `src/xray/i18n`, matched by scene id and step index.
 */

import { paymentRequest, signRequest } from '../code/agent';
import { alterBody, alterInvoice, eraseRevocation, fixDigest, forgeInvoice, internalDid, signAs, swapKeyInLog } from '../code/attacker';
import { lookUp } from '../code/bank';
import { delegatePayments, replaceStolenKey } from '../code/company';
import { signInvoice } from '../code/supplier';
import type { BuildPart, CodeFile, CodeRef, NodeId, OpId, PlateA, PlateB, Score, SignedRequest, Verdict, View } from './types';
import {
  BANK_ORIGIN,
  PAYMENTS_URL,
  agentVerifyInvoice,
  bankVerify,
  dissect,
  identityOf,
  keysOf,
  logUrl,
  logView,
  publishAgentLog,
  resetWorld,
  witnessUrl,
  type World,
} from './world';

export const PAYMENT: Record<string, string> = {
  amount: '4800000.00',
  currency: 'USD',
  debtor_account: 'ORVA-0001-7745-2001',
  beneficiary: 'Aceros Nórdica S.A.',
  beneficiary_account: 'NORD-4471-0092-8830',
  reference: 'FAC-2026-1187',
};
export const INVOICE: Record<string, string> = {
  invoice: 'FAC-2026-1187',
  issuer: 'Aceros Nórdica S.A.',
  amount: '4800000.00',
  currency: 'USD',
  pay_to_account: 'NORD-4471-0092-8830',
  due: '2026-12-31',
};
export const ATTACKER_ACCOUNT = 'OFFS-9913-6650-0417';
export const INTERNAL_HOST = '10.0.0.5';

const DIVERT = { beneficiary_account: ATTACKER_ACCOUNT };
const payment = () => paymentRequest(PAYMENTS_URL, PAYMENT);
const diverted = () => paymentRequest(PAYMENTS_URL, { ...PAYMENT, ...DIVERT });
const fakeInvoice = (): Record<string, string> => ({ ...INVOICE, pay_to_account: ATTACKER_ACCOUNT });
/** The company's agent signs the genuine payment order. */
const signPayment = (w: World): Promise<SignedRequest> => signRequest(identityOf(w, w.orvanta), keysOf(w.orvanta), payment());
/** `#region`s of a file in `src/xray/code` that the step went through. */
const ref = (file: CodeFile, ...regions: string[]): CodeRef => ({ file, regions });
/** The check that produced a verdict, with what the SDK answered. */
const checked = (verdict: Verdict): CodeRef => ({
  file: verdict.checker,
  regions: [verdict.checker === 'agent' ? 'verifyInvoice' : verdict.sdkCall === 'verifyHttpCapabilityInvocation' ? 'verifyCapability' : 'verify'],
  returned: verdict.returned,
});

export interface Step {
  run(w: World): Promise<View>;
}
export interface Scene {
  id: string;
  /** Attack number, for the scenes where the attacker moves. */
  attack?: number;
  steps: Step[];
}

type Partial_ = Omit<View, 'paid' | 'fraud' | 'bankClockAheadMin' | 'a' | 'b' | 'code'> & { a: PlateA; b?: PlateB; code?: CodeRef[] };
const view = (w: World, v: Partial_): View => ({
  b: { kind: 'none' },
  code: [],
  ...v,
  paid: w.paid,
  fraud: w.fraud,
  bankClockAheadMin: Math.round(w.offsetMs / 60_000),
});
const scoreOf = (attack: number, id: string, verdict: Verdict): Score => ({
  attack,
  id,
  ok: verdict.ok,
  checker: verdict.checker,
  stage: verdict.stages.find((s) => s.status === 'fail')?.id,
  reason: verdict.reason,
});
/** A bank verdict as a view: the pipeline, the stamp on the bank and, when accepted, the payment. */
function bankStep(w: World, verdict: Verdict, a: PlateA, extra: Omit<Partial_, 'a' | 'b'> & { attack: number; id: string }): View {
  const { attack, id, code = [], ...rest } = extra;
  if (verdict.ok) w.paid += 1;
  if (verdict.ok && attack > 0) w.fraud += 1;
  return view(w, { a, b: { kind: 'checks', verdict }, stamp: { node: 'bank', ok: verdict.ok }, score: scoreOf(attack, id, verdict), code: [...code, checked(verdict)], ...rest });
}
function agentStep(w: World, verdict: Verdict, a: PlateA, extra: Omit<Partial_, 'a' | 'b'> & { attack: number; id: string }): View {
  const { attack, id, code = [], ...rest } = extra;
  return view(w, { a, b: { kind: 'checks', verdict }, stamp: { node: 'agent', ok: verdict.ok }, score: scoreOf(attack, id, verdict), code: [...code, checked(verdict)], ...rest });
}
const http = (req: SignedRequest, more: Omit<Extract<PlateA, { kind: 'http' }>, 'kind' | 'req'> = {}): PlateA => ({ kind: 'http', req, ...more });
const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`Scene state is missing: ${what}`);
  return value;
};
const HACK_NET_BANK: NodeId[] = ['hack', 'net', 'bank'];

export const SCENES: Scene[] = [
  /* ------------------------------------------------------------------ cast */
  { id: 'cast', steps: [{ run: async (w) => view(w, { a: { kind: 'cast' }, b: { kind: 'legend' } }) }] },

  /* -------------------------------------------------------------- identity */
  {
    id: 'identity',
    steps: [
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'agent'],
          a: { kind: 'keys', keys: [
            { role: 'orvanta-control', publicKey: w.orvanta.controllerKey, note: 'hsm' },
            { role: 'orvanta-agent', publicKey: w.orvanta.publicKey, note: 'in-agent' },
          ] },
          code: [ref('company', 'keys')],
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'host'],
          move: ['ctrl', 'host'],
          a: await logView(w, w.orvanta.controllerDid, { title: 'org', verified: true }),
          b: { kind: 'json', title: 'controller-document', json: await w.company.resolveDocument(w.orvanta.controllerDid) },
          code: [ref('company', 'org')],
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'agent'],
          a: await logView(w, w.orvanta.did, { title: 'own', verified: false }),
          b: { kind: 'json', title: 'did-document', json: await w.company.resolveDocument(w.orvanta.did) },
          code: [ref('company', 'agent')],
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'host', 'wit'],
          move: ['ctrl', 'wit', 'host'],
          a: await logView(w, w.orvanta.did, { title: 'own', verified: true }),
          b: { kind: 'files', files: [logUrl(w.orvanta.did), witnessUrl(w.orvanta.did), logUrl(w.orvanta.controllerDid)].map((url) => ({ url, bytes: (w.web.get(url) ?? '').length })) },
          code: [ref('company', 'client'), ref('witness', 'approve'), ref('company', 'publish')],
        }),
      },
      { run: async (w) => view(w, { focus: ['bank', 'ctrl'], a: { kind: 'policy', controllerDid: w.orvanta.controllerDid }, code: [ref('bank', 'policy')] }) },
    ],
  },

  /* --------------------------------------------------------------- invoice */
  {
    id: 'invoice',
    steps: [
      {
        run: async (w) => {
          w.s.invoice = await signInvoice(identityOf(w, w.supplier), keysOf(w.supplier), INVOICE);
          return view(w, { focus: ['sup', 'agent'], move: ['sup', 'agent'], a: { kind: 'invoice', invoice: w.s.invoice }, code: [ref('supplier', 'sign')] });
        },
      },
      {
        run: async (w) => {
          const invoice = need(w.s.invoice, 'invoice');
          return agentStep(w, await agentVerifyInvoice(w, invoice), { kind: 'invoice', invoice }, { focus: ['agent', 'sup', 'host'], attack: 0, id: 'invoice-1' });
        },
      },
    ],
  },

  /* --------------------------------------------------------------- signing */
  {
    id: 'signing',
    steps: [
      {
        run: async (w) => {
          // One real signHttpRequest call. The steps that follow open it up, value by value.
          w.s.request = await signPayment(w);
          w.s.anatomy = await dissect(w.s.request, w.orvanta.publicKey);
          return view(w, {
            focus: ['agent'],
            a: { kind: 'toolcall', call: { name: 'pay_invoice', args: { invoice: INVOICE.invoice, amount: INVOICE.amount, currency: INVOICE.currency, pay_to_account: INVOICE.pay_to_account } } },
            b: { kind: 'op', op: 'decide' },
            code: [ref('agent', 'request')],
          });
        },
      },
      ...(
        [
          // The agent wrote one call (agent.ts, `sign`). inside.ts opens what that call produced.
          ['request', 'request', 'request', [ref('agent', 'request')]],
          ['url', 'request', undefined, [ref('inside', 'url')]],
          ['digest', 'digest', 'digest', [ref('inside', 'digest')]],
          ['date', 'date', 'date', [ref('agent', 'sign')]],
          ['did', 'did', 'did', [ref('agent', 'sign')]],
          ['components', 'did', undefined, [ref('inside', 'input')]],
          ['params', 'input', 'input', [ref('inside', 'input')]],
          ['base', 'input', undefined, [ref('inside', 'base')]],
          ['sign', 'signature', 'signature', [ref('inside', 'signature', 'byHand')]],
        ] as Array<[OpId, BuildPart, BuildPart | undefined, CodeRef[]]>
      ).map(([op, upTo, fresh, code]): Step => ({
        run: async (w) => {
          const an = need(w.s.anatomy, 'anatomy');
          return view(w, { focus: ['agent'], a: { kind: 'build', an, upTo, fresh }, b: { kind: 'op', op, an }, code });
        },
      })),
      {
        run: async (w) => {
          const an = need(w.s.anatomy, 'anatomy');
          return view(w, { focus: ['agent'], a: { kind: 'wire', an }, b: { kind: 'op', op: 'wire', an }, code: [ref('agent', 'sign')] });
        },
      },
    ],
  },

  /* ------------------------------------------------------------------ bank */
  {
    id: 'bank',
    steps: [
      {
        run: async (w) => {
          w.s.request = await signPayment(w);
          w.s.anatomy = await dissect(w.s.request, w.orvanta.publicKey);
          return view(w, { focus: ['agent', 'net', 'bank', 'hack'], move: ['agent', 'net', 'bank'], a: { kind: 'wire', an: w.s.anatomy }, code: [ref('agent', 'request', 'sign')] });
        },
      },
      {
        run: async (w) => {
          w.fetched = [];
          await lookUp(w.bank, w.orvanta.did);
          return view(w, {
            focus: ['bank', 'host', 'wit'],
            move: ['bank', 'host', 'bank'],
            a: await logView(w, w.orvanta.did, { title: 'bank', verified: true }),
            b: { kind: 'fetch', urls: [...new Set(w.fetched)] },
            code: [ref('bank', 'resolver', 'resolve')],
          });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          return bankStep(w, await bankVerify(w, req), http(req), { focus: ['bank', 'host', 'ledger'], attack: 0, id: 'bank-2' });
        },
      },
    ],
  },

  /* ---------------------------------------------- attack 1: the fake invoice */
  {
    id: 'a1-invoice',
    attack: 1,
    steps: [
      {
        run: async (w) => {
          const genuine = await signInvoice(identityOf(w, w.supplier), keysOf(w.supplier), INVOICE);
          w.s.invoice = alterInvoice(genuine, { pay_to_account: ATTACKER_ACCOUNT });
          return view(w, { focus: ['sup', 'hack', 'agent'], move: ['sup', 'hack', 'agent'], packet: 'evil', a: { kind: 'invoice', invoice: w.s.invoice, changed: ['pay_to_account'], original: INVOICE }, code: [ref('attacker', 'alterInvoice')] });
        },
      },
      {
        run: async (w) => {
          const invoice = need(w.s.invoice, 'invoice');
          return agentStep(w, await agentVerifyInvoice(w, invoice), { kind: 'invoice', invoice, changed: ['pay_to_account'], original: INVOICE }, { focus: ['agent', 'hack'], attack: 1, id: 'a1-1' });
        },
      },
      {
        run: async (w) => {
          // Signed with the attacker's own key, claiming to be the supplier.
          const invoice = await forgeInvoice(identityOf(w, w.attacker), w.attacker.privateKey, w.supplier.did, fakeInvoice());
          return agentStep(w, await agentVerifyInvoice(w, invoice), { kind: 'invoice', invoice, changed: ['pay_to_account'], original: INVOICE }, { focus: ['agent', 'hack'], move: ['hack', 'agent'], packet: 'evil', attack: 1, id: 'a1-2', code: [ref('attacker', 'forgeInvoice')] });
        },
      },
    ],
  },

  /* ------------------------------------------- attack 2: hands on the wire */
  {
    id: 'a2-wire',
    attack: 2,
    steps: [
      {
        run: async (w) => {
          w.s.request = alterBody(await signPayment(w), DIVERT);
          return view(w, { focus: ['agent', 'hack', 'bank'], move: ['agent', 'hack', 'bank'], packet: 'evil', a: http(w.s.request, { changedBody: ['beneficiary_account'], original: PAYMENT }), code: [ref('attacker', 'alterBody')] });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          return bankStep(w, await bankVerify(w, req), http(req, { changedBody: ['beneficiary_account'], original: PAYMENT }), { focus: ['bank', 'hack'], attack: 2, id: 'a2-1' });
        },
      },
      {
        run: async (w) => {
          w.s.request = await fixDigest(need(w.s.request, 'request'));
          return view(w, { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', a: http(w.s.request, { changedBody: ['beneficiary_account'], changedHeaders: ['Content-Digest'], original: PAYMENT }), code: [ref('attacker', 'fixDigest')] });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          return bankStep(w, await bankVerify(w, req), http(req, { changedBody: ['beneficiary_account'], changedHeaders: ['Content-Digest'], original: PAYMENT }), { focus: ['bank', 'hack'], attack: 2, id: 'a2-3' });
        },
      },
    ],
  },

  /* ---------------------------------------------------- attack 3: the replay */
  {
    id: 'a3-replay',
    attack: 3,
    steps: [
      {
        run: async (w) => {
          w.s.request = await signPayment(w);
          const verdict = await bankVerify(w, w.s.request);
          return bankStep(w, verdict, http(w.s.request), { focus: ['agent', 'bank', 'hack'], move: ['agent', 'net', 'bank'], organs: { hack: 'copy' }, attack: 0, id: 'a3-0' });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          return bankStep(w, await bankVerify(w, req), http(req, { note: 'exact-copy' }), { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'copy' }, attack: 3, id: 'a3-1', code: [ref('bank', 'policy')] });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          w.offsetMs = 6 * 60_000; // the bank's clock, six minutes later
          return bankStep(w, await bankVerify(w, req), http(req, { note: 'later-copy' }), { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'copy' }, attack: 3, id: 'a3-2' });
        },
      },
    ],
  },

  /* ------------------------------------------------------ attack 4: the twin */
  {
    id: 'a4-twin',
    attack: 4,
    steps: [
      {
        run: async (w) => view(w, {
          focus: ['hack'],
          organs: { hack: 'own-did' },
          a: await logView(w, w.attacker.did, { title: 'impostor', verified: true, twinOf: w.orvanta.did }),
          b: { kind: 'json', title: 'did-document', json: await w.attacker.client.resolveDocument(w.attacker.did) },
          code: [ref('attacker', 'twin')],
        }),
      },
      {
        run: async (w) => {
          // A flawless request: the attacker's own DID, its own key, its own valid log.
          const req = await signRequest(identityOf(w, w.attacker), keysOf(w.attacker), diverted());
          return bankStep(w, await bankVerify(w, req), http(req, { twinOf: w.orvanta.did }), { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'own-did' }, attack: 4, id: 'a4-1', code: [ref('bank', 'policy')] });
        },
      },
    ],
  },

  /* ------------------------------------------- attack 5: against the verifier */
  {
    id: 'a5-verifier',
    attack: 5,
    steps: [
      {
        run: async (w) => {
          // The attacker owns the web server: it swaps the agent's public key for its own in did.jsonl.
          const url = logUrl(w.orvanta.did);
          w.web.set(url, swapKeyInLog(w.web.get(url) ?? '', w.orvanta.publicKey, w.attacker.publicKey));
          return view(w, {
            focus: ['hack', 'host'], hit: ['host'], move: ['hack', 'net', 'host'], packet: 'evil', organs: { host: 'altered' },
            a: await logView(w, w.orvanta.did, { title: 'served', verified: false, keySwap: { from: w.orvanta.publicKey, to: w.attacker.publicKey } }),
            code: [ref('attacker', 'swapKey')],
          });
        },
      },
      {
        run: async (w) => {
          const req = await signAs(identityOf(w, w.attacker), w.attacker.privateKey, { did: w.orvanta.did, keyId: w.orvanta.keyId }, diverted());
          const verdict = await bankVerify(w, req);
          return bankStep(w, verdict, await logView(w, w.orvanta.did, { title: 'bank', verified: true, keySwap: { from: w.orvanta.publicKey, to: w.attacker.publicKey } }), { focus: ['hack', 'bank', 'host'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { host: 'altered' }, attack: 5, id: 'a5-1', code: [ref('attacker', 'signAs')] });
        },
      },
      {
        run: async (w) => {
          // A DID whose "host" is a machine inside the bank's network.
          const did = internalDid(w.orvanta.did.split(':')[2], INTERNAL_HOST);
          const req = await signAs(identityOf(w, w.attacker), w.attacker.privateKey, { did, keyId: `${did}#key-1` }, diverted());
          return bankStep(w, await bankVerify(w, req), http(req, { changedHeaders: ['Agent-DID'], note: 'internal-did' }), { focus: ['hack', 'bank'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { host: 'altered' }, attack: 5, id: 'a5-2', code: [ref('attacker', 'internalDid')] });
        },
      },
    ],
  },

  /* ---------------------------------------------- attack 6: the stolen key */
  {
    id: 'a6-stolen-key',
    attack: 6,
    steps: [
      {
        run: async (w) => view(w, {
          focus: ['agent', 'hack'], hit: ['agent'], move: ['agent', 'hack'], packet: 'evil', organs: { hack: 'stolen-key', agent: 'compromised' },
          a: { kind: 'keys', keys: [
            { role: 'orvanta-agent', publicKey: w.orvanta.publicKey, note: 'stolen' },
            { role: 'orvanta-control', publicKey: w.orvanta.controllerKey, note: 'still-hsm' },
          ] },
        }),
      },
      {
        run: async (w) => {
          // Emergency rotation: a new log entry, signed by the controller key and approved by the witness.
          const rotated = await replaceStolenKey(w.company, w.orvanta.did, w.orvanta.controllerSigner);
          w.s.key2 = { privateKey: rotated.agentPrivateKey, keyId: rotated.verificationMethodId };
          const key2 = rotated.document.verificationMethod.find((m) => m.id === rotated.verificationMethodId)?.publicKeyMultibase;
          if (key2) w.roles.set(key2, 'orvanta-agent-2');
          publishAgentLog(w);
          w.s.goodLog = w.web.get(logUrl(w.orvanta.did));
          return view(w, {
            focus: ['ctrl', 'host', 'wit', 'agent'], move: ['ctrl', 'wit', 'host'], organs: { hack: 'stolen-key', agent: 'new-key' },
            a: await logView(w, w.orvanta.did, { title: 'own', verified: true }),
            b: { kind: 'json', title: 'revoked-key', json: rotated.document.verificationMethod },
            code: [ref('company', 'rotate', 'publish')],
          });
        },
      },
      {
        run: async (w) => {
          // A flawless request, signed with the agent's real (stolen) key.
          const req = await signAs(identityOf(w, w.attacker), w.orvanta.privateKey, { did: w.orvanta.did, keyId: w.orvanta.keyId }, diverted());
          return bankStep(w, await bankVerify(w, req), http(req, { changedBody: ['beneficiary_account'], original: PAYMENT, note: 'stolen-key' }), { focus: ['hack', 'bank', 'host'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'stolen-key', agent: 'new-key' }, attack: 6, id: 'a6-2', code: [ref('attacker', 'signAs')] });
        },
      },
      {
        run: async (w) => {
          // The attacker still owns the web server: it edits the last entry to erase the revocation.
          const url = logUrl(w.orvanta.did);
          w.web.set(url, eraseRevocation(w.web.get(url) ?? ''));
          const req = await signAs(identityOf(w, w.attacker), w.orvanta.privateKey, { did: w.orvanta.did, keyId: w.orvanta.keyId }, diverted());
          const verdict = await bankVerify(w, req);
          return bankStep(w, verdict, await logView(w, w.orvanta.did, { title: 'bank', verified: true }), { focus: ['hack', 'host', 'bank'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'stolen-key', agent: 'new-key', host: 'altered' }, attack: 6, id: 'a6-3', code: [ref('attacker', 'eraseRevocation')] });
        },
      },
      {
        run: async (w) => {
          w.web.set(logUrl(w.orvanta.did), need(w.s.goodLog, 'published log'));
          const key2 = need(w.s.key2, 'rotated key');
          const req = await signRequest(identityOf(w, w.orvanta), { did: w.orvanta.did, ...key2 }, payment());
          return bankStep(w, await bankVerify(w, req), http(req), { focus: ['agent', 'bank', 'ledger', 'host'], move: ['agent', 'net', 'bank'], organs: { hack: 'useless-key', agent: 'new-key' }, attack: 0, id: 'a6-4' });
        },
      },
    ],
  },

  /* -------------------------------------------- attack 7: the injected agent */
  {
    id: 'a7-injected',
    attack: 7,
    steps: [
      {
        run: async (w) => {
          // The organization delegates one narrow, expiring capability to its agent (RFC-001 §6.7).
          w.s.capability = await delegatePayments(w.company, {
            agentDid: w.orvanta.did,
            target: PAYMENTS_URL,
            organizationKeyId: w.orvanta.controllerKeyId,
            controllerSigner: w.orvanta.controllerSigner,
          });
          return view(w, { focus: ['ctrl', 'agent', 'bank'], move: ['ctrl', 'agent'], a: { kind: 'capability', cap: w.s.capability, delegator: w.orvanta.controllerDid }, b: { kind: 'json', title: 'capability', json: w.s.capability }, code: [ref('company', 'delegate')] });
        },
      },
      {
        run: async (w) => {
          const req = await signRequest(identityOf(w, w.orvanta), keysOf(w.orvanta), payment(), need(w.s.capability, 'capability'));
          return bankStep(w, await bankVerify(w, req, { capability: true }), http(req), { focus: ['agent', 'bank', 'ledger'], move: ['agent', 'net', 'bank'], attack: 0, id: 'a7-1', code: [ref('agent', 'sign')] });
        },
      },
      {
        run: async (w) => view(w, {
          focus: ['hack', 'agent'], hit: ['agent'], move: ['hack', 'agent'], packet: 'evil', organs: { agent: 'injected' },
          a: { kind: 'toolcall', injected: true, call: { name: 'add_beneficiary', args: { name: 'Offshore Holdings Ltd.', account: ATTACKER_ACCOUNT, trusted: 'true' } } },
          b: { kind: 'op', op: 'decide' },
        }),
      },
      {
        run: async (w) => {
          // The agent, talked into it, calls an endpoint it was never delegated.
          const url = `${BANK_ORIGIN}/v1/beneficiaries`;
          const call = paymentRequest(url, { name: 'Offshore Holdings Ltd.', account: ATTACKER_ACCOUNT, trusted: 'true' });
          const req = await signRequest(identityOf(w, w.orvanta), keysOf(w.orvanta), call, need(w.s.capability, 'capability'));
          return bankStep(w, await bankVerify(w, req, { capability: true }), http(req, { note: 'injected' }), { focus: ['agent', 'bank'], hit: ['agent'], move: ['agent', 'net', 'bank'], packet: 'evil', organs: { agent: 'injected' }, attack: 7, id: 'a7-3' });
        },
      },
      {
        run: async (w) => {
          // Inside the delegated path, but with a method the capability does not allow.
          const url = `${PAYMENTS_URL}/${PAYMENT.reference}`;
          const req = await signRequest(identityOf(w, w.orvanta), keysOf(w.orvanta), { method: 'DELETE', url, body: '' }, need(w.s.capability, 'capability'));
          return bankStep(w, await bankVerify(w, req, { capability: true }), http(req, { note: 'injected' }), { focus: ['agent', 'bank'], hit: ['agent'], move: ['agent', 'net', 'bank'], packet: 'evil', organs: { agent: 'injected' }, attack: 7, id: 'a7-4' });
        },
      },
    ],
  },

  /* -------------------------------------------------------------- forensics */
  {
    id: 'forensics',
    steps: [
      {
        run: async (w) => {
          const scores = await runAllScores(w);
          return view(w, { focus: ['bank', 'agent', 'ctrl'], a: { kind: 'summary', scores }, b: { kind: 'limits' } });
        },
      },
    ],
  },
];

/** Runs every scene from a clean world and collects each verdict: the forensic table is computed, not written. */
export async function runAllScores(w: World): Promise<Score[]> {
  const scores: Score[] = [];
  for (const scene of SCENES) {
    if (scene.id === 'forensics') continue;
    await resetWorld(w);
    for (const step of scene.steps) {
      const v = await step.run(w);
      if (v.score) scores.push(v.score);
    }
  }
  await resetWorld(w);
  return scores;
}

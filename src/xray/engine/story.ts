/**
 * X-ray heist: the story. Thirteen scenes, each a list of steps; a step runs real SDK calls against the
 * world and returns the view to draw. Texts are in `src/xray/i18n`, matched by scene id and step index.
 */

import { canonicalizeJson } from '@agentdid/sdk';
import type { BuildPart, NodeId, OpId, PlateA, PlateB, Score, SignedRequest, Verdict, View } from './types';
import {
  BANK_ORIGIN,
  PAYMENTS_URL,
  agentVerifyInvoice,
  bankVerify,
  contentDigest,
  dissect,
  logUrl,
  logView,
  publishAgentLog,
  resetWorld,
  signInvoice,
  signRequest,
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

const paymentBody = (): string => JSON.stringify(PAYMENT);
const divertedBody = (): string => JSON.stringify({ ...PAYMENT, beneficiary_account: ATTACKER_ACCOUNT });
const fakeInvoice = (): Record<string, string> => ({ ...INVOICE, pay_to_account: ATTACKER_ACCOUNT });

export interface Step {
  run(w: World): Promise<View>;
}
export interface Scene {
  id: string;
  /** Attack number, for the scenes where the attacker moves. */
  attack?: number;
  steps: Step[];
}

type Partial_ = Omit<View, 'paid' | 'fraud' | 'bankClockAheadMin' | 'a' | 'b'> & { a: PlateA; b?: PlateB };
const view = (w: World, v: Partial_): View => ({
  b: { kind: 'none' },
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
  const { attack, id, ...rest } = extra;
  if (verdict.ok) w.paid += 1;
  if (verdict.ok && attack > 0) w.fraud += 1;
  return view(w, { a, b: { kind: 'checks', verdict }, stamp: { node: 'bank', ok: verdict.ok }, score: scoreOf(attack, id, verdict), ...rest });
}
function agentStep(w: World, verdict: Verdict, a: PlateA, extra: Omit<Partial_, 'a' | 'b'> & { attack: number; id: string }): View {
  const { attack, id, ...rest } = extra;
  return view(w, { a, b: { kind: 'checks', verdict }, stamp: { node: 'agent', ok: verdict.ok }, score: scoreOf(attack, id, verdict), ...rest });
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
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'host'],
          move: ['ctrl', 'host'],
          a: await logView(w, w.orvanta.controllerDid, { title: 'org', verified: true }),
          b: { kind: 'json', title: 'controller-document', json: await w.company.resolveDocument(w.orvanta.controllerDid) },
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'agent'],
          a: await logView(w, w.orvanta.did, { title: 'own', verified: false }),
          b: { kind: 'json', title: 'did-document', json: await w.company.resolveDocument(w.orvanta.did) },
        }),
      },
      {
        run: async (w) => view(w, {
          focus: ['ctrl', 'host', 'wit'],
          move: ['ctrl', 'wit', 'host'],
          a: await logView(w, w.orvanta.did, { title: 'own', verified: true }),
          b: { kind: 'files', files: [logUrl(w.orvanta.did), witnessUrl(w.orvanta.did), logUrl(w.orvanta.controllerDid)].map((url) => ({ url, bytes: (w.web.get(url) ?? '').length })) },
        }),
      },
      { run: async (w) => view(w, { focus: ['bank', 'ctrl'], a: { kind: 'policy', controllerDid: w.orvanta.controllerDid } }) },
    ],
  },

  /* --------------------------------------------------------------- invoice */
  {
    id: 'invoice',
    steps: [
      {
        run: async (w) => {
          w.s.invoice = await signInvoice(w.supplier, canonicalizeJson(INVOICE));
          return view(w, { focus: ['sup', 'agent'], move: ['sup', 'agent'], a: { kind: 'invoice', invoice: w.s.invoice } });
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
          w.s.request = await signRequest(w, w.orvanta, { body: paymentBody() });
          w.s.anatomy = await dissect(w.s.request, w.orvanta.publicKey);
          return view(w, {
            focus: ['agent'],
            a: { kind: 'toolcall', call: { name: 'pay_invoice', args: { invoice: INVOICE.invoice, amount: INVOICE.amount, currency: INVOICE.currency, pay_to_account: INVOICE.pay_to_account } } },
            b: { kind: 'op', op: 'decide' },
          });
        },
      },
      ...(
        [
          ['request', 'request', 'request'],
          ['url', 'request', undefined],
          ['digest', 'digest', 'digest'],
          ['date', 'date', 'date'],
          ['did', 'did', 'did'],
          ['components', 'did', undefined],
          ['params', 'input', 'input'],
          ['base', 'input', undefined],
          ['sign', 'signature', 'signature'],
        ] as Array<[OpId, BuildPart, BuildPart | undefined]>
      ).map(([op, upTo, fresh]): Step => ({
        run: async (w) => {
          const an = need(w.s.anatomy, 'anatomy');
          return view(w, { focus: ['agent'], a: { kind: 'build', an, upTo, fresh }, b: { kind: 'op', op, an } });
        },
      })),
      {
        run: async (w) => {
          const an = need(w.s.anatomy, 'anatomy');
          return view(w, { focus: ['agent'], a: { kind: 'wire', an }, b: { kind: 'op', op: 'wire', an } });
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
          w.s.request = await signRequest(w, w.orvanta, { body: paymentBody() });
          w.s.anatomy = await dissect(w.s.request, w.orvanta.publicKey);
          return view(w, { focus: ['agent', 'net', 'bank', 'hack'], move: ['agent', 'net', 'bank'], a: { kind: 'wire', an: w.s.anatomy } });
        },
      },
      {
        run: async (w) => {
          w.fetched = [];
          await w.bank.resolveDocument(w.orvanta.did);
          await w.bank.resolveControllerChain(w.orvanta.did);
          return view(w, {
            focus: ['bank', 'host', 'wit'],
            move: ['bank', 'host', 'bank'],
            a: await logView(w, w.orvanta.did, { title: 'bank', verified: true }),
            b: { kind: 'fetch', urls: [...new Set(w.fetched)] },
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
          const genuine = await signInvoice(w.supplier, canonicalizeJson(INVOICE));
          w.s.invoice = { ...genuine, payload: canonicalizeJson(fakeInvoice()) };
          return view(w, { focus: ['sup', 'hack', 'agent'], move: ['sup', 'hack', 'agent'], packet: 'evil', a: { kind: 'invoice', invoice: w.s.invoice, changed: ['pay_to_account'], original: INVOICE } });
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
          const invoice = await signInvoice(w.attacker, canonicalizeJson(fakeInvoice()), { did: w.supplier.did, keyId: `${w.supplier.did}#key-2` });
          return agentStep(w, await agentVerifyInvoice(w, invoice), { kind: 'invoice', invoice, changed: ['pay_to_account'], original: INVOICE }, { focus: ['agent', 'hack'], move: ['hack', 'agent'], packet: 'evil', attack: 1, id: 'a1-2' });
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
          const genuine = await signRequest(w, w.orvanta, { body: paymentBody() });
          w.s.request = { ...genuine, headers: { ...genuine.headers }, body: divertedBody() };
          return view(w, { focus: ['agent', 'hack', 'bank'], move: ['agent', 'hack', 'bank'], packet: 'evil', a: http(w.s.request, { changedBody: ['beneficiary_account'], original: PAYMENT }) });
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
          const req = need(w.s.request, 'request');
          w.s.request = { ...req, headers: { ...req.headers, 'Content-Digest': await contentDigest(req.body) } };
          return view(w, { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', a: http(w.s.request, { changedBody: ['beneficiary_account'], changedHeaders: ['Content-Digest'], original: PAYMENT }) });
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
          w.s.request = await signRequest(w, w.orvanta, { body: paymentBody() });
          const verdict = await bankVerify(w, w.s.request);
          return bankStep(w, verdict, http(w.s.request), { focus: ['agent', 'bank', 'hack'], move: ['agent', 'net', 'bank'], organs: { hack: 'copy' }, attack: 0, id: 'a3-0' });
        },
      },
      {
        run: async (w) => {
          const req = need(w.s.request, 'request');
          return bankStep(w, await bankVerify(w, req), http(req, { note: 'exact-copy' }), { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'copy' }, attack: 3, id: 'a3-1' });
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
        }),
      },
      {
        run: async (w) => {
          const req = await signRequest(w, w.attacker, { body: divertedBody() });
          return bankStep(w, await bankVerify(w, req), http(req, { twinOf: w.orvanta.did }), { focus: ['hack', 'bank'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'own-did' }, attack: 4, id: 'a4-1' });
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
          w.web.set(url, (w.web.get(url) ?? '').split(w.orvanta.publicKey).join(w.attacker.publicKey));
          return view(w, {
            focus: ['hack', 'host'], hit: ['host'], move: ['hack', 'net', 'host'], packet: 'evil', organs: { host: 'altered' },
            a: await logView(w, w.orvanta.did, { title: 'served', verified: false, keySwap: { from: w.orvanta.publicKey, to: w.attacker.publicKey } }),
          });
        },
      },
      {
        run: async (w) => {
          const req = await signRequest(w, w.attacker, { body: divertedBody(), did: w.orvanta.did, keyId: w.orvanta.keyId });
          const verdict = await bankVerify(w, req);
          return bankStep(w, verdict, await logView(w, w.orvanta.did, { title: 'bank', verified: true, keySwap: { from: w.orvanta.publicKey, to: w.attacker.publicKey } }), { focus: ['hack', 'bank', 'host'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { host: 'altered' }, attack: 5, id: 'a5-1' });
        },
      },
      {
        run: async (w) => {
          // A DID whose "host" is a machine inside the bank's network.
          const did = `did:webvh:${w.orvanta.did.split(':')[2]}:${INTERNAL_HOST}:admin`;
          const req = await signRequest(w, w.attacker, { body: divertedBody(), did, keyId: `${did}#key-1` });
          return bankStep(w, await bankVerify(w, req), http(req, { changedHeaders: ['Agent-DID'], note: 'internal-did' }), { focus: ['hack', 'bank'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { host: 'altered' }, attack: 5, id: 'a5-2' });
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
          const rotated = await w.company.rotateVerificationMethod(w.orvanta.did, { emergency: true, controllerSigner: w.orvanta.controllerSigner });
          w.s.key2 = { privateKey: rotated.agentPrivateKey, keyId: rotated.verificationMethodId };
          const key2 = rotated.document.verificationMethod.find((m) => m.id === rotated.verificationMethodId)?.publicKeyMultibase;
          if (key2) w.roles.set(key2, 'orvanta-agent-2');
          publishAgentLog(w);
          w.s.goodLog = w.web.get(logUrl(w.orvanta.did));
          return view(w, {
            focus: ['ctrl', 'host', 'wit', 'agent'], move: ['ctrl', 'wit', 'host'], organs: { hack: 'stolen-key', agent: 'new-key' },
            a: await logView(w, w.orvanta.did, { title: 'own', verified: true }),
            b: { kind: 'json', title: 'revoked-key', json: rotated.document.verificationMethod },
          });
        },
      },
      {
        run: async (w) => {
          // A flawless request, signed with the agent's real (stolen) key.
          const req = await signRequest(w, w.attacker, { body: divertedBody(), did: w.orvanta.did, keyId: w.orvanta.keyId, privateKey: w.orvanta.privateKey });
          return bankStep(w, await bankVerify(w, req), http(req, { changedBody: ['beneficiary_account'], original: PAYMENT, note: 'stolen-key' }), { focus: ['hack', 'bank', 'host'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'stolen-key', agent: 'new-key' }, attack: 6, id: 'a6-2' });
        },
      },
      {
        run: async (w) => {
          // The attacker still owns the web server: it edits the last entry to erase the revocation.
          const url = logUrl(w.orvanta.did);
          const lines = (w.web.get(url) ?? '').trim().split('\n');
          const last = JSON.parse(lines[lines.length - 1]) as { state: { verificationMethod: Array<Record<string, unknown>>; assertionMethod: string[]; authentication: string[] } };
          const key1 = last.state.verificationMethod[0];
          delete key1.revoked;
          delete key1.deactivated;
          last.state.assertionMethod.push(String(key1.id));
          last.state.authentication.push(String(key1.id));
          w.web.set(url, `${[...lines.slice(0, -1), JSON.stringify(last)].join('\n')}\n`);
          const req = await signRequest(w, w.attacker, { body: divertedBody(), did: w.orvanta.did, keyId: w.orvanta.keyId, privateKey: w.orvanta.privateKey });
          const verdict = await bankVerify(w, req);
          return bankStep(w, verdict, await logView(w, w.orvanta.did, { title: 'bank', verified: true }), { focus: ['hack', 'host', 'bank'], hit: ['host'], move: HACK_NET_BANK, packet: 'evil', organs: { hack: 'stolen-key', agent: 'new-key', host: 'altered' }, attack: 6, id: 'a6-3' });
        },
      },
      {
        run: async (w) => {
          w.web.set(logUrl(w.orvanta.did), need(w.s.goodLog, 'published log'));
          const key2 = need(w.s.key2, 'rotated key');
          const req = await signRequest(w, w.orvanta, { body: paymentBody(), keyId: key2.keyId, privateKey: key2.privateKey });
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
          w.s.capability = await w.company.createCapability({
            invocationTarget: PAYMENTS_URL,
            controller: w.orvanta.did,
            expires: new Date(Date.now() + 8 * 3_600_000).toISOString(),
            allowedAction: ['POST'],
            verificationMethodId: w.orvanta.controllerKeyId,
            signer: w.orvanta.controllerSigner,
          });
          return view(w, { focus: ['ctrl', 'agent', 'bank'], move: ['ctrl', 'agent'], a: { kind: 'capability', cap: w.s.capability, delegator: w.orvanta.controllerDid }, b: { kind: 'json', title: 'capability', json: w.s.capability } });
        },
      },
      {
        run: async (w) => {
          const req = await signRequest(w, w.orvanta, { body: paymentBody(), capability: need(w.s.capability, 'capability') });
          return bankStep(w, await bankVerify(w, req, { capability: true }), http(req), { focus: ['agent', 'bank', 'ledger'], move: ['agent', 'net', 'bank'], attack: 0, id: 'a7-1' });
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
          const req = await signRequest(w, w.orvanta, { url, body: JSON.stringify({ name: 'Offshore Holdings Ltd.', account: ATTACKER_ACCOUNT, trusted: 'true' }), capability: need(w.s.capability, 'capability') });
          return bankStep(w, await bankVerify(w, req, { capability: true }), http(req, { note: 'injected' }), { focus: ['agent', 'bank'], hit: ['agent'], move: ['agent', 'net', 'bank'], packet: 'evil', organs: { agent: 'injected' }, attack: 7, id: 'a7-3' });
        },
      },
      {
        run: async (w) => {
          // Inside the delegated path, but with a method the capability does not allow.
          const url = `${PAYMENTS_URL}/${PAYMENT.reference}`;
          const req = await signRequest(w, w.orvanta, { method: 'DELETE', url, body: '', capability: need(w.s.capability, 'capability') });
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

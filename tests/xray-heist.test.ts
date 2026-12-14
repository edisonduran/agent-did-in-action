import { beforeAll, describe, expect, it } from 'vitest';
import { SCENES, runAllScores } from '../src/xray/engine/story';
import { createWorld, resetWorld, type World } from '../src/xray/engine/world';
import { es } from '../src/xray/i18n/es';
import { en } from '../src/xray/i18n/en';
import type { Score, View } from '../src/xray/engine/types';

/**
 * The script of the X-ray heist as a contract with the SDK: every attempt must end the way the story says,
 * for the reason the story says. If an SDK release changes a verdict or a reason, this fails before the
 * audience sees a demo that no longer tells the truth.
 */
const EXPECTED: Array<[id: string, ok: boolean, stage: string | undefined, reason: string | undefined]> = [
  ['invoice-1', true, undefined, undefined],
  ['bank-2', true, undefined, undefined],
  ['a1-1', false, 'signature', 'signature_false'],
  ['a1-2', false, 'key', 'key_purpose_violation'],
  ['a2-1', false, 'digest', 'digest_mismatch'],
  ['a2-3', false, 'signature', 'signature_invalid'],
  ['a3-0', true, undefined, undefined],
  ['a3-1', false, 'replay', 'nonce_replayed'],
  ['a3-2', false, 'time', 'created_skew'],
  ['a4-1', false, 'trust', 'controller_not_allowed'],
  ['a5-1', false, 'resolve', 'did_resolution_failed'],
  ['a5-2', false, 'resolve', 'did_resolution_failed'],
  ['a6-2', false, 'key', 'signature_invalid'],
  ['a6-3', false, 'resolve', 'did_resolution_failed'],
  ['a6-4', true, undefined, undefined],
  ['a7-1', true, undefined, undefined],
  ['a7-3', false, 'capscope', 'target_mismatch'],
  ['a7-4', false, 'capchain', 'action_not_allowed'],
];

describe('x-ray heist', () => {
  let w: World;
  let scores: Score[];

  beforeAll(async () => {
    w = await createWorld();
    scores = await runAllScores(w);
  });

  it('every attempt ends as the story says, for the reason the SDK gives', () => {
    expect(scores.map((s) => [s.id, s.ok, s.stage, s.reason])).toEqual(EXPECTED);
  });

  it('no attack is accepted, and the legitimate payments are', () => {
    expect(scores.filter((s) => s.attack > 0).every((s) => !s.ok)).toBe(true);
    expect(scores.filter((s) => s.attack === 0).every((s) => s.ok)).toBe(true);
    expect(scores.filter((s) => s.attack > 0)).toHaveLength(13);
  });

  it('the signing scene opens up one real signature, consistent at every step', async () => {
    await resetWorld(w);
    const views: View[] = [];
    for (const step of SCENES.find((s) => s.id === 'signing')!.steps) views.push(await step.run(w));
    expect(views).toHaveLength(11);
    const last = views[views.length - 1].a;
    if (last.kind !== 'wire') throw new Error('expected the wire view');
    const an = last.an;
    expect(an.digestMatches).toBe(true);
    expect(an.urlProblem).toBeUndefined();
    expect(an.components).toEqual(['"@method"', '"@authority"', '"@path"', '"@query"', '"content-digest"', '"date"', '"agent-did";key="sig1"']);
    expect(an.baseLines).toHaveLength(8);
    expect(an.params.expires - an.params.created).toBe(300);
    expect(an.signatureHex).toHaveLength(128);
    expect(an.crossCheck).not.toBe('failed');
    expect(an.wire.endsWith(an.body)).toBe(true);
    // every step shows the same signed request
    for (const v of views) if (v.a.kind === 'build') expect(v.a.an).toBe(an);
  });

  it('the internal-network DID is refused without a single fetch', async () => {
    await resetWorld(w);
    const steps = SCENES.find((s) => s.id === 'a5-verifier')!.steps;
    let v: View | undefined;
    for (const step of steps) v = await step.run(w);
    if (v?.b.kind !== 'checks') throw new Error('expected a verdict');
    const resolve = v.b.verdict.stages.find((s) => s.id === 'resolve')!;
    expect(resolve.ev.blocked).toBe(true);
    expect(resolve.ev.fetched).toBe(0);
  });

  it('both languages have a text for every step of every scene', () => {
    for (const dict of [es, en]) {
      for (const scene of SCENES) {
        const text = dict.scenes[scene.id];
        expect(text, `${dict.lang}: scene ${scene.id}`).toBeDefined();
        expect(text.steps, `${dict.lang}: steps of ${scene.id}`).toHaveLength(scene.steps.length);
      }
    }
  });
});

import * as sdk from '@agentdid/sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import { CODE_FILES, SDK_API, excerpt, regionsOf } from '../src/xray/code';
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

  it('every step prints code that exists, and every printed region belongs to a step', async () => {
    const shown = new Set<string>();
    const silent: string[] = [];
    for (const scene of SCENES) {
      if (scene.id === 'forensics') continue; // it re-runs every scene; checked below
      await resetWorld(w);
      for (const [i, step] of scene.steps.entries()) {
        const v = await step.run(w);
        if (v.code.length === 0) silent.push(`${scene.id}-${i + 1}`);
        for (const ref of v.code) {
          for (const region of ref.regions) {
            const { lines } = excerpt(ref.file, region);
            expect(lines.join('').trim(), `${ref.file}#${region}`).not.toBe('');
            // the panel is read from the back of a room: no line may need to wrap
            for (const line of lines) expect(line.length, `${ref.file}#${region}: ${line}`).toBeLessThanOrEqual(80);
            shown.add(`${ref.file}#${region}`);
          }
        }
        // a step that ends in a verdict prints the check that gave it, with the SDK's own answer
        if (v.b.kind === 'checks') {
          const last = v.code[v.code.length - 1];
          expect(last.returned, `${scene.id}-${i + 1}`).toBe(v.b.verdict.returned);
          expect(last.file).toBe(v.b.verdict.checker);
        }
      }
    }
    await resetWorld(w);
    // the steps where nobody signs or verifies: the cast, the key theft, the injected instruction
    expect(silent).toEqual(['cast-1', 'a6-stolen-key-1', 'a7-injected-3']);
    const all = CODE_FILES.flatMap((file) => regionsOf(file).map((region) => `${file}#${region}`));
    expect([...shown].sort()).toEqual(all.sort());
  });

  it('what the code panel marks as SDK is in the installed SDK, and is used by the printed code', () => {
    const members = new Set<string>([
      ...Object.keys(sdk),
      ...Object.getOwnPropertyNames(sdk.AgentDidClient.prototype),
      ...Object.getOwnPropertyNames(sdk.AgentIdentity.prototype),
    ]);
    const printed = CODE_FILES.flatMap((file) => regionsOf(file).flatMap((region) => excerpt(file, region).lines)).join('\n');
    for (const name of SDK_API) {
      expect(members.has(name), `${name} is not in @agentdid/sdk`).toBe(true);
      expect(new RegExp(`\\b${name}\\b`).test(printed), `${name} is not in the printed code`).toBe(true);
    }
  });

  it('both languages have a text for every step of every scene', () => {
    for (const dict of [es, en]) {
      for (const scene of SCENES) {
        const text = dict.scenes[scene.id];
        expect(text, `${dict.lang}: scene ${scene.id}`).toBeDefined();
        expect(text.steps, `${dict.lang}: steps of ${scene.id}`).toHaveLength(scene.steps.length);
      }
      expect(Object.keys(dict.code.files).sort()).toEqual([...CODE_FILES].sort());
    }
  });
});

/**
 * The source text of the modules in this folder, so the walkthrough can print the code it runs.
 *
 * The engine imports these modules and calls their functions; the bundler also hands their source over as
 * text (`?raw`). What the audience reads is therefore the file that just ran, not a copy kept next to it.
 * A step names the `#region`s it went through; `excerpt` returns those lines with their real line numbers.
 */

import type { CodeFile } from '../engine/types';
import agent from './agent.ts?raw';
import attacker from './attacker.ts?raw';
import bank from './bank.ts?raw';
import company from './company.ts?raw';
import inside from './inside.ts?raw';
import supplier from './supplier.ts?raw';
import witness from './witness.ts?raw';

export const CODE_FILES: CodeFile[] = ['company', 'witness', 'supplier', 'agent', 'inside', 'bank', 'attacker'];

const SOURCES: Record<CodeFile, string> = { company, witness, supplier, agent, inside, bank, attacker };

export interface Excerpt {
  region: string;
  /** Line number of the first line, in the file. */
  start: number;
  lines: string[];
}

function parse(source: string): Map<string, Excerpt> {
  const regions = new Map<string, Excerpt>();
  let open: Excerpt | undefined;
  source.split(/\r?\n/).forEach((line, i) => {
    const begin = /^\s*\/\/ #region (\S+)\s*$/.exec(line);
    if (begin) {
      open = { region: begin[1], start: i + 2, lines: [] };
      regions.set(begin[1], open);
    } else if (/^\s*\/\/ #endregion\s*$/.test(line)) {
      open = undefined;
    } else if (open) {
      open.lines.push(line);
    }
  });
  for (const excerpt of regions.values()) {
    // A region inside a function keeps its place in the file but loses the indentation it shares.
    const indent = Math.min(...excerpt.lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
    excerpt.lines = excerpt.lines.map((l) => l.slice(indent));
  }
  return regions;
}

const PARSED = Object.fromEntries(CODE_FILES.map((file) => [file, parse(SOURCES[file])])) as Record<CodeFile, Map<string, Excerpt>>;

export const codePath = (file: CodeFile): string => `src/xray/code/${file}.ts`;
export const regionsOf = (file: CodeFile): string[] => [...PARSED[file].keys()];

export function excerpt(file: CodeFile, region: string): Excerpt {
  const found = PARSED[file].get(region);
  if (!found) throw new Error(`${codePath(file)} has no region "${region}"`);
  return found;
}

/**
 * Names from `@agentdid/sdk` that the code above uses, so the panel can mark them: what is highlighted is
 * the SDK, the rest is the application around it. `tests/xray-heist.test.ts` checks each name against the
 * installed package.
 */
export const SDK_API: ReadonlySet<string> = new Set([
  'AgentDidClient',
  'InMemoryAgentRegistry',
  'InMemoryNonceStore',
  'LocalKeySigner',
  'WebvhDIDDocumentSource',
  'buildSignatureBase',
  'canonicalizeJson',
  'createAgent',
  'createCapability',
  'createDidWebvhWitnessProof',
  'decodePublicKeyMultibase',
  'exportDidWebvhHistory',
  'exportDidWebvhWitnessFile',
  'parseSignatureHeader',
  'parseSignatureInputHeader',
  'requestUrlFormProblem',
  'resolveControllerChain',
  'resolveDocument',
  'rotateVerificationMethod',
  'signHttpRequest',
  'signMessage',
  'useProductionResolver',
  'verifyHttpCapabilityInvocation',
  'verifyHttpRequestSignatureDetailed',
  'verifySignature',
]);

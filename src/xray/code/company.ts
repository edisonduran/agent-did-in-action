/**
 * The organization. It creates its own DID and its agent's DID, publishes both logs, replaces a stolen
 * key and delegates capabilities to its agent.
 */
import { AgentDidClient, LocalKeySigner } from '@agentdid/sdk';
import type { AgentCapability, AgentSigner, DidWebvhWitnessCollector } from '@agentdid/sdk';

// #region client
export function organizationClient(askWitnesses: DidWebvhWitnessCollector) {
  // The SDK calls `collectWitnessProofs` for each new entry of a witnessed log,
  // before that entry can be published.
  return new AgentDidClient({ collectWitnessProofs: askWitnesses });
}
// #endregion

export interface NewOrganization {
  name: string;
  domain: string;
  agent: { path: string; name: string; description: string };
  /** The witness that must approve every entry of the agent's log. */
  witnessDid?: string;
}

export async function createOrganization(client: AgentDidClient, o: NewOrganization) {
  const witness = o.witnessDid ? { threshold: 1, witnesses: [o.witnessDid] } : undefined;

  // #region keys
  // The control key signs every entry of both logs. Any `AgentSigner` fits here:
  // this one keeps the key in memory, a KMS- or HSM-backed signer keeps it where
  // the organization's other secrets live.
  const [controllerSigner] = LocalKeySigner.generate();
  // #endregion

  // #region org
  // The organization's own DID. '{DID}' makes it its own controller, and its key
  // may also delegate capabilities.
  const organization = await client.createAgent(controllerSigner, {
    name: o.name,
    signer: controllerSigner,
    webvh: { domain: `id.${o.domain}`, controllerDid: '{DID}', controllerSigner },
    additionalVerificationRelationships: [
      'capabilityInvocation',
      'capabilityDelegation',
    ],
  });
  // #endregion

  // #region agent
  // The agent's DID, controlled by the organization. The SDK creates the agent's
  // key pair and returns the private half once, in `agent.agentPrivateKey`:
  // the agent signs with it from now on.
  const agent = await client.createAgent(controllerSigner, {
    name: o.agent.name,
    description: o.agent.description,
    webvh: {
      domain: `agents.${o.domain}`,
      pathSegments: [o.agent.path],
      controllerDid: organization.document.id,
      controllerSigner,
      ...(witness ? { witness } : {}), // who must approve every entry of this log
    },
    additionalVerificationRelationships: ['capabilityInvocation'],
  });
  // #endregion

  return { controllerSigner, organization, agent };
}

type Put = (file: 'did.jsonl' | 'did-witness.json', text: string) => void;

// #region publish
export function publishLog(client: AgentDidClient, did: string, put: Put) {
  // did.jsonl: the whole history, one signed entry per line.
  put('did.jsonl', client.exportDidWebvhHistory(did));
  // did-witness.json: the witnesses' signatures, when the log names witnesses.
  const approvals = client.exportDidWebvhWitnessFile(did);
  if (approvals) put('did-witness.json', approvals);
}
// #endregion

export async function replaceStolenKey(client: AgentDidClient, agentDid: string, controllerSigner: AgentSigner) {
  // #region rotate
  // One new log entry, signed with the control key: the old key is marked revoked
  // and a new key takes over. `rotated.agentPrivateKey` is the new private key.
  const rotated = await client.rotateVerificationMethod(agentDid, {
    emergency: true,
    controllerSigner,
  });
  // #endregion
  return rotated;
}

export async function delegatePayments(
  client: AgentDidClient,
  o: { agentDid: string; target: string; organizationKeyId: string; controllerSigner: AgentSigner },
): Promise<AgentCapability> {
  // #region delegate
  const eightHours = 8 * 3_600_000;
  return client.createCapability({
    invocationTarget: o.target, // the only URL it may call, and paths under it
    allowedAction: ['POST'], // the only method
    controller: o.agentDid, // the only DID that may use it
    expires: new Date(Date.now() + eightHours).toISOString(),
    // signed with the organization's delegation key
    verificationMethodId: o.organizationKeyId,
    signer: o.controllerSigner,
  });
  // #endregion
}

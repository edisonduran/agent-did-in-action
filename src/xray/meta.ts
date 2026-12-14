/**
 * What the gallery needs to know about the X-ray heist, kept apart from the demo itself so the gallery
 * does not pull in the engine or the SDK. The demo is a guided walkthrough, not a `DemoModule` scene:
 * it lives outside `src/demos/` and is opened at `?demo=xray-heist`.
 */
export const XRAY_DEMO = {
  id: 'xray-heist',
  title: 'X-ray of a heist',
  tagline:
    'A step-by-step X-ray of one signed payment order and seven attacks against the agent and its verifier.',
  problem:
    'An AI agent moves USD 4.8M. What exactly gets signed, what does the verifier check, and where does each attack stop?',
  tags: ['walkthrough', 'http-signatures', 'did:webvh', 'capabilities', 'EN / ES'],
} as const;

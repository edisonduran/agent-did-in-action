import { test, expect, type Page } from '@playwright/test';

/** A step is settled once its SDK calls have run and its animation has finished. */
async function settled(page: Page): Promise<void> {
  await expect(page.getByTestId('xray-heist')).toHaveAttribute('data-busy', 'false', { timeout: 30_000 });
}

async function openStep(page: Page, step: string): Promise<void> {
  await page.goto(`/?demo=xray-heist#${step}`);
  await page.reload();
  await settled(page);
}

test.describe('X-ray of a heist - production build smoke', () => {
  test('opens from the gallery, in English, and switches to Spanish', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
    });

    await page.goto('/');
    await page.getByTestId('gallery-card-xray-heist').click();
    await settled(page);
    await expect(page).toHaveTitle('X-ray of a heist - Agent-DID');
    await expect(page.getByRole('heading', { name: 'An AI agent that moves money' })).toBeVisible();

    await page.getByTestId('xray-lang').click();
    await expect(page).toHaveTitle('Radiografía de un atraco - Agent-DID');
    await expect(page.getByRole('heading', { name: 'Un agente de IA que mueve dinero' })).toBeVisible();

    expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
  });

  test('the signing scene shows every header of one real signed request', async ({ page }) => {
    await openStep(page, 'signing-11');
    const wire = page.locator('pre.wire');
    for (const header of ['Agent-DID: sig1="did:webvh:', 'Date: ', 'Content-Digest: sha-256=:', 'Signature-Input: sig1=(', 'Signature: sig1=:']) {
      await expect(wire).toContainText(header);
    }
    await expect(wire).toContainText('POST /v1/payments HTTP/1.1');

    await page.getByTestId('xray-prev').click();
    await settled(page);
    await expect(page.getByTestId('xray-heist')).toHaveAttribute('data-step', '10');
  });

  test('the bank accepts the legitimate order and stops each attack with the SDK reason', async ({ page }) => {
    const verdict = page.getByTestId('xray-verdict');

    await openStep(page, 'bank-3');
    await expect(verdict).toHaveAttribute('data-ok', 'true');

    await openStep(page, 'a2-wire-2');
    await expect(verdict).toHaveAttribute('data-reason', 'digest_mismatch');

    // The resolver's refusal of a non-public host also holds in the browser bundle.
    await openStep(page, 'a5-verifier-3');
    await expect(verdict).toHaveAttribute('data-reason', 'did_resolution_failed');

    await openStep(page, 'a6-stolen-key-3');
    await expect(verdict).toHaveAttribute('data-reason', 'signature_invalid');
    await expect(page.locator('.chk.fail')).toHaveAttribute('data-stage', 'key');

    await openStep(page, 'a7-injected-4');
    await expect(verdict).toHaveAttribute('data-reason', 'target_mismatch');
  });

  test('the code panel prints the SDK call a step ran and what it answered', async ({ page }) => {
    await openStep(page, 'a2-wire-2');
    await expect(page.getByTestId('xray-code-panel')).toHaveCount(0);

    await page.keyboard.press('c');
    const panel = page.getByTestId('xray-code-panel');
    await expect(panel.locator('.src[data-file="bank"]')).toContainText('bank.verifyHttpRequestSignatureDetailed({');
    await expect(panel.locator('.sdk', { hasText: 'verifyHttpRequestSignatureDetailed' })).toBeVisible();
    await expect(page.getByTestId('xray-returned')).toContainText("reason: 'digest_mismatch'");
    await expect(page).toHaveURL(/[?&]code=1/);

    // The panel follows the story: the step before is the attacker editing the body.
    await page.getByTestId('xray-prev').click();
    await settled(page);
    await expect(panel.locator('.src[data-file="attacker"]')).toContainText('JSON.stringify');
    await expect(page.getByTestId('xray-returned')).toHaveCount(0);

    await page.getByTestId('xray-code').click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('svg.stage')).toBeVisible();
  });
});

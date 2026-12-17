import { expect, test } from '@playwright/test';
import { legacyLiveFixture, seedLocalStorage } from './helpers';

/**
 * Characterization of the legacy v1 scoring flow that must keep working
 * through the transitional `#/live` route. The new UI cannot create a legacy
 * match, so each test injects an existing valid v1 snapshot.
 */
test.describe('legacy live scoring through transitional #/live', () => {
  test('resumes a saved match and keeps serve-only scoring, second serve, side out, and undo', async ({ page }) => {
    await seedLocalStorage(page, { 'dinkr.live.v1': JSON.stringify(legacyLiveFixture()) });
    await page.goto('./');
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page).toHaveURL(/#\/live$/);

    await expect(page.locator('.sb-youcall')).toHaveText('0–0–1');

    // Serving team scores; serve stays with server #1.
    await page.locator('.point-btn.a').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
    await expect(page.locator('.sb-score.team-b')).toHaveText('0');
    await expect(page.locator('.sb-youcall')).toHaveText('1–0–1');

    // Receiver wins against the first server: no point, second server takes over.
    await page.locator('.point-btn.b').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
    await expect(page.locator('.sb-score.team-b')).toHaveText('0');
    await expect(page.locator('.sb-youcall')).toHaveText('1–0–2');
    await expect(page.locator('.serve-pill.on-a')).toContainText('#2');

    // Receiver wins against the second server: side out, still no point.
    await page.locator('.point-btn.b').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
    await expect(page.locator('.sb-score.team-b')).toHaveText('0');
    await expect(page.locator('.sb-youcall')).toHaveText('0–1–1');
    await expect(page.locator('.serve-pill.on-b')).toBeVisible();

    // Undo restores the exact prior score and service state.
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(page.locator('.sb-youcall')).toHaveText('1–0–2');
    await expect(page.locator('.serve-pill.on-a')).toContainText('#2');

    // Reloading on #/live restores the same snapshot state.
    await page.reload();
    await expect(page.locator('.sb-youcall')).toHaveText('1–0–2');
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
  });

  test('win-by-two and best-of-three game progression', async ({ page }) => {
    await seedLocalStorage(page, { 'dinkr.live.v1': JSON.stringify(legacyLiveFixture()) });
    await page.goto('./');
    await page.getByRole('button', { name: 'Resume' }).click();

    // Reach 10-0 with Team A serving.
    for (let i = 0; i < 10; i++) await page.locator('.point-btn.a').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('10');
    // 11-0 ends the game under win-by-2.
    await page.keyboard.press('1');
    await expect(page.locator('.game-banner')).toContainText('take Game 1');
    await page.getByRole('button', { name: /Start Game 2/i }).click();

    // Team A wins game 2 as well -> match decided.
    for (let i = 0; i < 11; i++) await page.keyboard.press('1');
    await expect(page.locator('.game-banner')).toContainText('win the match');
    await expect(page.getByRole('dialog', { name: 'Match summary' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Match summary' })).toContainText('Alex & Jordan win');
  });

  // DOCUMENTED KNOWN GAP (PRD §5.2): traditional doubles starts with only the
  // first server serving. Under the legacy engine, a receiving side that wins
  // the very first rally at 0–0 causes a "second serve" instead of a side out.
  // The fix/reducer extraction is deferred to Phase 3; marked test.fail so it
  // is visible and the suite stays honest about the gap.
  test('initial-service exception at 0–0 (deferred §5.2 gap)', async ({ page }) => {
    test.fail();
    await seedLocalStorage(page, { 'dinkr.live.v1': JSON.stringify(legacyLiveFixture()) });
    await page.goto('./');
    await page.getByRole('button', { name: 'Resume' }).click();

    // Team B (receiving) wins the opening rally against the first server.
    await page.locator('.point-btn.b').click();
    // Correct traditional rule: side out to Team B, not a second serve for A.
    await expect(page.locator('.serve-pill.on-b')).toBeVisible();
    await expect(page.locator('.serve-pill.on-a')).not.toContainText('#2');
  });
});

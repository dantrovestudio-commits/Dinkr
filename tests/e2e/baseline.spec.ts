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

  // Traditional doubles starts with only the first server serving. The legacy
  // bridge now performs the side out when the receiving side wins the opening
  // rally at 0–0. (The v2 match engine models this exception for every game.)
  test('initial-service exception at 0–0', async ({ page }) => {
    await seedLocalStorage(page, { 'dinkr.live.v1': JSON.stringify(legacyLiveFixture()) });
    await page.goto('./');
    await page.getByRole('button', { name: 'Resume' }).click();

    // Team B (receiving) wins the opening rally against the first server.
    await page.locator('.point-btn.b').click();
    // Correct traditional rule: side out to Team B, not a second serve for A.
    await expect(page.locator('.serve-pill.on-b')).toBeVisible();
    await expect(page.locator('.serve-pill.on-b')).toContainText('serving');
    await expect(page.locator('.serve-pill.on-b')).toContainText('#1');
    // Side A is no longer serving at all, so it cannot be on its second server.
    await expect(page.locator('.serve-pill.on-a')).toHaveCount(0);
    await expect(page.locator('.sb-score.team-a')).toHaveText('0');
    await expect(page.locator('.sb-score.team-b')).toHaveText('0');
  });
});

import { expect, test, type Page } from '@playwright/test';
import { createOpenPlaySeries } from '../../src/domain/commands/openPlay';
import { recordAdministrativeResult } from '../../src/domain/commands/matches';
import { addTournamentEntry, createTournament, generatePoolPlay } from '../../src/domain/commands/tournaments';
import type { CommandContext } from '../../src/domain/commands/result';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-18T10:00:00.000Z';
const SCORING = { mode: 'side-out' as const, targetScore: 11, winByTwo: true, bestOf: 3 };

function localDate(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function ctx(prefix: string): CommandContext {
  let counter = 0;
  return { now: NOW, createId: () => `${prefix}-${++counter}` };
}

function withFacilities(db: ClubDatabase): ClubDatabase {
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

function clubWithSeries(): ClubDatabase {
  let db = withFacilities(freshDb());
  for (const [id, name] of [['p1', 'Alex Rivera'], ['p2', 'Maya Chen']] as Array<[string, string]>) {
    addPlayer(db, id, { fullName: name });
  }
  const result = createOpenPlaySeries(
    db,
    {
      name: 'Weekly Club Night',
      startTime: '18:00',
      endTime: '20:00',
      durationMinutes: 120,
      venueId: 'v1',
      courtIds: ['c1'],
      notes: '',
      format: 'doubles',
      targetCompletedMatches: 3,
      maxGamesPerPlayer: null,
      scoring: SCORING,
      pattern: 'weekly',
      anchorDate: localDate(1),
      weekdays: [],
    },
    ctx('series'),
  );
  if (!result.ok) throw new Error(result.issues.map((issue) => issue.message).join('; '));
  db = result.db;
  return db;
}

function clubWithDraftTournament(): { db: ClubDatabase; tournamentId: string } {
  let db = freshDb();
  for (const [id, name] of [
    ['p1', 'Alex Rivera'],
    ['p2', 'Maya Chen'],
    ['p3', 'Jordan Park'],
    ['p4', 'Sofia Reyes'],
  ] as Array<[string, string]>) {
    addPlayer(db, id, { fullName: name });
  }
  const created = createTournament(
    db,
    {
      name: 'Walk-in Cup',
      date: '2026-12-20',
      startTime: '09:00',
      venueId: null,
      courtIds: [],
      format: 'doubles',
      tournamentFormat: 'round-robin',
      entryMode: 'fixed-doubles',
      scoring: SCORING,
      notes: '',
      eventId: null,
    },
    ctx('tour'),
  );
  if (!created.ok) throw new Error(created.issues.map((issue) => issue.message).join('; '));
  db = created.db;
  return { db, tournamentId: created.value };
}

function clubWithPlayedPools(): { db: ClubDatabase; tournamentId: string } {
  const c = ctx('pool');
  let db = freshDb();
  for (let index = 1; index <= 6; index += 1) {
    addPlayer(db, `p${index}`, { fullName: `Player ${index}` });
  }
  const created = createTournament(
    db,
    {
      name: 'Pool Championship',
      date: '2026-12-20',
      startTime: '09:00',
      venueId: null,
      courtIds: [],
      format: 'singles',
      tournamentFormat: 'pool-play',
      entryMode: 'singles',
      scoring: SCORING,
      notes: '',
      eventId: null,
    },
    c,
  );
  if (!created.ok) throw new Error(created.issues.map((issue) => issue.message).join('; '));
  db = created.db;
  const tournamentId = created.value;
  for (let index = 1; index <= 6; index += 1) {
    const added = addTournamentEntry(
      db,
      { tournamentId, playerIds: [`p${index}`], name: `Entry ${index}`, seed: index },
      c,
    );
    if (!added.ok) throw new Error(added.issues.map((issue) => issue.message).join('; '));
    db = added.db;
  }
  const generated = generatePoolPlay(db, { tournamentId }, c);
  if (!generated.ok) throw new Error(generated.issues.map((issue) => issue.message).join('; '));
  db = generated.db;
  const pools = db.tournamentPools
    .filter((pool) => pool.tournamentId === tournamentId)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const pool of pools) {
    const rank = new Map(pool.entryIds.map((entryId, index) => [entryId, index]));
    const references = db.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === tournamentId && reference.stage === 'pool' && reference.poolId === pool.id,
    );
    for (const reference of references) {
      if (reference.matchId === null) continue;
      const a = reference.slotA.type === 'entrant' ? reference.slotA.entryId : null;
      const b = reference.slotB.type === 'entrant' ? reference.slotB.entryId : null;
      if (!a || !b) continue;
      const winner = (rank.get(a) ?? 0) <= (rank.get(b) ?? 0) ? 'A' : 'B';
      const result = recordAdministrativeResult(
        db,
        { matchId: reference.matchId, resultKind: 'forfeit', winner, reason: 'Seeded test pool result', actor: 'Host' },
        c,
      );
      if (!result.ok) throw new Error(result.issues.map((issue) => issue.message).join('; '));
      db = result.db;
    }
  }
  return { db, tournamentId };
}

function clubWithActiveSession(): ClubDatabase {  const db = withFacilities(freshDb());
  for (const [id, name] of [
    ['p1', 'Alex Rivera'],
    ['p2', 'Maya Chen'],
    ['p3', 'Jordan Park'],
    ['p4', 'Sofia Reyes'],
  ] as Array<[string, string]>) {
    addPlayer(db, id, { fullName: name });
  }
  db.openPlaySessions.push({
    id: 's1',
    name: 'Morning Open Play',
    date: '2026-12-18',
    startTime: '08:00',
    endTime: null,
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: null,
    scoringSnapshot: SCORING,
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const arrivedAt = new Date(Date.now() - 60 * 60_000).toISOString();
  for (const playerId of ['p1', 'p2', 'p3', 'p4']) {
    db.sessionParticipants.push({
      id: `sp-${playerId}`,
      sessionId: 's1',
      playerId,
      status: 'present',
      arrivedAt,
      lastAvailableAt: arrivedAt,
      departedAt: null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return db;
}

test.describe('Stage 2 host flows', () => {
  test('generates the next weighted match from the session pool', async ({ page }) => {
    await seed(page, clubWithActiveSession());
    await page.goto('./#/open-play?session=s1');

    const actions = page.locator('section[aria-label="Matchmaking actions"]');
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: 'Suggest next match' }).click();
    await expect(actions).toContainText(/Match created|share the exact top score/);
    const assign = actions.getByRole('button', { name: 'Assign selected candidate' });
    if (await assign.isVisible()) await assign.click();
    await expect(actions).toContainText(/Match created|Host-selected candidate/);
    await expect(page.locator('section[aria-label="Session matches"]')).toContainText('scheduled');
  });

  test('lists a recurring series and generates its rolling occurrences', async ({ page }) => {
    await seed(page, clubWithSeries());
    await page.goto('./#/open-play');

    const seriesCard = page.locator('section[aria-label="Recurring series"]');
    await expect(seriesCard).toContainText('Weekly Club Night');
    await expect(seriesCard).toContainText('0 occurrence(s)');
    await seriesCard.getByRole('button', { name: 'Generate' }).click();
    await expect(seriesCard).toContainText('occurrence(s) generated');
    const sessions = page.locator('section[aria-label="Open Play sessions"]');
    await expect(sessions).toContainText('Weekly Club Night');
  });

    test('adds a walk-in to a draft tournament', async ({ page }) => {
    const { db, tournamentId } = clubWithDraftTournament();
    await seed(page, db);
    await page.goto(`./#/tournaments?tournament=${tournamentId}`);

    const entries = page.locator('section[aria-label="Tournament entries"]');
    await entries.getByRole('button', { name: 'Walk-in' }).click();
    const dialog = page.getByRole('dialog', { name: /Add a walk-in/ });
    await dialog.getByLabel('Alex Rivera').check();
    await dialog.getByLabel('Maya Chen').check();
    await dialog.getByRole('button', { name: 'Add walk-in' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(entries).toContainText('Alex Rivera & Maya Chen');
  });

  test('qualifies pool entries and generates the championship stage', async ({ page }) => {    const { db, tournamentId } = clubWithPlayedPools();
    await seed(page, db);
    await page.goto(`./#/tournaments?tournament=${tournamentId}`);

    const card = page.locator('section[aria-label="Pool qualification and championship"]');
    await expect(card).toBeVisible();
    await card.getByLabel('Advancing entries per pool').fill('2');
    await card.getByLabel('Championship format').selectOption('single-elimination');
    await card.getByRole('button', { name: 'Save qualification rules' }).click();
    await expect(card).toContainText('Qualification rules saved');

    await card.getByRole('button', { name: 'Qualify entries' }).click();
    await expect(card).toContainText('4 qualified');

    await card.getByRole('button', { name: 'Generate championship' }).click();
    const dialog = page.getByRole('dialog', { name: 'Generate the championship stage?' });
    await dialog.getByRole('button', { name: 'Generate' }).click();
    await expect(card).toContainText('Championship generated');

    const bracket = page.locator('section[aria-label="Bracket visualization"]');
    await expect(bracket).toBeVisible();
    await expect(bracket).toContainText('Championship');
  });

  test('dashboard quick actions reach their modules and open match setup', async ({ page }) => {
    await seed(page, freshDb());
    await page.goto('./#/');
    const quick = page.locator('section[aria-label="Quick actions"]');
    await expect(quick.getByRole('button', { name: 'Add player' })).toBeVisible();
    await quick.getByRole('button', { name: 'Start Open Play' }).click();
    await expect(page).toHaveURL(/#\/open-play/);

    await page.goto('./#/');
    await quick.getByRole('button', { name: 'Record result' }).click();
    await expect(page.getByRole('dialog', { name: 'Record a match' })).toBeVisible();
  });

  test('edits rating parameters prospectively from settings and persists them', async ({ page }) => {    await seed(page, freshDb());
    await page.goto('./#/settings');
    const card = page.locator('section[aria-label="Rating parameters"]');
    await expect(card).toBeVisible();
    await card.getByLabel('K factor').fill('0.08');
    await card.getByRole('button', { name: 'Save rating parameters' }).click();
    await expect(card).toContainText('Rating parameters saved');
    await page.reload();
    await expect(page.locator('section[aria-label="Rating parameters"]').getByLabel('K factor')).toHaveValue('0.08');

    const defaults = page.locator('section[aria-label="Session and match defaults"]');
    await defaults.getByLabel('Scoring preset').selectOption({ label: '11 points · best of 5 · win by 2' });
    await defaults.getByRole('button', { name: 'Save defaults' }).click();
    await expect(defaults).toContainText('Defaults saved');
  });

  test('new sessions and tournaments start from the configured scoring defaults', async ({ page }) => {
    const db = freshDb();
    db.settings.scoringDefaults = { mode: 'side-out', targetScore: 15, winByTwo: true, bestOf: 1 };
    await seed(page, db);

    await page.goto('./#/open-play');
    await page.getByRole('button', { name: 'New session' }).click();
    const sessionDialog = page.getByRole('dialog', { name: 'New session' });
    await expect(sessionDialog.getByLabel('Target score')).toHaveValue('15');
    await expect(sessionDialog.getByLabel('Best of')).toHaveValue('1');
    await sessionDialog.getByRole('button', { name: 'Cancel' }).click();

    await page.goto('./#/tournaments');
    await page.getByRole('button', { name: 'New tournament' }).click();
    const tournamentDialog = page.getByRole('dialog', { name: 'New tournament' });
    await expect(tournamentDialog.getByLabel('Target score (optional)')).toHaveValue('15');
    await expect(tournamentDialog.getByLabel('Best of (optional)')).toHaveValue('1');
  });

  test('editing an existing session keeps its recorded scoring snapshot', async ({ page }) => {
    const db = clubWithActiveSession();
    // Club defaults differ from the session's recorded snapshot.
    db.settings.scoringDefaults = { mode: 'side-out', targetScore: 15, winByTwo: true, bestOf: 1 };
    await seed(page, db);
    await page.goto('./#/open-play?session=s1');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit session' });
    await expect(dialog.getByLabel('Target score')).toHaveValue('11');
    await expect(dialog.getByLabel('Best of')).toHaveValue('3');
  });
});

# Dinkr Tournament Management

**Authoritative rules:** [PRD v2.1 Addendum](./PRD_V2.1_ADDENDUM.md) (§18.5–§18.11 and clarifications P-1–P-6, DE-1, C-1, SW-1–SW-3, O-1–O-5, SC-1–SC-3, SN-1–SN-3); [PRD v2.0 §10](./PRD.md#10-tournament-management)  
**Related documents:** [`MATCH_SCORING.md`](./MATCH_SCORING.md), [`RATING_SYSTEM.md`](./RATING_SYSTEM.md), [`DATA_MODEL.md`](./DATA_MODEL.md)

## 1. Purpose and supported formats

Dinkr v1 supports tournaments with:

1. Round Robin
2. Swiss
3. Pool Play
4. Single Elimination
5. Double Elimination
6. Consolation bracket

Generation must use stable entrant/team/player IDs, be reproducible from saved tournament configuration, and respect the exact rules below. The application implements Round Robin, Pool Play with qualification to a championship stage, single-elimination and double-elimination generation/progression, the optional consolation path and Swiss round generation in the domain layer, with host UI for each; remaining work is E2E coverage, not a fake shell.

### Tournament setup fields

- Stable tournament ID, name, date, start time, venue, selected court IDs.
- Match format (`singles` or `doubles`) consistent with entry composition.
- Tournament format (one of the six above, or a supported configured combination such as pool play feeding championship/consolation).
- Entry mode: singles (1 player per entry) or fixed doubles (2 distinct players per entry who stay partners for the tournament).
- Player/team roster, seeds, seeding configuration, qualification rules.
- Scoring rules snapshot (permitted presets from [`MATCH_SCORING.md`](./MATCH_SCORING.md)).
- Status: Draft, In Progress, Completed, Cancelled.
- Roster-lock timestamp, notes, audit history, snapshots.
- No rotating-doubles tournament mode or mixed-format tournament unless separately approved later.

Entries retain stable entry IDs; names are display snapshots only. A tournament cannot contain duplicate active entries for the same player(s) in normal singles/fixed-doubles setup. Live/historical matches keep captured participant names when later changes occur.

## 2. Seeding (§18.5 A)

Priority order:

1. Host-assigned manual seed (lower number = stronger; must be unique).
2. Eligible current official rating, descending. Doubles use the average of the two partners' current ratings.
3. Greater number of eligible completed matches, descending. For doubles use the sum of both partners' eligible counts (order-equivalent to average for two-player teams).
4. Deterministic random draw using a recorded seed.

Unseeded entrants are ordered by rating, then eligible-match count, then deterministic draw. Never use display names as seeding identity.

### Deterministic draw (`mulberry32-v1`)

Store an unsigned 32-bit `drawSeed` (host-supplied or generated before drawing) and algorithm version with the tournament config. Canonically order unseeded entries by stable entry ID ascending, generate one draw value per entry in that order using the uint32 Mulberry32 formula in Addendum P-2, then sort by draw value ascending with entry ID only for an exact draw-value tie. Persist stats/seed/version/raw values/order so reopening or re-running reproduces exactly the same result.

## 3. Pool distribution and advancement (§18.5 B–D)

### Sizing

For `N` entrants: `N=0` → no pools; `N=1..4` → one pool of size `N`; `N=5` → two pools of sizes 3 and 2; `N≥6` → pool count `k = floor(N/3)`, base size `base = floor(N/k)`, and the first `r = N mod k` pools receive `base+1` while the rest receive `base`. Pool sizes always differ by at most one; for N≥6 this gives only sizes 3 and 4, and N=5 gives the unavoidable balanced 3+2 split. For 12 entrants this gives four pools of 3.

### Snake placement

Place seeds in rank order (1 strongest) through pools in alternating direction: P1..Pk, then Pk..P1, repeating and skipping any full pool. This distributes stronger seeds evenly and produces four balanced pools for 12 entrants.

### Twelve-team reference configuration

Supported preset, **not universal**:

- 12 entrants → four pools of three.
- Round Robin within each pool.
- Top two from each pool advance → eight-entrant championship bracket.
- The four non-advancing entrants may enter optional consolation.

The host may choose this preset or configure other qualification rules explicitly. There is no universal default advancing count; if qualification rules are absent, no automatic advancement is inferred and UI requires configuration.

### Fixtures and standings

Each pool runs Round Robin fixtures among its members. Pool standings are separate per pool using §4 below. Pool assignment and advancement history are preserved.

## 4. Standings and tiebreakers (§10.7, §18.5 D)

For a pool or applicable standings group, order by:

1. Match wins.
2. Head-to-head result **only when exactly two teams are tied**.
3. Point differential.
4. Points scored.

For three or more tied teams, do **not** use head-to-head first; apply point differential then points scored after wins. If all criteria remain equal, flag the tie for host resolution; never use team/player name, ID, seed, rating, or alphabetical order as an automatic sporting tiebreak and do not auto-qualify a tied team.

Point differential = points scored minus points conceded across valid completed matches in that standings group. Points scored = total points scored in those matches.

Counting rules:

- Completed played matches count normally.
- Scheduled, in-progress, and void matches never count as wins/losses/points.
- Administrative forfeits/walkovers count for bracket progression/standings using their owner-defined administrative scores, but remain excluded from played statistics and ratings.
- BYEs are not played matches or wins in played stats; advancement is explicit.

## 5. Round Robin

- Schedule each entrant against every other entrant in the same group once (unless a different count is explicitly configured later by an approved rule; not currently).
- Complete fixture list with no duplicate pairing, deterministic from entrant/seed order; current circle method is deterministic.
- Record results per match; derive standings from completed valid results only.
- Regeneration must take a pre-operation snapshot, preserve unrelated records, preserve results unless explicitly reset via protected workflow, and never silently delete results. Current implementation blocks round-robin regeneration when existing fixtures have results/live state.
- Round-robin-only regeneration must only replace round-robin references/matches for that tournament, never other tournament formats/stages.

## 6. Single elimination

- Bracket size `P` = next power of two ≥ `N`; byes `B = P - N` go to highest seeds 1..B.
- Canonical seed slot order recursively: `order(1)=[1]`; for `2M` slots replace each `s` in `order(M)` with `[s, 2M+1-s]`. Examples: 4 slots `[1,4,2,3]`; 8 slots `[1,8,4,5,2,7,3,6]`.
- Empty seed slots `> N` represent explicit byes. Highest seeds receive them naturally in canonical placement and byes distribute across bracket sections as fairly as the power-of-two layout permits.
- A bye advances the entrant without creating a played match, win stat, or rating event.
- Each bracket slot references entrant ID or winner-of/loser-of source match (`TournamentMatchReference`); never copy a mutable display name as bracket identity.
- Winner advances to the next slot; loser is eliminated from championship path.
- If prior same-tournament results would create a first-round rematch, deterministic placement swaps preserving seed protection/byes/sections should avoid it where possible; otherwise warn the host. Never fabricate results.
- Corrections/voids upstream flag dependent matches for host review; no silent inconsistent downstream advancement.

## 7. Double elimination

- Track winners bracket, losers bracket, and Grand Final, using winner-of/loser-of references.
- Every participant starts with zero losses. A winners-bracket loss sends the participant to the losers bracket; a second loss eliminates them from the championship.
- Winners-bracket champion reaches the Grand Final undefeated (0 losses). Losers-bracket champion reaches the Grand Final with 1 loss.
- If winners-bracket champion wins the Grand Final, they are champion.
- If losers-bracket champion wins the Grand Final, both sides have one loss: a separate **Grand Final Reset** is mandatory using the same tournament scoring snapshot. Winner of the reset is champion; loser has two losses and is eliminated. Do not omit or treat the first final as final in that case.
- Bracket slots always reference source matches/entrants; never rely on stale copied team names.

## 8. Consolation

Consolation is optional and configured before the tournament starts:

- Host selects eligible entrants from those eliminated from the championship path and chooses the entry stage before play begins.
- For the 12-team pool preset, the four teams failing to advance may be selected for consolation; this is an example, not automatic.
- Consolation is single elimination by loss: one consolation loss eliminates the participant.
- Matches use the tournament's configured scoring snapshot.
- A final determines the Consolation Champion; championship results/standings are unaffected.
- Entry timing and participant list are persisted; no silent additions after start.

## 9. Swiss (§18.8)

### Rounds

Default `Rounds = CEILING(LOG2(Participant_Count))`, with the minimum of 3 rounds applied whenever participant count allows (N≥3):

| Participants `N` | Default rounds |
|---:|---:|
| 0–1 | 0 |
| 2 | 1 |
| ≥3 | `max(3, ceil(log2 N))` (e.g. N=3 → 3, N=4 → 3, N=12 → 4) |

Host may configure a different positive round count before the tournament starts; persist it. Byes count as a round played for schedule/points but are not actual matches/ratings.

### Tournament points

| Result | Points |
|---|---:|
| Win | 1 |
| Draw | 0.5 only if an explicitly configured format permits draws; default presets do not |
| Loss | 0 |
| Bye | 1 |

### Ranking and tiebreakers

Apply in order within tied groups:

1. Tournament points.
2. Head-to-head only if the tied group is exactly two participants and they played each other.
3. Opponents' cumulative tournament points (sum of each faced opponent's current tournament points per meeting; bye contributes 0).
4. Point differential.
5. Total points scored.
6. Original seed (ascending).

### Pairing each round

Before round 1 rank by original seed. After each round, re-rank using the tiebreakers above. Then:

1. If odd participant count, assign the bye to the lowest-ranked participant who has not received a bye; only if all have had one, choose the lowest-ranked with fewest prior byes. Bye awards 1 tournament point.
2. Pair remaining participants to avoid repeat opponents whenever a perfect matching with zero repeats exists; otherwise minimize repeats.
3. Among pairings meeting step 2, minimize the sum of absolute differences of current rank positions (pair similar standings).
4. Break remaining pairing tie lexicographically by ranked participant order; place higher-ranked participant on Side A for deterministic display.

### Champion

Highest final standing is champion. A separate championship match occurs only if explicitly configured before start using an explicit configured participant rule; never silently add one.

## 10. Tournament operations (§18.9)

### Late arrivals

Default grace period: **10 minutes** after scheduled match/check-in time. Host may mark late/available within grace or extend/waive with audit. Only host action records no-show/forfeit; no automatic silent rewrite of completed matches.

### Forfeits/walkovers

Administrative scores (exact, regardless of preset target):

| Format | Administrative score |
|---|---|
| One game | 11–0 |
| Best of 3 | 11–0, 11–0 |
| Best of 5 | 11–0, 11–0, 11–0 |

For bracket progression and standings only. Never a played match, never affects ratings, never creates played win/loss or eligible-match count. Distinct result kind/label; reason/time/actor recorded. In-progress affected match requires explicit host resolution.

### Withdrawals

- Before play: remove participant; rebuild only if no dependent match results exist; snapshot before.
- After play begins: preserve completed matches, mark participant withdrawn, resolve remaining unplayed scheduled matches involving them using administrative forfeits/walkovers (opponent wins) or vacant slots; flag downstream effects.

### Replacements

- Before first match: host may replace participant; snapshot/audit.
- After play begins: requires host approval; preserve original participant identity/history, record replacement and reason, never rewrite completed matches. Replacement applies prospectively to unplayed matches in that entry slot. Entry seed/bracket position remains with the slot; replacement does not inherit old ratings/history.

### Walk-ins

Host may add only if format and state permit without silently rebuilding after completed matches. Draft/not-started fields may add under seeding rules; after play begins, only into an explicitly open-entry format or vacant/replacement slot with no contradiction, snapshot/audit. Otherwise block.

### Disqualification

Record participant, reason, time, responsible administrator, affected matches, and resulting progression. Exclude from future play. Resolve remaining unplayed scheduled matches as administrative forfeits/walkovers where applicable, flag dependent bracket matches needing review, and never silently rewrite completed results. In-progress matches require explicit host resolution.

### Corrections

- Preserve original result; append new result version with reason/administrator.
- Snapshot before correction if progression affected.
- Recalculate affected standings; identify dependent downstream matches and flag them for host review; do not silently rewrite completed results/rebuild brackets.
- Keep audit trail forever; host resolves flagged dependencies explicitly.
- Ratings use deterministic correction/replay in [`RATING_SYSTEM.md`](./RATING_SYSTEM.md).

## 11. Scheduling and rest (§18.10)

### Hard constraints

- A player cannot participate in simultaneous/overlapping matches.
- A court cannot host simultaneous/overlapping matches.
- Matches must use courts assigned to the tournament (`tournament.courtIds`).
- These constraints cannot be overridden.

### Default rest (both required; the stricter applies)

1. At least one other complete tournament match must complete between a player's consecutive appearances, and
2. At least 15 minutes between the previous match's actual completion and the next match's scheduled start.

When a match runs long, the next must wait, move, or use an audited host override. Host may override rest constraints only for emergencies with recorded reason, administrator, timestamp, and affected match; override never permits simultaneous play.

### Scheduling priority

Automatic scheduling or ordered suggestions process in strict tier order:

1. Championship and progression-critical matches.
2. Participants waiting longest (earliest/available since check-in or last completion, reset when assigned; consistent with Open Play waiting).
3. Matches that unlock the next bracket stage.
4. Other eligible matches.

Within-a-tier ordering is deterministic/transparent; stable ID only breaks display ties, not sporting merit. Manual host scheduling is always available and may deviate from priority order; rest override still requires recorded reason/audit. Show clearly whenever a requested manual schedule cannot satisfy constraints.

### Manual assignment

The host can manually assign/change courts, order, and scheduled start times for unstarted matches. Tournament scheduling validates both default rest rules when a scheduled start time is provided (15-minute gap and at least one intervening completed match) and accepts them only through an audited emergency override with reason, actor and timestamp; simultaneous player/court conflicts remain hard validation errors. Deterministic SC-3 ordered suggestions are shown to the host, who remains free to schedule manually.

## 12. Snapshots and retention (§18.11)

### When snapshots are required

Before any of:

- Bracket regeneration
- Format changes
- Reseeding
- Pool rebuilding
- Participant removal
- Participant replacement
- Result corrections affecting progression
- Restoration (the restore transaction creates its recovery snapshot)

### Contents

For that tournament: configuration, participants/teams/entries, seeds, pools, matches, full result versions, standings/reproducible standings data, court assignments, scheduling, operations/source references, timestamp, reason, schema version. Schema-versioned payload. Unrelated club records are not included or overwritten.

### Retention defaults

Keep/protect union of:

- Latest 50 snapshots per tournament.
- All snapshots less than 180 days old (minimum 180-day retention).
- All pinned snapshots (never auto-deleted).
- Latest 10 snapshots (never auto-deleted, even if settings change).
- The only known-good recovery snapshot (including latest restore recovery/rollback anchor) — never auto-deleted.

Automatic pruning may delete a snapshot only if it is older than 180 days AND not pinned AND not latest 10/latest 50 AND not the protected only-good recovery snapshot. Latest order by creation timestamp descending, ID only for deterministic ties. Manual deletion requires confirmation and obeys the same protected guards; deletion audited. Never auto-prune blindly.

### Restore sequence

1. Validate snapshot schema, references, matches/result versions, prerequisites, and cross-record integrity without changing current data.
2. Show preview of what will be restored/changed.
3. Create and verify a recovery snapshot of current tournament state.
4. Apply atomically to the club database transaction (only tournament-owned records).
5. Read back and verify consistency.
6. On any failure restore exact pre-operation state and report failure; never leave partial restore. Recovery snapshot remains preserved when possible.

Restore cannot reference missing players/venues/etc; validation fails with no state change if prerequisites are gone. Completed tournament records remain accessible after completion.

## 13. Implementation status

Implemented: draft CRUD, entries, manual seeds, deterministic Round Robin generation/regeneration safeguards, Pool Play generation with balanced pools, manual court/queue scheduling with simultaneous player/court conflict checks, rest-aware scheduling with audited emergency override, entry exit resolution (withdrawal/no-show/disqualification resolves unplayed matches as administrative forfeits, snapshots first, preserves completed results), result versions and standings with unresolved ties flagged, regeneration snapshots with the expanded payload, deterministic seeding order/draw (`mulberry32-v1`), single-elimination bracket generation and progression, double elimination with the mandatory conditional Grand Final Reset, the optional consolation path for host-selected eliminated entries, Swiss round generation with explicit byes and SW-2 ranking, bracket-node materialization from winner-of/loser-of sources, snapshot pinning/retention/atomic restore, downstream host-review flags on corrections/voids, pool qualification with explicit host tie resolution, championship-stage generation, entry operations and walk-ins, roster locking, SC-3 ordered scheduling suggestions, and a read-only bracket map. Covered by unit tests (`tests/unit/tournamentFormats.test.ts`, `tournamentCommands.test.ts`, `tournamentStages.test.ts`, `tournamentBracket.test.ts`, `tournamentQualification.test.ts`, `tournamentSchedulingPriority.test.ts`).

Not yet verified: GitHub Pages production deployment verification. The application must not represent that as complete.

# Dinkr Match Scoring

**Authoritative rules:** [PRD v2.1 Addendum §18.3](./PRD_V2.1_ADDENDUM.md#183--match-scoring), clarifications S-1–S-4; [PRD v2.0 §5](./PRD.md#5-match-formats-and-scoring)  
**Related documents:** [`OPEN_PLAY.md`](./OPEN_PLAY.md), [`TOURNAMENTS.md`](./TOURNAMENTS.md), [`RATING_SYSTEM.md`](./RATING_SYSTEM.md), [`DATA_MODEL.md`](./DATA_MODEL.md)

## 1. Fixed scoring mode

Dinkr supports **traditional side-out scoring only**. Rally scoring is not supported, must not be a selectable option, and must never label side-out scoring as "rally scoring." The mode is fixed to `"side-out"`.

### Supported formats

- **Singles:** one player per side.
- **Doubles:** two distinct players per side. This is the primary Open Play format.

A player cannot appear on both sides or in two simultaneous matches. Side/player identity is stored by stable `playerId`, with captured display-name snapshots for history (names are never identity).

## 2. Defaults and approved presets

### Defaults

| Setting | Default |
|---|---|
| Scoring system | Traditional side-out |
| Target score | 11 |
| Win-by-two | Yes, always |
| Match format | Best 2 of 3 (first to 2 games) |
| Short tournament game | 15 (one game to 15) |
| Long tournament format | Best 3 of 5 (first to 3 games, games to 11) |
| Rally scoring | Disabled / unsupported |

### Approved presets (Addendum S-1)

| Preset | Target | Win by | Best of | Notes |
|---|---:|---:|---:|---|
| Default / Best 2 of 3 | 11 | 2 | 3 | Open Play default and standard match |
| One game to 11 | 11 | 2 | 1 | Approved alternative |
| Short tournament game | 15 | 2 | 1 | Tournament short-game default |
| One game to 21 | 21 | 2 | 1 | Approved alternative |
| Long tournament format | 11 | 2 | 5 | Tournament long-format default |

- `winByTwo` is always true and cannot be disabled.
- Multi-game best-of-3/best-of-5 presets use games to 11; no other multi-game target combination is in the approved list. Do not silently accept arbitrary target/best-of combinations.
- Best-of setting must be a positive odd number in the approved set (`1`, `3`, `5`).
- No approved preset can end in a draw.
- Scoring configuration is **stored with the match** (snapshot at creation/start). Later Settings changes affect only future matches and never alter historical results.

## 3. Traditional side-out rules

1. Only the serving side can score a point.
2. The receiving side winning a rally never scores on that rally.
3. **Singles:** each side has one server. If the server loses a rally, side-out; the receiver becomes server.
4. **Doubles service sequence:** after the initial-service exception, each side has two servers per service turn. If the first server loses a rally, their partner becomes second server (the receiving side does not score). If the second server loses a rally, side-out. The serving team's first server continues serving while winning rallies.
5. **Initial-service exception:** at the start of every game, the first serving side has only one server for its initial service turn (`initialServiceTurn = true`). If that server loses any rally during that turn—including the opening rally at 0–0—service goes directly to the other side (side-out) rather than rotating to a second server. If the first server keeps winning rallies, the side keeps serving with that same server. The first side-out clears `initialServiceTurn` for the rest of that game, so the incoming serving side and all later service turns use the normal doubles two-server sequence. `initialServiceTurn` resets to `true` at the start of every new game. Preserve the engine's verified traditional initial-service behavior and tests.
6. A doubles team swaps its two court positions whenever it scores a point.
7. After a side-out, the new serving side's server is the player in the right court when that side's score is even, or the left court when its score is odd.
8. At the start of the next game, the previous game's winner serves first and service resets to the initial-service condition.
9. `undo` restores the exact prior score, serving side, server number, server player index, court positions, game status, game winner, and initial-service state. A fault or side-out must never award a point to the receiver.
10. Score/service state persists independently per active match across pause, reload, and app restart. Multiple courts have independent live snapshots.

## 4. Game and match completion

A game ends when a side's score is at least the target and leads by 2 (all presets use win-by-two). Examples: at target 11, 11–9 wins; 11–10 does not; 12–10 wins. `gamesNeeded = floor(bestOf / 2) + 1` (Best of 3 → 2, Best of 5 → 3).

A match is completed only with a valid confirmed final result containing all played games, valid winners/scores, no extra games beyond best-of, and a match winner consistent with game wins. In-progress and scheduled matches never count as completed; paused matches remain in progress with persisted pause state.

### Match lifecycle and statuses

- **Scheduled:** generated or created, not started; does not count as played, no statistics/ratings.
- **In progress:** scoring started; one durable independent live snapshot. May be paused/resumed without leaving in-progress status.
- **Completed:** valid result confirmed; immutable result becomes version 1 or next version if corrected. Derived stats/standings and eligible rating application happen transactionally.
- **Void:** host-voided with reason; excluded from statistics/standings/ratings; if a prior eligible completed match is voided, effects are reversed through supersession/replay, never by deleting history.

A scheduled match may be manually edited/reassigned before starting. An in-progress match remains intact across attendance/departure/regeneration events and requires explicit host resolution to complete or void. Every match stores participant ID/name snapshots, format, scoring snapshot, games, winner, court/order, status, timestamps, eligibility flag/reason, result version history, notes, and audit metadata.

### Result corrections

Corrections never overwrite historical result versions. The host gives a reason; the prior `MatchResultVersion` is preserved; a new version with corrected score/winner is appended; derived stats/standings recalculate; tournament downstream dependencies flag for host review; rating replay follows [`RATING_SYSTEM.md`](./RATING_SYSTEM.md). A correction never depends on the live scoring snapshot still existing.

## 5. Forfeits and walkovers (administrative results)

Forfeits/walkovers are recorded **separately from played matches** with a distinct result kind and label:

| Format | Administrative score |
|---|---|
| One game | 11–0 |
| Best of 3 | 11–0, 11–0 |
| Best of 5 | 11–0, 11–0, 11–0 |

Even if a different target score preset is configured, the owner-authorized administrative scores above apply. These scores are used only for bracket progression and tournament standings. A forfeit/walkover:

- Never counts as a played match.
- Never increments eligible-match counts or played win/loss statistics.
- Never affects ratings.
- Never appears as a played rating result in player history.
- Is preserved with reason, timestamp, actor, and the affected participant(s).

## 6. Persistence and UX rules

- Persist every confirmed action (score event, undo, pause/resume, timeout if supported) so reload/offline interruption resumes exactly.
- Provide clear serving side/server indicator; keep existing Dinkr scoring interface identity and animations.
- Respect reduced motion, keyboard/touch access, responsive widths and dialog focus/scroll rules.
- Show validation/completion/confirmation state; prevent premature/duplicate final confirmation.
- The scoring engine is pure/domain-level; UI must not compute serve/score transitions independently.
- Paused/resumed, corrected, voided, and forfeit states must be visibly distinguished.

## 7. Current implementation gap (Stage 1)

At baseline `904aeb5`:

- A pure traditional side-out engine and live snapshot persistence exist and cover singles/doubles service transitions, undo, pause, win-by-two, and best-of progression.
- However Settings scoring defaults are still represented as unresolved/nil (`targetScore`, `winByTwo`, `bestOf` null), and the engine accepts general target/best-of configuration.
- Stage 2 must apply the owner defaults/presets, remove unresolved-gate messaging, enforce fixed win-by-two and approved presets, ensure rally scoring is absent, add distinct forfeit/administrative result handling, and add golden tests for the preset limits and new UI flows. Until then, the rules above are authoritative but not fully implemented.

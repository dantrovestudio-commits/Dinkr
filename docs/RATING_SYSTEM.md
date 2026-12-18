# Dinkr Rating System

**Authoritative rules:** [PRD v2.1 Addendum §18.1](./PRD_V2.1_ADDENDUM.md#181--player-rating-system) and [PRD v2.0 §9](./PRD.md#9-official-rating-system)  
**Rule version label for implementation:** `dinkr-rating-v1` (a version identifier, not a parameter)  
**Scope:** Official club ratings, eligibility, calculation, ledger, corrections, replay, and worked examples.

> This is **Dinkr's owner-authorized, Elo-style club formula**. It is not DUPR or any other proprietary rating algorithm. Do not substitute another formula, parameter, or sporting rule.

## 1. Purpose and guarantees

The official rating system maintains each player's numeric club rating from eligible completed matches. It must be transparent, auditable, reproducible, and correctable. A completed eligible match applies its effect at most once; duplicate clicks, reloads, retries, and restore/import operations must never duplicate applications. Prior ledger entries are never deleted or silently edited.

Ratings are distinct from **divisions**. Divisions are host-managed club groupings and are never inferred from ratings. Rating classification (Provisional / Developing / Established) is derived from eligible completed-match count, not rating value or division.

## 2. Parameters (`dinkr-rating-v1`)

| Parameter | Owner value | Stored field suggestion |
|---|---:|---|
| Initial rating | 2.50 | `startingRating` |
| Minimum rating | 2.00 | `minimumRating` |
| K-factor | 0.060 | `kFactor` |
| Margin multiplier coefficient | 0.500 | `marginMultiplier` |
| Expected-outcome divisor | 0.350 | `expectedOutcomeDivisor` |
| Maximum rating change per match | ±0.150 | `maximumRatingChange` |
| Maximum rating | none specified | `maximumRating = null` (unlimited) |

New players receive 2.50 unless an administrator assigns a different initial rating not below 2.00. That assignment is an initial assessment/audit event, never disguised as a match result.

The host may change rating parameters in Settings only with clear scope explanation. Parameter changes are prospective by default; they never silently rewrite historical ratings. Each match stores its parameter snapshot/version. Historical replay with different parameters is a separate, explicit, previewed, snapshot-protected, audited operation.

## 3. Classification

Classification is derived **only** from the count of rating-eligible completed matches:

| Eligible completed matches | Classification | K multiplier |
|---|---:|---:|
| 0–8 | Provisional | 1.50 |
| 9–19 | Developing | 1.00 |
| 20+ | Established | 0.75 |

Scheduled, in-progress, void, cancelled, friendly, practice, exhibition, external-tournament, and unplayed forfeit/walkover matches never increase the eligible count. **Deterministic clarification R-5:** the K multiplier for a match uses the player's classification from eligible matches completed **before** that match in chronological order (a player entering their ninth eligible match with 8 prior matches is Provisional for that match; the count increments afterward).

## 4. Eligibility

| Match category | Eligible for rating |
|---|---|
| Team Open Play | Yes, once completed and valid |
| Approved internal mini-tournament | Yes, only when explicitly identified/approved as an internal club mini-tournament match |
| External tournament | No |
| Friendly | No |
| Practice | No |
| Exhibition | No |
| Forfeit without actual play / walkover | No |
| Cancelled match | No |
| Voided match | No |
| Scheduled / in-progress match | No |

An event is not inherently eligible or ineligible; the linked match and its explicit eligibility reason determine eligibility. External tournament results may be stored for reference but never change official club ratings. Administrative forfeit scores are for bracket progression/standings only and never enter this formula.

**Implementation mapping note (Stage 2):** the current categories (`open-play`, `tournament`, `event`, `practice`, `friendly`, `standalone`, `external-tournament`) do not yet include a distinct approved-internal-mini-tournament marker. Stage 2 must require an explicit approved-internal designation/eligibility flag for internal mini-tournament matches and must always mark `external-tournament`, `friendly`, `practice`, and unapproved/standalone/event matches ineligible. No host UI action may silently make an ineligible category eligible.

## 5. Formula

All calculations for one match use the same pre-match rating snapshot for every participant and are committed atomically.

### 5.1 Team strength

Singles: `Rating_A` and `Rating_B` are the players' ratings.

Doubles:

```text
Team_Average_A = (Player_A1_Rating + Player_A2_Rating) / 2
Team_Average_B = (Player_B1_Rating + Player_B2_Rating) / 2
```

### 5.2 Expected outcome

```text
Expected_A = 1 / (1 + 10 ^ ((Team_Average_B - Team_Average_A) / 0.350))
Expected_B = 1 - Expected_A
```

Use the 0.350 expected-outcome divisor exactly. In singles substitute the individual ratings.

### 5.3 Actual outcome

| Result | Actual outcome |
|---|---:|
| Win | 1.0 |
| Loss | 0.0 |
| Draw | 0.5 (only when the configured format explicitly permits draws) |

All approved scoring presets are win-by-two and cannot end drawn. Do not infer draws from Swiss's 0.5 tournament-point row; see clarification R-6.

### 5.4 Margin of victory

`Points_For` and `Points_Against` are the side's total points scored/conceded across every game actually played in the match's current valid result; unplayed games in the series are excluded (R-1). Administrative forfeits/walkovers never use this formula.

```text
Margin_Ratio      = ABS(Points_For - Points_Against) / (Points_For + Points_Against)
Margin_Multiplier = 1 + (0.500 × Margin_Ratio / 0.350)
```

If `Points_For + Points_Against == 0`, reject the calculation as invalid and create no ledger entry. Margin scales the rating change; it never substitutes for win/loss actual outcome.

### 5.5 Experience-adjusted K

```text
Player_K = 0.060 × Classification_Multiplier
```

For doubles, `Effective_K` is the arithmetic mean of all **four** participants' `Player_K` values (not per-team averages). For singles it is the mean of both players' `Player_K` values. **R-3:** both teams use the same shared `Effective_K` for that match.

### 5.6 Change, cap, rounding, floor

For each team, using its own expected and actual outcomes:

```text
Raw_Delta = Effective_K × (Actual_Outcome - Expected_Outcome) × Margin_Multiplier
Delta     = CLAMP(Raw_Delta, -0.150, +0.150)
New_Rating = MAX(2.00, Previous_Rating + Delta)
```

Deterministic implementation order (R-2, R-4):

1. Calculate expectation, margin, K, and `Raw_Delta` with sufficient internal precision; do not round intermediates (retain at least 12 significant fractional guard digits; avoid binary artifacts at `.xx5`).
2. Clamp `Raw_Delta` to `[-0.150, +0.150]`.
3. Round the clamped delta to two decimal places **half away from zero** (`-0.015 → -0.02`, `+0.015 → +0.02`).
4. Add the rounded delta to the already-two-decimal previous rating.
5. Apply the 2.00 minimum floor.
6. Store the two-decimal new rating. Store `ratingChange = newRating - previousRating`.

Both members of a doubles team receive the same calculated team delta before the per-player floor. If one member's floor truncates a negative change (for example previous 2.01 + (-0.05) → candidate 1.96 → new 2.00), both still used the same calculated delta, but that player's stored ledger change is `-0.01` because the ledger change must equal new minus previous. The opposing team calculates its own delta from its own expected/actual outcomes using the same shared K and margin.

## 6. Worked examples

All examples use `dinkr-rating-v1`, `Expected = 1 / (1 + 10^((R_B - R_A)/0.350))`, and margin `1 + 0.5 × ratio / 0.350`. Values are shown to six decimals for explanation; only the final delta/new rating is rounded to two decimals.

### Example 1 — Singles win against a stronger opponent

- Player A: 2.50, Provisional (0 prior eligible matches) → `Player_K = 0.090`
- Player B: 2.80, Established → `Player_K = 0.045`
- A wins 11–8.
- `Effective_K = (0.090 + 0.045) / 2 = 0.067500`
- Expected A = `1 / (1 + 10^((2.80 - 2.50)/0.350)) = 1 / (1 + 10^0.857143) = 0.121998`
- Expected B = `0.878002`
- Margin ratio = `|11 - 8| / (11 + 8) = 3/19 = 0.157895`
- Margin multiplier = `1 + (0.500 × 0.157895 / 0.350) = 1.225564`
- Raw A = `0.0675 × (1.0 - 0.121998) × 1.225564 = +0.072633` → delta `+0.07` → A `2.57`
- Raw B = `0.0675 × (0.0 - 0.878002) × 1.225564 = -0.072633` → delta `-0.07` → B `2.73`

### Example 2 — Doubles win against a weaker team

- Team A: 2.40 (Developing, K 0.060) and 2.60 (Developing, K 0.060); average 2.50
- Team B: 2.90 (Established, K 0.045) and 3.00 (Established, K 0.045); average 2.95
- Team A wins 11–7.
- `Effective_K = (0.060 + 0.060 + 0.045 + 0.045) / 4 = 0.052500`
- Expected A = `1 / (1 + 10^((2.95 - 2.50)/0.350)) = 0.049244`; Expected B = `0.950756`
- Margin ratio = `4/18 = 0.222222`; multiplier = `1.317460`
- Raw A = `0.0525 × (1 - 0.049244) × 1.317460 = +0.065761` → delta `+0.07`
- Raw B = `-0.065761` → delta `-0.07`
- New ratings: Team A players `2.47` and `2.67`; Team B players `2.83` and `2.93`. Both members of each team receive the same team delta.

### Example 3 — Provisional versus established (same current ratings)

A 2.50 and B 2.50, A wins 11–7. Here Expected A = Expected B = 0.5; margin ratio `4/18`; multiplier `1.317460`.

| Classifications | Effective K | Raw delta (winner) | Rounded delta | New winner / loser |
|---|---:|---:|---:|---|
| Both Provisional (0.090, 0.090) | 0.090000 | +0.059286 | +0.06 | 2.56 / 2.44 |
| A Provisional, B Established (0.090, 0.045) | 0.067500 | +0.044464 | +0.04 | 2.54 / 2.46 |
| Both Established (0.045, 0.045) | 0.045000 | +0.029643 | +0.03 | 2.53 / 2.47 |

This demonstrates that classification affects K through the average of participants, not through rating value.

### Example 4 — Close match versus decisive match

Same ratings/classifications (A 2.50 Provisional, B 2.90 Established), A wins. `Expected_A = 0.067137`, `Effective_K = 0.067500`.

| Score | Margin ratio | Multiplier | Raw delta (A) | Rounded delta | New A / New B |
|---|---:|---:|---:|---:|---|
| 11–9 | 2/20 = 0.100000 | 1.142857 | +0.071964 | +0.07 | 2.57 / 2.83 |
| 11–2 | 9/13 = 0.692308 | 1.989011 | +0.125245 | +0.13 | 2.63 / 2.77 |

Expected outcome is unchanged; the larger margin scales the change upward.

### Example 5 — Rating change capped at ±0.150

- A: 2.50, Provisional (K 0.090); B: 4.00, Provisional (K 0.090)
- A wins 11–0.
- `Effective_K = 0.090000`; Expected A = `0.000052`; Expected B = `0.999948`
- Margin ratio = `1.0`; multiplier = `1 + (0.5 × 1 / 0.35) = 2.428571`
- Raw A = `0.09 × (1 - 0.000052) × 2.428571 = +0.218560` → clamp `+0.150` → delta `+0.15` → A `2.65`
- Raw B = `-0.218560` → clamp `-0.150` → delta `-0.15` → B `3.85`

### Example 6 — Reaching the 2.00 minimum floor

- A: 2.01, Provisional (K 0.090); B: 2.00, Established (K 0.045)
- B wins 11–7 (A scores 7, B 11).
- `Effective_K = (0.090 + 0.045)/2 = 0.067500`
- Expected A = `1 / (1 + 10^((2.00 - 2.01)/0.350)) = 0.516441`
- Margin ratio = `4/18 = 0.222222`; multiplier = `1.317460`
- Raw A = `0.0675 × (0 - 0.516441) × 1.317460 = -0.045926` → rounded delta `-0.05`
- Candidate A = `2.01 - 0.05 = 1.96` → floor `MAX(2.00, 1.96) = 2.00`; stored change is `2.00 - 2.01 = -0.01`
- B raw = `+0.045926` → delta `+0.05` → B `2.05`

### Example 7 — Corrected result and deterministic replay

Three Provisional players start at 2.50. All are singles matches (`Effective_K = 0.090000`).

| Match | Date/order | Fixture | Score | Original winner |
|---|---|---|---|---|
| M1 | Jan 1 | A vs B | 11–7 | A |
| M2 | Jan 2 | A vs C | 9–11 | C |
| M3 | Jan 3 | B vs C | 6–11 | C |

**Original chronological application (all rows initially active, result version 1):**

| Match | Player | Before | Actual/Expected | Multiplier | Raw → delta | After |
|---|---|---:|---|---:|---|---:|
| M1 | A | 2.50 | 1 / 0.5 | 1.317460 | +0.059286 → +0.06 | 2.56 |
| M1 | B | 2.50 | 0 / 0.5 | 1.317460 | -0.059286 → -0.06 | 2.44 |
| M2 | A | 2.56 | 0 / 0.597421 | 1.142857 | -0.061449 → -0.06 | 2.50 |
| M2 | C | 2.50 | 1 / 0.402579 | 1.142857 | +0.061449 → +0.06 | 2.56 |
| M3 | B | 2.44 | 0 / 0.312285 | 1.420168 | -0.039915 → -0.04 | 2.40 |
| M3 | C | 2.56 | 1 / 0.687715 | 1.420168 | +0.039915 → +0.04 | 2.60 |

Original final ratings: A `2.50`, B `2.40`, C `2.60`.

**Correction:** M1 result is corrected to B wins 11–7, creating result version 2. All previous rating ledger rows affected by the replay are marked superseded (not deleted), and the affected chronological sequence M1→M2→M3 is replayed from initial baselines with M1 version 2:

| Match (result ver.) | Player | Before | Actual/Expected | Multiplier | Raw → delta | After |
|---|---|---:|---|---:|---|---:|
| M1 (v2) | A | 2.50 | 0 / 0.5 | 1.317460 | -0.059286 → -0.06 | 2.44 |
| M1 (v2) | B | 2.50 | 1 / 0.5 | 1.317460 | +0.059286 → +0.06 | 2.56 |
| M2 (v1) | A | 2.44 | 0 / 0.402579 | 1.142857 | -0.041408 → -0.04 | 2.40 |
| M2 (v1) | C | 2.50 | 1 / 0.597421 | 1.142857 | +0.041408 → +0.04 | 2.54 |
| M3 (v1) | B | 2.56 | 0 / 0.532847 | 1.420168 | -0.068106 → -0.07 | 2.49 |
| M3 (v1) | C | 2.54 | 1 / 0.467153 | 1.420168 | +0.068106 → +0.07 | 2.61 |

Corrected final ratings: A `2.40`, B `2.49`, C `2.61`. Each new ledger row records the new source result version, calculation parameters/version, previous/change/new rating, match category, timestamp, administrator, reason, and replacement link. Old rows remain auditable as superseded. A clean replay always yields the same final ratings.

## 7. Ledger, audit, and correction workflow

Every official match ledger entry must include at least:

| Field | Requirement |
|---|---|
| Player ID | Stable player identifier |
| Match ID | Stable match identifier (or `null` for initial assessment) |
| Previous rating | Two-decimal pre-match rating |
| Rating change | Stored change, always `new - previous` |
| New rating | Two-decimal result after clamp/round/floor |
| Match category | Category used to determine eligibility |
| Calculation parameters | Full parameter snapshot or immutable reference to stored snapshot |
| Calculation version | e.g. `dinkr-rating-v1` |
| Source result version | Version number of the match result applied |
| Timestamp | Unambiguous ISO-8601 timestamp |
| Supersession | `supersededBy`, `supersededAt`, reason/administrator when replaced |
| Kind | Match application, initial assessment, reversal/supersession, or replay |

Correction procedure:

1. Host supplies correction reason; confirmation is required; administrator/host label recorded.
2. Preserve previous result as a `MatchResultVersion`; append a new version containing corrected games and winner.
3. Identify the earliest affected chronological match and replay affected eligible matches in original chronological order (`completedAt`, tie by match ID).
4. Reconcile recalculated application rows against the active ledger: any row whose result version changed or values recalculated differently is marked superseded with link to replacement; append replacement rows. Unchanged downstream rows may remain active, but recomputation uses replayed state.
5. Update player rating caches/projections and any rating history views.
6. Record audit/activity entry.

Voiding/cancelling a previously eligible completed match uses supersession/replay; old rows remain. Duplicate submission/retry/restore must be idempotent: one active ledger application per player/match/source-result-version and deterministic replay must never duplicate active entries.

## 8. Current implementation gap (Stage 1 snapshot)

At baseline commit `904aeb5`:

- Existing `RatingApplication` stores `ratingBefore`, `delta`, `ratingAfter`, `parameterVersion`, `formulaVersion`, `matchId`, `reversalReference`, `kind`, `reason`, but lacks explicit fields required above such as `matchCategory`, `sourceResultVersion`, and supersession metadata; a versioned schema migration is required in Stage 2.
- The app intentionally does not calculate match-derived rating changes, formula replay, or automatic correction replay.
- The ledger/projection can display entries and detect inconsistencies against the surviving baseline, but the owner formula above is not yet implemented.
- Settings rating parameter defaults match `dinkr-rating-v1`, but formula execution and replay remain to be implemented in Stage 2.

Do not describe rating application or replay as complete until Stage 2 implements the formula and golden tests from this document.

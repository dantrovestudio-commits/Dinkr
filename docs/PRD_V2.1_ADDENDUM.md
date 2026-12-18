# Dinkr PRD v2.1 Addendum — Owner-Authorized Rules

**Status:** Owner-authorized and permanent  
**Authorization date:** December 18, 2026  
**Baseline:** [PRD v2.0](./PRD.md) (root [`PRD.md`](../PRD.md) remains the untouched original)  
**Scope of this document:** Resolves the previously open requirements in PRD v2.0 §18.1–§18.13 and records the deterministic interpretations needed to implement them.

## Authority and reading order

1. Owner-approved PRD v2.0 and this Owner-Authorized Addendum.
2. [`DECISION_LOG.md`](./DECISION_LOG.md).
3. Architecture and implementation documentation in this `docs/` directory.
4. Existing application code and tests.

Where existing code conflicts with an approved rule, the rule wins and the difference is a Stage 2 implementation gap. Do not change the specification to match incomplete code.

This addendum does not claim that the application already implements these rules. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the Stage 1 implementation-gap summary.

The rating system defined here is **Dinkr's owner-authorized formula**. It is an Elo-style club formula and is **not** DUPR's proprietary algorithm. All weights, thresholds, formulas, and defaults below are owner-authorized Dinkr decisions; they must not be represented as historical Team Katungod decisions.

Conventions used below:

- **Must / must not** are normative.
- An **owner rule** is stated by the owner in the authorization.
- A **deterministic clarification** resolves a mathematical or state-transition detail needed for reproducible implementation without changing any owner rule, parameter, or formula. Clarifications are labelled and collected in Part B.

---

# Part A — Owner-approved rules

## §18.1 — Player rating system

### A. Rating parameters

| Parameter | Value |
|---|---:|
| Initial rating | 2.50 |
| Minimum rating | 2.00 |
| K-factor | 0.060 |
| Margin multiplier coefficient | 0.500 |
| Expected-outcome divisor | 0.350 |
| Maximum rating change per match | ±0.150 |

Classification is derived only from the count of rating-eligible completed matches:

| Eligible completed matches | Classification |
|---|---|
| 0–8 | Provisional |
| 9–19 | Developing |
| 20+ | Established |

New players receive 2.50 unless an administrator assigns another initial rating (which may not be below 2.00). A host-assigned initial rating is an initial assessment/audit event, not a match result.

### B. Rating eligibility

| Match category | Rating eligible |
|---|---|
| Team Open Play | Yes |
| Approved internal mini-tournament | Yes |
| External tournament | No |
| Friendly match | No |
| Practice match | No |
| Exhibition match | No |
| Forfeit without actual play | No |
| Cancelled match | No |
| Voided match | No |

Only a completed, valid, explicitly eligible match affects ratings. Scheduled, in-progress, void, cancelled, ineligible, and unplayed forfeit results never change ratings. An internal mini-tournament match is eligible only when explicitly identified as an approved internal mini-tournament match. External tournament records may be kept for reference but never change official club ratings.

### C. Expected outcome

For doubles, each team's rating is the arithmetic mean of its two partners' current ratings:

```text
Team_Average = (Player1_Rating + Player2_Rating) / 2
Expected_A   = 1 / (1 + 10 ^ ((Rating_B - Rating_A) / 0.350))
Expected_B   = 1 - Expected_A
```

For singles, `Rating_A` and `Rating_B` are the individual players' current ratings.

### D. Actual outcome

| Result | Actual outcome |
|---|---:|
| Win | 1.0 |
| Loss | 0.0 |
| Draw | 0.5 |

Draws are disabled unless the configured competition format explicitly permits them.

### E. Margin of victory

```text
Margin_Ratio      = ABS(Points_For - Points_Against) / (Points_For + Points_Against)
Margin_Multiplier = 1 + (0.500 × Margin_Ratio / 0.350)
```

If `Points_For + Points_Against` is zero, reject the calculation as invalid. The margin multiplier scales the match rating calculation; it never replaces the actual win/loss outcome.

### F. Experience-adjusted K-factor

| Classification | K multiplier |
|---|---:|
| Provisional | 1.50 |
| Developing | 1.00 |
| Established | 0.75 |

```text
Player_K = 0.060 × Classification_Multiplier
```

For doubles:

```text
Effective_K = Average(Player_K1, Player_K2, Player_K3, Player_K4)
```

For singles:

```text
Effective_K = Average(Player_K1, Player_K2)
```

### G. Rating change

For each team, using that team's own expected and actual outcomes:

```text
Raw_Delta = Effective_K × (Actual_Outcome - Expected_Outcome) × Margin_Multiplier
Delta     = CLAMP(Raw_Delta, -0.150, +0.150)
```

Both members of the same doubles team receive the same team delta. The opposing team receives its own calculated delta.

```text
New_Rating = MAX(2.00, Previous_Rating + Delta)
```

The rating change and new rating are rounded to two decimal places before persistence so stored calculations are consistent. Use sufficient internal precision during calculation, then apply the defined rounding rule before persisting the resulting rating. Replayed calculations must be deterministic.

### H. Rating audit and replay

Every rating ledger entry must record:

- Player ID.
- Match ID.
- Previous rating.
- Rating change.
- New rating.
- Match category.
- Calculation parameters.
- Calculation version.
- Source result version.
- Timestamp.

Corrections preserve previous ledger entries. When a match result changes:

1. Preserve the previous result.
2. Create a new result version.
3. Mark previous rating entries superseded rather than deleting them.
4. Replay affected eligible matches in chronological order.
5. Generate new ledger entries.
6. Update rating projections.
7. Record the administrator and correction reason.

Replaying must be deterministic.

---

## §18.2 — Matchmaking

### A. Eligibility

A player is eligible when:

- Attendance is Present.
- They are not already playing.
- They are not Sitting Out.
- They have not departed.
- They are not removed or disqualified.
- They have no conflicting match.

Late players become eligible after host confirmation.

### B. Matchmaking weights

| Factor | Weight |
|---|---:|
| Fewer completed games | 30% |
| Longer waiting time | 30% |
| Balanced team ratings | 25% |
| Avoid repeated partners | 10% |
| Avoid repeated opponents | 5% |

Weights total 100%. Normalize each factor to a 0–100 score before combining them. The highest-scoring valid proposal is preferred.

### C. Default participation limits

- Target: 3 completed games per player per session.
- Soft maximum: 4 completed games.
- Players who reach the soft maximum are deprioritized while eligible players below it remain.
- The host may override the limit.

### D. Waiting time

Waiting time begins when a player becomes eligible and available for matchmaking. It resets when the player is assigned to a new match. Time spent playing is not waiting time.

### E. Rating balance

For doubles:

```text
Team_Average    = (Player1_Rating + Player2_Rating) / 2
Rating_Difference = ABS(Team_Average_A - Team_Average_B)
```

Prefer smaller rating differences without sacrificing fair participation. For singles, compare the individual players' ratings.

### F. Rest and rotation

Default:

- At least one complete match between appearances.
- Avoid consecutive games when other eligible players are waiting.
- Allow consecutive games when the available player pool is insufficient, subject to host control.
- Avoid repeated partners and opponents whenever practical.

### G. Manual control

The host can:

- Accept or reject proposals.
- Replace players.
- Change partners.
- Change opponents.
- Change courts.
- Regenerate proposals.
- Lock matches against automatic modification.

The algorithm must never override locked matches.

---

## §18.3 — Match scoring

Default scoring:

| Setting | Default |
|---|---|
| Scoring system | Traditional side-out |
| Target score | 11 |
| Win by | 2 |
| Match format | Best 2 of 3 |
| Short tournament game | 15 |
| Long tournament format | Best 3 of 5 |
| Rally scoring | Disabled / unsupported |

Approved alternatives:

- One game to 11.
- One game to 15.
- One game to 21.
- Best 2 of 3.
- Best 3 of 5.

All formats use win-by-two. Traditional doubles scoring preserves the correct serving order and side-out transitions. Rally scoring is not supported and must never appear as a selectable mode or be mislabeled as side-out.

The application must support scheduled, in-progress, paused, resumed, completed, voided, and corrected-result states, and forfeits recorded separately from played matches. Scoring configuration is stored with each match so later settings changes never alter historical results.

---

## §18.4 — Event capacity and waitlists

### A. Capacity

Every event has:

- Maximum participant capacity.
- Confirmed registrations.
- Waitlisted registrations.
- Registration opening and closing dates.
- Event status.

Only confirmed registrations consume capacity.

### B. Registration

When capacity is available, registration becomes **Confirmed**. When capacity is full, registration becomes **Waitlisted** with a sequential position.

### C. Promotion

When a confirmed participant cancels:

1. Select the earliest eligible waitlisted participant.
2. Offer promotion.
3. Give two hours to accept.
4. If declined or expired, offer the place to the next eligible participant.
5. If less than two hours remain before the event, the host may confirm directly.

Promotion must be atomic so two registrations cannot occupy the same final place.

### D. Guests

Hosts can register guests without creating permanent player accounts. Guest records may include a display name, optional contact information, a guest designation, and event participation history. Guests do not automatically become permanent players or receive ratings.

### E. Attendance

Registration and attendance are separate. No-shows do not receive attendance or participation credit.

---

## §18.5 — Seeding and pools

### A. Seeding priority

1. Host-assigned manual seed.
2. Eligible current rating.
3. Greater number of eligible matches.
4. Random draw using a recorded seed for deterministic reproducibility.

For doubles, use average team rating.

### B. Pool distribution

Prefer pools of three or four. Pool sizes must differ by no more than one where mathematically possible. Distribute stronger seeds across pools using a snake distribution.

### C. Twelve-team reference structure

The supported Team Katungod reference example is:

- Four pools of three.
- Round Robin within each pool.
- Top two from each pool advance.
- Eight teams enter the championship bracket.
- Four remaining teams may enter consolation.

This is a supported configuration, **not** a universal tournament requirement.

### D. Pool standings

Use this tiebreak order:

1. Wins.
2. Head-to-head only when exactly two teams are tied.
3. Point differential.
4. Points scored.

If still tied, flag the tie for host resolution. Never use name or stable ID as a sporting tiebreak.

### E. Byes

For elimination brackets:

- Calculate the next power of two.
- Give byes to the highest seeds.
- Distribute byes fairly across bracket sections.
- Avoid unnecessary first-round rematches.

---

## §18.6 — Double elimination

A participant is eliminated after two losses.

The tournament contains:

- Winners bracket.
- Losers bracket.
- Grand Final.

The undefeated winners-bracket champion enters the Grand Final with zero losses. The losers-bracket champion enters with one loss.

- If the winners-bracket champion wins the Grand Final, they are champion.
- If the losers-bracket champion wins the Grand Final, both sides have one loss and a **Grand Final Reset** is required because both teams then have one loss. The reset is a separate match using the tournament's configured scoring settings.

---

## §18.7 — Consolation

Consolation is optional.

Default rules:

- Host defines eligible participants.
- Participants must be eliminated from the championship path.
- Each consolation match follows the configured scoring rules.
- One consolation loss eliminates a participant.
- A final determines the consolation champion.

For the twelve-team pool example, the four teams that fail to advance may enter consolation. The host chooses the consolation entry stage before the tournament starts.

---

## §18.8 — Swiss

### A. Rounds

Default:

```text
Rounds = CEILING(LOG2(Participant_Count))
```

Use a minimum of three rounds when participant count allows. The host may configure the number before the tournament begins.

### B. Pairing

After each round:

1. Rank participants by tournament points.
2. Pair participants with similar standings.
3. Avoid repeat opponents.
4. Give an eligible bye to the lowest-ranked participant who has not received one.
5. Avoid multiple byes unless unavoidable.

### C. Tournament points

| Result | Points |
|---|---:|
| Win | 1 |
| Draw | 0.5 |
| Loss | 0 |
| Bye | 1 |

### D. Tiebreakers

1. Tournament points.
2. Head-to-head if exactly two participants are tied and played each other.
3. Opponents' cumulative tournament points.
4. Point differential.
5. Total points scored.
6. Original seed.

### E. Champion

The highest final standing wins. A separate championship match must be explicitly configured if one is desired.

---

## §18.9 — Tournament operations

### A. Late arrivals

Default grace period: 10 minutes. The host can extend or waive it.

### B. Forfeits

Administrative forfeit scores:

| Format | Administrative score |
|---|---|
| One game | 11–0 |
| Best of 3 | 11–0, 11–0 |
| Best of 5 | 11–0, 11–0, 11–0 |

These scores are for bracket progression and standings only. Forfeits are not actual played matches and never affect player ratings.

### C. Withdrawals

Before play:

- Remove the participant.
- Rebuild only if no dependent match results exist.

After play begins:

- Preserve completed matches.
- Mark the participant withdrawn.
- Resolve remaining matches using administrative forfeits or walkovers.

### D. Replacements

Before first match:

- The host may replace a participant.

After play begins:

- Replacement requires host approval.
- Preserve the original participant history.
- Record the replacement and reason.
- Never rewrite completed matches.

### E. Walk-ins

Hosts may add walk-ins if the format and tournament state permit. Do not silently rebuild a bracket after completed matches.

### F. Disqualification

Record:

- Participant.
- Reason.
- Time.
- Responsible administrator.
- Affected matches.
- Resulting progression.

Never silently rewrite previously completed results.

### G. Corrections

When correcting a result:

- Preserve the original result.
- Create a new version.
- Recalculate affected standings.
- Identify dependent matches.
- Flag matches requiring host review.
- Never delete the audit trail.

---

## §18.10 — Scheduling and rest

- A player cannot participate in simultaneous matches.
- A court cannot host simultaneous matches.
- Matches must use courts assigned to the tournament.

Default rest:

- At least one complete match between appearances.
- At least 15 minutes between match completion and the next scheduled start.

The stricter requirement applies.

The host may override rest constraints for emergencies, with a recorded reason and audit event.

Scheduling priority:

1. Championship and progression-critical matches.
2. Participants waiting longest.
3. Matches that unlock the next bracket stage.
4. Other eligible matches.

Manual host scheduling always remains available.

---

## §18.11 — Snapshots and retention

Create snapshots before:

- Bracket regeneration.
- Format changes.
- Reseeding.
- Pool rebuilding.
- Participant removal.
- Participant replacement.
- Result corrections affecting progression.
- Restoration.

Snapshot contents:

- Tournament configuration.
- Participants and teams.
- Seeds.
- Pools.
- Matches.
- Results.
- Standings.
- Court assignments.
- Scheduling.
- Timestamp.
- Reason.

Retention defaults:

- Latest 50 snapshots per tournament.
- Minimum retention of 180 days.
- Pinned snapshots are never automatically deleted.
- Latest 10 snapshots are never automatically deleted.
- Never delete the only known-good recovery snapshot.

Restoration must:

1. Validate the snapshot.
2. Preview the restoration.
3. Create a recovery snapshot of current state.
4. Restore atomically.
5. Verify consistency.

A failed restore must leave current state untouched.

---

## §18.12 — Recurring Open Play

Supported recurrence:

- Daily.
- Weekly.
- Selected weekdays.
- Every two weeks.
- Monthly.

Each recurrence has:

- Name.
- Start time.
- Duration.
- Venue.
- Courts.
- Default match format.
- Default attendance settings.
- Optional participant limit.

Generate upcoming occurrences eight weeks ahead.

Each occurrence is an independent session with its own attendance, matches, scores, results, statistics, and eligible rating changes.

Editing options:

- This occurrence only.
- This and future occurrences.
- Entire series.

Cancelling one occurrence does not cancel the entire series. Cancelled sessions create no matches or rating changes.

---

## §18.13 — Backup and legacy data

- Fresh installations start with empty data.
- Validate backups before restoration.
- Invalid backups must never partially overwrite current data.
- Restoration must be atomic.
- Existing backups remain untouched unless explicitly selected for migration.
- Schema migrations are versioned.
- Failed migrations roll back safely.
- Preserve offline-first behavior.

---

# Part B — Deterministic clarifications for implementation

These clarifications make the owner rules reproducible. They do **not** change any owner parameter, weight, formula, threshold, or sporting priority. If any later information conflicts with a clarification, the owner rule wins and this section must be updated.

## B.1 Rating clarifications (§18.1)

**R-1 — Points aggregation and invalidity.** `Points_For` and `Points_Against` are the sums of points scored by the side and conceded by the side across every game recorded as actually played in the match's current valid result. Unplayed games in a best-of series are not included. Administrative forfeits and walkovers are never used in the rating formula. A proposed calculation with `Points_For + Points_Against = 0` is invalid and creates no rating entry.

**R-2 — Calculation state and atomicity.** For a match, all four/ two players' expected values, effective K, deltas, clamped deltas, and rounded deltas are computed from the same pre-match rating snapshot. New ratings are written atomically for all participating players.

**R-3 — Effective K is shared.** In doubles, both teams and both members of each team use the single `Effective_K` equal to the arithmetic mean of all four participants' individual `Player_K` values, exactly as stated in §18.1 F. Each team's `Raw_Delta` uses its own expected outcome, its own actual outcome, the shared `Effective_K`, and the shared match `Margin_Multiplier`. In singles, the single `Effective_K` is the mean of the two players' `Player_K` values.

**R-4 — Calculation precision, rounding, and the minimum floor.**

1. Use exact or sufficiently high-precision arithmetic and do not round intermediate expected outcomes, margin values, K values, or raw deltas. A decimal implementation should retain at least 12 significant fractional digits of guard precision; a binary floating-point implementation must avoid visibly resolving a `.xx5` tie incorrectly.
2. Compute `Raw_Delta`, then clamp it to `[-0.150, +0.150]` before rounding.
3. Round the clamped delta to two decimal places using **round half away from zero**: `-0.015 → -0.02`, `+0.015 → +0.02`. This is the deterministic tie rule for the owner's "rounded to two decimal places" requirement.
4. Add the rounded delta to the player's previous rating (which is already stored to two decimals), then apply `MAX(2.00, candidate)`.
5. Store `newRating` to two decimals. The ledger `ratingChange` is always `newRating - previousRating`. When the 2.00 floor truncates a negative delta, the stored change is therefore smaller in magnitude than the calculated team delta. Both teammates still receive the same calculated team delta before the per-player floor is applied.
6. No maximum rating is specified; do not impose an upper cap. `maximumRating` remains unlimited.

**R-5 — Classification at the moment of a match.** A player's K multiplier for a match is based on the number of rating-eligible completed matches the player had **before** that match in the chronological rating sequence. Example: a player entering with 8 eligible matches is Provisional for that ninth match and is Developing starting with the next match. The completed match increments the derived eligible-match count afterward.

**R-6 — Draws.** The approved scoring presets cannot end in a draw because every game is win-by-two. The 0.5 actual outcome exists only if a competition format explicitly enables draws. Swiss's 0.5 tournament-point row does not by itself enable drawn matches; if a future format enables draws, rating uses 0.5 and tournament points use 0.5.

**R-7 — Chronological order.** Rating application and replay order eligible matches by the match's original `completedAt` timestamp ascending, then by stable `matchId` ascending only to make exact timestamp ties deterministic. A later result correction does not move the match to the end of the chronological sequence; its original completion position is retained and its new result version is replayed there.

**R-8 — Parameters and correction replay.** Each match stores the rating-parameter snapshot/version used for it. A normal result correction replays affected matches using each match's stored parameter snapshot. Settings changes are prospective and never silently rewrite history; changing parameters with historical effect requires an explicit, snapshot-protected replay operation with preview and audit. Replay starts from each player's recorded initial assessment baseline and the earliest affected match, in chronological order, and continues through dependent subsequent matches. Any prior ledger row whose source result version changed or whose recalculated values differ is marked superseded (with a link to the replacement) and preserved; replacement rows are appended with the new result version, calculation version, administrator, reason, and timestamp. Unchanged downstream rows need not be duplicated, but recomputation must still use current replayed state.

**R-9 — Voids/cancellations.** Voiding or cancelling a completed eligible match removes its effect by the same supersession/replay mechanism; rows are never deleted. Scheduled, in-progress, forfeit, and ineligible matches never create rating rows.

**R-10 — Initial assessments.** A host-assigned starting rating is recorded as an initial assessment/audit ledger event, not as a match. The persisted initial assessment baseline is the starting point for replay. It never masquerades as a match result.

## B.2 Matchmaking clarifications (§18.2)

**M-1 — Unit of a proposal and candidate set.** The session has one configured format (singles or doubles); mixed-format rounds are not generated. A candidate is one valid match assignment for the next available court/queue position, specifying exact players, sides, format, and court. For each matchmaking decision, evaluate all valid candidates formed from currently eligible, unreserved players and available session courts, excluding players/courts reserved by locked or in-progress matches. Select the highest scoring candidate; after acceptance create the match and repeat for the next slot. A host may regenerate unstarted unlocked future assignments, showing previews and never altering completed, in-progress, or locked matches.

**M-2 — Normalized factor formulas.** For the finite set `C` of valid candidates in the current decision, compute raw values for each candidate `c`:

- `Fewer completed games`: mean completed matches of the candidate's players in this session (lower is better).
- `Longer waiting time`: mean current waiting duration of the candidate's players (higher is better). Waiting duration is `now - availableSince`, where `availableSince` is when the player became eligible and available; it resets when assigned to a match, pauses while playing, and restarts at match completion or return to available status. Time sitting out or departed does not accumulate waiting time.
- `Balanced team ratings`: absolute difference between the two sides' average current official ratings (singles use individual ratings); lower is better.
- `Avoid repeated partners`: total prior count of the candidate's partner pairs in completed matches of this session; lower is better. Singles has raw value 0.
- `Avoid repeated opponents`: total prior count, across all cross-side player pairs in the candidate, of completed matches in this session in which those two players opposed each other; lower is better.

For each factor, min–max normalize raw values across `C` to 0–100: for lower-is-better `100 × (max - value) / (max - min)`; for higher-is-better `100 × (value - min) / (max - min)`. If `max = min`, every candidate receives 100 for that factor; the constant does not alter relative ordering. The total score is exactly:

```text
Score = 0.30 × Games + 0.30 × Waiting + 0.25 × Balance + 0.10 × Partners + 0.05 × Opponents
```

Use sufficient precision to avoid floating-point comparison artifacts. "Completed games" in these limits and factors means completed **matches** counted for the session's participation limit, not individual game scores inside a best-of match.

**M-3 — Exact tied top scores.** The owner specifies weights but no sporting tiebreak. If two or more valid candidates have exactly the same highest score, present the tied candidates to the host for explicit selection; do not use name, rating, seed, or ID as a silent sporting tiebreak. Stable IDs may only order the presentation deterministically. Record the host's selection.

**M-4 — Soft maximum and rest gating.** The default soft maximum is 4 completed matches and the target is 3; the host can override these per session or override a specific assignment. Automatic matchmaking excludes players at/above the effective soft maximum whenever enough eligible players below it can form a valid match; if insufficient eligible players exist, they may be considered subject to host control. A player subject to the default "one complete match between appearances" rest rule is excluded from automatic candidates while enough rested eligible players can fill a valid match; if the available pool is insufficient, consecutive participation is permitted only with host confirmation/override. Manual host assignment may override soft-max/rest limits after validation of hard format, eligibility, and conflict rules; record the override and reason in the audit trail. Hard eligibility and player/court non-conflict rules cannot be overridden.

**M-5 — Waiting-time reset.** Assignment at creation of a scheduled match resets waiting time; the player does not accrue waiting while assigned, playing, sitting out, departed, or removed. If an assigned match is removed/cancelled before starting and the player remains eligible/available, a new waiting interval starts at that moment. Once a match completes, the player's eligibility/availability start time becomes the completion time (unless immediately sitting out/departed/removed).

**M-6 — Locks.** A locked match is preserved by regeneration, reroll, or automatic proposal changes. Its players and court are treated as reserved for the relevant round/conflict window. Manual edits to a locked match require explicit unlock action, which is audited.

## B.3 Scoring clarifications (§18.3)

**S-1 — Permitted configurations.** The supported `ScoringConfig` presets are:

| Preset | Target | Win by | Best of | When it applies |
|---|---:|---:|---:|---|
| Default Open Play / standard game | 11 | 2 | 3 | Default match format |
| Single game to 11 | 11 | 2 | 1 | Approved alternative |
| Short tournament game | 15 | 2 | 1 | Short tournament game |
| Single game to 21 | 21 | 2 | 1 | Approved alternative |
| Long tournament format | 11 | 2 | 5 | Long tournament format |

`winByTwo` is always true and is not user-disableable. Best-of-3 and best-of-5 use games to 11 because 11 is the default target and no other multi-game target combination is in the owner's approved list. A request for any other target/best-of combination must not be silently accepted; it requires explicit owner approval. Rally scoring is not a mode. Scoring configuration is snapshotted on the match at creation/start and can never be changed by later Settings edits.

**S-2 — Side-out sequence.** Only the serving side can score. At the start of every game, the first serving side has only one service turn (the initial-service exception): a lost rally is an immediate side-out. After that, doubles has two servers per service turn: if the first server loses a rally, the partner becomes second server; if the second server loses, side-out. The receiving side winning a rally never scores on that rally. After a side-out, the new serving side's server is determined by its score parity/right-left positions; a doubles team swaps court positions whenever it scores. Singles has one server per side and side-out on losing serve. The winner of a game serves first in the next game. Undo restores the exact previous score, server, server number, positions, game status, and serve sequence. Pause/resume persists all service state.

**S-3 — Game/match validity.** A game ends only when its score meets the target and leads by at least 2. A match ends when a side wins the configured number of games (`floor(bestOf/2)+1`). A completed match result must contain valid completed games, no extra games, the correct match winner, and no contradictory status. Forfeits, walkovers, and administrative results use a distinct result kind and are not valid played ratings results.

**S-4 — Draws.** None of the approved presets can end drawn. A draw is not inferred from an incomplete tie or skipped game.

## B.4 Event clarifications (§18.4)

**E-1 — Capacity and registration state.** Capacity is a non-negative integer maximum number of confirmed participants. If capacity is `null`/unlimited, registrations are confirmed. Create a registration atomically: if confirmed count `< capacity`, status is Confirmed; otherwise Waitlisted with the next monotonically increasing waitlist position for that event. Positions are not reused after cancellation/removal. Registration windows (`registrationOpensAt`, `registrationClosesAt`) are event fields; registration commands require the event to be planned/active and the current time within the window. Hosts may cancel/remove registrations; attendance remains a separate field/status.

**E-2 — Promotion offers.** Each freed confirmed place (or newly available capacity due to an upward capacity change) is processed atomically:

1. Choose the lowest waitlist position among eligible waitlisted registrations. Eligibility means still registered, not cancelled/withdrawn, participant/player active or valid guest, and not already confirmed. Ineligible entries are skipped and recorded.
2. Create a promotion offer with `offeredAt`, `expiresAt = offeredAt + 2 hours`, and reserve that one place for the offer so it cannot be offered twice. A pending offer does not increment confirmed count until accepted; only confirmed registrations count toward capacity.
3. Acceptance atomically converts the registration to Confirmed and consumes the place. Decline, expiry, or ineligibility releases the reservation and offers the next eligible waitlisted participant.
4. If less than two hours remain before the event starts, the host may confirm the earliest eligible waitlisted participant directly, atomically consuming the place.

Capacity cannot be lowered below the confirmed registration count. Increasing capacity creates available places processed by the same promotion rules. Promotion offers and transitions are timestamped and audited.

**E-3 — Guest isolation.** A guest is a separate persistent event-capable record with stable ID, display name, optional contact fields, guest flag, and participation history. An event participant references either a Player or a Guest, never both. A guest never creates a Player, never receives an official rating, and never appears in rating-eligible match results unless a later approved rule changes guest eligibility.

**E-4 — Attendance versus registration.** Confirmed/waitlisted registration status is stored separately from attendance (for example not-recorded, checked-in/present, late, no-show, withdrawn). A confirmed registration is not attendance credit. No-show records attendance status `no-show` and receives no attendance/participation credit. Attendance and participation history must be derived from and display these separate facts.

## B.5 Seeding, pools, and bracket clarifications (§18.5)

**P-1 — Seeding order.** Validate unique host manual seeds first (lower number = stronger seed). Sort manually seeded entrants by assigned seed ascending. Sort remaining entrants by current official rating descending; for doubles use average team rating. Break rating ties by greater number of eligible completed matches descending (for doubles, the sum of both partners' eligible counts, which orders identically to the average). Break remaining ties by the recorded deterministic draw.

**P-2 — Deterministic draw.** Store an unsigned 32-bit `drawSeed` and algorithm version `mulberry32-v1` with the tournament seeding configuration. Generate a seed value if the host does not supply one. Order unseeded entrants canonically by stable entry ID ascending, generate one Mulberry32 output per entrant in that order, and sort by draw value ascending; exact ties break by stable entry ID ascending. The reference generator is:

```text
state = uint32(drawSeed)
next():
  state = (state + 0x6D2B79F5) mod 2^32
  t = state
  t = ((t XOR floor(t / 2^15)) * (t OR 1)) mod 2^32
  t = (t XOR ((t + floor(t / 2^7) * (t OR 61)) mod 2^32)) mod 2^32
  return (t XOR floor(t / 2^14)) / 2^32
```

All arithmetic uses uint32/32-bit wrapping semantics. Persist the seed, algorithm version, raw draw values, and resulting order.

**P-3 — Pool sizing and snake allocation.** For `N` entrants: `N = 0` creates no pools; `N = 1..4` creates one pool containing all entrants; `N = 5` creates two pools of sizes `3` and `2`; for `N ≥ 6`, pool count `k = floor(N / 3)`, base size `floor(N / k)`, and the first `r = N mod k` pools receive `base + 1` entrants while the remaining pools receive `base` (ordered P1..Pk). Pool sizes always differ by at most one. For `N ≥ 6` every pool has size 3 or 4; `N = 5` is the unavoidable balanced 3+2 split. This yields four pools of three for 12 entrants. Place seeds in rank order (1 strongest) in a snake traversal: traverse pool indices `0..k-1`, then `k-1..0`, alternating direction each pass, skipping full pools, until all entrants are placed. The twelve-team preset is exactly four pools of three, top two per pool advance to an eight-entrant championship bracket, and the four non-advancing entrants are eligible for optional consolation; it is not imposed on other sizes.

**P-4 — Advancing count.** There is no universal default advancing count. The host/config must explicitly set qualification rules, or explicitly choose the twelve-team preset (top two per pool). If no qualification rule is configured, no automatic advancement is inferred; the UI must show configuration required.

**P-5 — Pool standings.** Wins, then head-to-head only for exactly two tied teams, then point differential, then points scored, as in §10.7/§18.5 D. Point differential is points scored minus points conceded over valid completed matches in that pool. Administrative forfeits count for standings using their administrative score; scheduled/in-progress/void matches do not count. If still tied, flag for host resolution and do not auto-advance a tied team. Never use name/ID/seed to break the sporting tie.

**P-6 — Bracket size, seed slots, and byes.** For `N` entrants, bracket size `P` is the smallest power of two `≥ N`; byes `B = P - N`, assigned to the highest seeds 1..B. Canonical seed-to-slot order is defined recursively: `order(1) = [1]`; for `2M` slots, replace each `s` in `order(M)` with the pair `[s, 2M + 1 - s]`. This gives 4-slot order `[1,4,2,3]`, 8-slot order `[1,8,4,5,2,7,3,6]`, and puts seeds 1 and 2 in opposite halves. Seed `s > N` is an empty bye slot; when encountered opposite an entrant, record an explicit bye and advance the entrant without creating a played match. Each bye is explicit, not a played match, not rating-eligible, and not counted as a win in player statistics (but advances bracket progression). If pool results feed the bracket, first-round pairings must avoid prior same-tournament rematches whenever a deterministic permutation exists that preserves seed protection, bye assignment, and bracket sections; otherwise warn the host. Never fabricate a result.

## B.6 Double elimination, consolation, and Swiss clarifications

**DE-1 — Loss accounting and final.** Every participant starts with zero losses. Winners-bracket loss sends the participant to the losers bracket; a second loss eliminates them. The winners-bracket final winner is the undefeated Grand Finalist; the losers-bracket final winner has one loss. A Grand Final winners-bracket-champion victory ends the tournament. A losers-bracket-champion victory creates a separate Grand Final Reset between the same entrants using the same tournament scoring snapshot; the reset winner is champion, the loser has two losses/eliminated. All bracket slots reference winner-of/loser-of source matches and entrant IDs, never copied display names. No bracket reset is optional or skipped.

**C-1 — Consolation structure.** Consolation is optional and must be explicitly enabled before the tournament starts, with the host selecting eligible championship-eliminated entrants and the entry stage before play begins. It is a single-elimination path: one consolation loss eliminates; the final winner is Consolation Champion. Consolation matches use the tournament scoring snapshot. Championship results are unaffected by consolation. Entry eligibility can include e.g. the four non-advancing teams from the 12-team pool preset, but that example is not automatic.

**SW-1 — Default round count.** `N ≤ 1`: 0 rounds. `N = 2`: 1 round. `N ≥ 3`: `max(3, ceil(log2(N)))` rounds, implementing the owner rule `CEILING(LOG2(Participant_Count))` with the minimum of three rounds whenever the participant count allows (from 3 participants upward). Thus `N = 3` defaults to 3 rounds (all-play-all for three participants), `N = 4` to 3, and `N = 12` to 4. The host may explicitly configure a different positive round count before the tournament starts; the chosen value is persisted. Byes count as a round played for the participant's schedule/points but are not played matches/rating events.

**SW-2 — Ranking/pairing procedure.** Before round 1, rank by original seed. Before every subsequent round, rank all participants by §18.8 D tiebreakers applied in order to tied groups: tournament points descending; head-to-head only when the tied group contains exactly two participants who played each other; opponents' cumulative tournament points descending (sum of each faced opponent's current tournament points, counting each meeting, bye contributes 0); point differential descending; total points scored descending; original seed ascending. For an odd field, first assign the bye to the lowest-ranked participant who has not yet had a bye; only if every participant has had a bye, give it to the lowest-ranked participant with the fewest prior byes. Pair remaining participants so that: (a) repeat-opponent pairs are avoided whenever a perfect matching with zero repeats exists, otherwise repeat count is minimized; (b) among matchings meeting (a), minimize the sum of absolute differences in current rank positions (pair similar standings); (c) break remaining symmetric pairing ties lexicographically by the ranked participant order. Place the higher-ranked participant on Side A for deterministic display. Byes award 1 tournament point. If a draw is ever explicitly permitted by a configured format, it awards 0.5 and the 0.5 rating outcome applies; default presets never permit draws.

**SW-3 — Champion.** The final ranking after the configured rounds determines the champion. A separate championship match happens only if explicitly configured before the tournament starts (with participants determined by an explicit configured rule, never silently implied); if not configured, the highest final standing is champion.

## B.7 Tournament operation clarifications (§18.9)

**O-1 — Late arrival.** The default grace period is 10 minutes after the participant's scheduled match/check-in time (as configured for the tournament). Within grace the host may mark the participant late/available. Before or after grace the host may extend/waive with audit; only the host marks a no-show/forfeit. Never auto-create a forfeit without host action/recorded policy, and never rewrite a completed match for lateness.

**O-2 — Administrative forfeit/walkover.** A forfeit/walkover is a distinct result kind from a played result, labeled as administrative, with the exact owner scores for the configured match format (one game 11–0; best-of-3 two games 11–0; best-of-5 three games 11–0; no other games). It awards bracket progression/standings win/loss and point totals and can appear in bracket/standings calculations, but is excluded from played-match statistics, player win/loss played counts, eligible-match counts, and all rating calculations. If an in-progress match is affected by withdrawal/disqualification, the host must explicitly resolve it; it is not silently converted.

**O-3 — Withdrawal/replacement/disqualification.** Before play with no dependent results, withdrawal may remove the entrant and rebuild with a pre-operation snapshot. After play starts, completed matches stay intact; the entrant is marked withdrawn/disqualified; unplayed scheduled matches involving that entrant resolve as administrative forfeits/walkovers in favor of the opponent (or vacant bracket slot where no opponent exists), and downstream dependencies are flagged as needed. Replacement before first match swaps entrant identity with snapshot/audit; after play starts it requires host approval, records original and replacement identities/reason, preserves original historical results, and applies only prospectively to unplayed matches/entry slot. The entry slot retains its seed/bracket position; the replacement person does not inherit historical ratings/results of the replaced person. Disqualification records participant, reason, time, responsible administrator, affected matches, and resulting progression; it never silently rewrites completed results. Any changed completed result requires the correction workflow.

**O-4 — Walk-ins.** A host may add a walk-in only when format/state can accept an entrant without rewriting completed or progression-dependent results. Draft/not-started fields may add entrants under seeding rules; after play begins, adding is permitted only into an explicit open-entry format or into a vacant/replacement slot where no completed result is contradicted, with snapshot/audit. Otherwise block the walk-in. Never silently regenerate a bracket after completed matches.

**O-5 — Corrections and dependent matches.** A correction appends a new result version with reason/administrator, preserves all earlier versions, creates a pre-correction snapshot if progression can be affected, recalculates standings, and identifies dependent downstream matches. It flags dependent matches for host review rather than silently rewriting completed results/rebuilding the bracket. The host resolves them through explicit forfeit/withdrawal/replacement/correction operations with audit; the UI must clearly show inconsistent/needs-review state until resolved. Rating changes use §18.1 replay.

## B.8 Scheduling and rest clarifications (§18.10)

**SC-1 — Simultaneous and ownership constraints.** Two matches are simultaneous if their scheduled time intervals overlap (including equal schedule/queue slot without a defined time). A player and a court may appear in at most one simultaneous match. Only courts listed in the tournament's selected court IDs may be used. These are hard constraints; only rest constraints can be emergency-overridden.

**SC-2 — Rest definitions.** The default rest rule requires both: (a) at least one other complete tournament match has completed between one appearance of a player and their next appearance, and (b) at least 15 minutes between the previous match's actual completion timestamp and the next match's scheduled start time. Both must hold; satisfying only the 15-minute gap is insufficient when no intervening complete match occurred. When a scheduled match runs long, the next match must wait, move, or use an audited host rest override. A rest override records reason, administrator, timestamp, and affected match; it never excuses simultaneous participation.

**SC-3 — Scheduling priority.** Automatic scheduling or ordered suggestions process matches in the four priority tiers in order. Within a tier, tie ordering must be transparent and deterministic (stage/bracket dependency order, then stable match ID only for deterministic presentation, not as a sporting advantage). "Participants waiting longest" uses each checked-in/available participant's current waiting interval (since check-in or last match completion/reset), consistent with Open Play waiting semantics. Matches unlocking the next bracket stage are those whose completion promotes/advances entrants. Manual host scheduling is always available and may override priority order; rest overrides require recorded reason/audit.

## B.9 Snapshot and retention clarifications (§18.11)

**SN-1 — Snapshot payload and scope.** Each snapshot stores a full schema-versioned tournament state copy: tournament configuration, entrants/teams/participant links, seeds, pools, all tournament match references, full tournament match records with result versions, standings data sufficient to reproduce displayed standings, court assignments, scheduling, original timestamps/reason/operation, and snapshot creation time. It excludes unrelated club records. On restore, only tournament-owned records are replaced; players, venues, clubs settings, other tournaments, and unrelated activity remain. Restoring a snapshot that references missing/deleted prerequisite records must fail validation without changing state.

**SN-2 — Exact retention rule.** Automatic pruning may delete a snapshot only when **all** of these hold: it is older than 180 days; it is not pinned; it is not among the latest 10 snapshots for that tournament; it is not among the latest 50 snapshots for that tournament; and it is not the only known-good recovery snapshot (including the recovery snapshot created by the latest successful/attempted restore or a verified snapshot required for rollback). In other words, keep the union of the latest 50, all snapshots less than 180 days old, all pinned snapshots, the latest 10, and the protected recovery anchor. Latest ordering is by creation timestamp descending, with snapshot ID only as deterministic tie order. Manual deletion is explicit/confirmed, follows the same protected guards, and is audited. Never auto-prune without satisfying these guards.

**SN-3 — Restore transaction.** Validate first (schema, references, tournament match integrity, result versions, no unrelated corruption), show a preview of what will change, create and verify the recovery snapshot of current tournament state, apply the snapshot to the single club database transaction, read back and validate, then verify cross-record consistency. On any failure restore the exact pre-operation state and report failure; preserve the verified recovery snapshot when possible. No partial restore is allowed.

## B.10 Recurring Open Play clarifications (§18.12)

**RC-1 — Calendar generation.** Use local device calendar dates/times. New occurrences are generated idempotently for occurrences whose start falls after the current local time and within the rolling next 8 weeks (56 calendar days from the current local date/time), using the series anchor:
- Daily: every calendar day.
- Weekly: same weekday each week.
- Selected weekdays: each selected weekday each week, ordered by weekday.
- Every two weeks: same weekday every 14 calendar days from the anchor.
- Monthly: same day-of-month each month; if a month lacks that day, use its last day.

Generate missing planned occurrences transactionally; never duplicate an existing occurrence for the same series + local date + start time, including a cancelled occurrence (record its cancellation as an exception so it is not recreated). Continue rolling generation as time advances. No end date/count is required; the series remains active until host management ends/deactivates it, which stops future generation and preserves history.

**RC-2 — Independence and edit scopes.** Each generated occurrence is a distinct session record with its own participant rows, courts selection copy, scoring snapshot, attendance, matches, live snapshots, results, statistics, and rating effects. Sharing a series creates only configuration lineage, never shared mutable match/attendance state.
- *This occurrence only*: updates that planned occurrence only, leaving template and others unchanged; never alters completed matches/results or in-progress scoring. Historical fields become immutable once play starts; only safe metadata (e.g., notes) can change.
- *This and future*: updates the selected occurrence and later non-historical occurrences of the series, and updates the series template for future generation. Earlier and completed/in-progress/cancelled occurrences are preserved; prefer in-place updates for already generated planned occurrences to retain IDs/links, adding newly scheduled occurrences as needed.
- *Entire series*: updates the series template and all non-historical occurrences consistent with the change; preserves historical completed/in-progress/cancelled records and generated past sessions. All scopes are atomic and audited.

**RC-3 — Cancellation.** Cancelling one occurrence sets only that occurrence to Cancelled and records a series exception; it never cancels other occurrences or the series. It creates no matches and no rating changes. Cancelling a future planned occurrence prevents generation of matches for it. Existing completed results/history are not silently deleted; if an occurrence with an in-progress match is cancelled, the live match must be explicitly resolved/voided under normal safeguards, and no new matches or rating effects are generated by cancellation itself.

## B.11 Backup and legacy clarifications (§18.13)

**BK-1 — Existing backups and legacy formats.** Backup files are read-only inputs. Restore/import never modifies the source file or any separately stored protected backup. Fresh installs create an empty schema-versioned club database with default configuration only. Legacy format-1 backups are not automatically imported or converted; the current application preserves them untouched and rejects them with a clear message. If an explicit migration feature is later added, it must require explicit host selection, preview, validation, versioned migration, atomic write, read-back verification, and rollback on failure; unselected backups remain untouched and no demo/legacy record may auto-enter the new database.

**BK-2 — Versioned migrations.** A schema migration runs on a validated copy in memory, records source and target schema versions, validates the migrated result and all cross-record relationships, then persists once with read-back verification. On any failure the previous stored database is restored/left untouched and the migration is reported failed. Never partially migrate or silently discard a record.

---

# Completion check for §18

| PRD v2.0 gate | Resolution in this addendum |
|---|---|
| §18.1 Rating formula | §18.1 + B.1 R-1..R-10 |
| §18.2 Matchmaking policy | §18.2 + B.2 M-1..M-6 |
| §18.3 Match scoring defaults | §18.3 + B.3 S-1..S-4 |
| §18.4 Events capacity | §18.4 + B.4 E-1..E-4 |
| §18.5 Tournament seeding/pools | §18.5 + B.5 P-1..P-6 |
| §18.6 Double-elimination final | §18.6 + DE-1 |
| §18.7 Consolation | §18.7 + C-1 |
| §18.8 Swiss | §18.8 + SW-1..SW-3 |
| §18.9 Tournament operations | §18.9 + O-1..O-5 |
| §18.10 Scheduling/rest | §18.10 + SC-1..SC-3 |
| §18.11 Snapshot retention | §18.11 + SN-1..SN-3 |
| §18.12 Recurring sessions | §18.12 + RC-1..RC-3 |
| §18.13 Legacy backup conversion | §18.13 + BK-1..BK-2 |

The application implementation is not updated by this documentation stage. See [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATA_MODEL.md`](./DATA_MODEL.md), and the topical guides for current-versus-required gaps and implementation guidance.

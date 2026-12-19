# Dinkr Matchmaking and Court Rotation

**Authoritative rules:** [PRD v2.1 Addendum §18.2](./PRD_V2.1_ADDENDUM.md#182--matchmaking), [PRD v2.0 §7](./PRD.md#7-matchmaking-and-court-rotation)  
**Related documents:** [`OPEN_PLAY.md`](./OPEN_PLAY.md), [`MATCH_SCORING.md`](./MATCH_SCORING.md), [`RATING_SYSTEM.md`](./RATING_SYSTEM.md)

> The §18.2 owner rules resolve the old matchmaking release gate. Automatic matchmaking is now **approved** under these exact rules. The current application baseline does not yet implement it and must not claim it does until Stage 2 completes implementation and tests.

## 1. Objective

Generate fair and varied matchups using participation history and ratings, make efficient use of available courts/players, respect locked matches and hard eligibility, and present the highest-scoring valid proposal. The host always remains in control.

## 2. Hard eligibility

A player is eligible only when all hold:

- Player status is Active (inactive players are excluded from new scheduling unless reactivated).
- Session participant attendance is **Present**; late players become eligible only after host confirmation marks them available.
- They are not currently playing (no in-progress match).
- They are not **Sitting Out**.
- They have not **Departed**.
- They are not **Removed** or **Disqualified**.
- They have no conflicting match (including an active or assigned match that conflicts with the round/slot being generated).
- In doubles, four distinct eligible players are required; in singles, two distinct eligible players are required.

A player cannot appear on both sides or twice in one match/round. Session format is fixed per session (singles or doubles); mixed-format rounds are not generated.

## 3. Owner weights and deterministic scoring

| Factor | Weight | Direction | Raw value for candidate match | Neutral when all equal |
|---|---:|---|---|---:|
| Fewer completed games | 30% | Lower better | Mean completed **matches** of candidate players in this session | 100 |
| Longer waiting time | 30% | Higher better | Mean current waiting duration of candidate players | 100 |
| Balanced team ratings | 25% | Lower better | `ABS(average rating side A - average rating side B)`; singles use individual ratings | 100 |
| Avoid repeated partners | 10% | Lower better | Sum of prior counts of each candidate partner pair in completed session matches; singles = 0 | 100 |
| Avoid repeated opponents | 5% | Lower better | Sum over cross-side player pairs of prior completed session matches where they opposed each other | 100 |

Weights total 100%. "Completed games" in the participation limits and factor means completed matches (the unit of max-games-per-player), not individual game scores inside a best-of match.

### 3.1 Normalization

For each decision, let `C` be the finite set of all valid single-match candidates from currently eligible, unreserved players and available session courts. For each factor:

- Lower-is-better: `factorScore = 100 × (maxRaw - raw) / (maxRaw - minRaw)`.
- Higher-is-better: `factorScore = 100 × (raw - minRaw) / (maxRaw - minRaw)`.
- If `minRaw == maxRaw`: every candidate gets `100` (a neutral constant that does not change ranking).

Compute using decimal/sufficient precision so exact scores compare reliably.

### 3.2 Combined score

```text
ProposalScore =
    0.30 × GamesScore
  + 0.30 × WaitingScore
  + 0.25 × BalanceScore
  + 0.10 × PartnersScore
  + 0.05 × OpponentsScore
```

The highest-scoring valid candidate is preferred. If candidates tie at exactly the highest score, the owner rules define no sporting tiebreak: present the tied candidates for explicit host selection; stable IDs may only order presentation, never silently pick a winner. Record the selection.

### 3.3 Proposal scope

A candidate is one match: exact format, players, sides (teams), and an available assigned court/queue position. Candidate players/courts reserved by locked or in-progress matches are excluded. After a proposal is accepted/created, recompute the next proposal with the updated availability/reservation state. Regenerating future assignments shows a preview and only changes unstarted, unlocked assignments.

## 4. Waiting time, limits, and rest

### 4.1 Waiting time

Waiting time begins when a player becomes eligible and available for matchmaking. It resets when assigned to a new match. Time spent playing is not waiting time.

Deterministic lifecycle:

- Becomes Present/confirmed available → waiting starts.
- Return from Sitting Out to available → new waiting interval starts at that return.
- Assigned to a new match (even scheduled) → waiting resets and stops accruing while reserved/playing.
- Match completes while player remains eligible/available → new waiting interval starts at completion time.
- Assigned match removed/cancelled before start while player remains eligible/available → new waiting interval starts at removal/cancellation.
- Sitting Out, Departed, Removed, Disqualified, or inactive → no waiting accrual.

The session UI must expose eligibility status and waiting duration/order derived from attendance; counters are never independently edited.

### 4.2 Participation limits

Default per session:

- **Target:** 3 completed matches per player.
- **Soft maximum:** 4 completed matches.
- Players who reach the soft maximum (or configured lower limit) are deprioritized while eligible players below it remain.
- Host may override the limit for a session or specific assignment.

Automatic matchmaking excludes at/above-soft-max players from candidates whenever enough eligible below-limit players can form a valid match. If the available pool cannot fill a match otherwise, they may be considered subject to host control. Manual override is recorded in the audit trail.

### 4.3 Rest and consecutive play

Default:

- At least one complete match between appearances.
- Avoid consecutive matches when other eligible players are waiting.
- Allow consecutive matches when the available player pool is insufficient, subject to host control.
- Avoid repeated partners/opponents whenever practical (captured by the 10%/5% factors).

Automatic candidate gating: a player who has not had at least one other session match complete since their previous appearance is rest-required. Exclude rest-required players while enough rested eligible players exist to form a valid match. If the pool is insufficient, consecutive play requires host confirmation/override, and any override is audited. Host can always manually override rest/soft-max choices after hard eligibility/conflict validation.

## 5. Manual host control

The host can:

- Accept or reject proposals.
- Replace players, change partners/opponents, change courts, reorder/remove future assignments.
- Regenerate unstarted future assignments.
- Lock a match against automatic modification.
- Override soft-max or rest constraints (recorded reason/audit).

Manual assignments must pass the same format, active/eligible player, duplicate-player, side composition, court ownership/availability, and conflict validation as generated proposals. **Locked matches are never modified by automatic generation/regeneration**, and their players/courts are reserved against conflicts. Unlocking is explicit and audited.

## 6. Court rotation and queue regeneration

- Each selected court shows its own current match and future queue position.
- A court is locked while its match is in progress; other courts advance independently. Completing Court 1 must never reset or replace a match on Court 2.
- Late arrivals join future scheduling only; departures affect future scheduling only. Neither rewrites a live match; a departed player's in-progress match stays intact until explicitly completed or voided per §6.3.
- A queue regeneration preserves completed matches, all in-progress matches/live snapshots, and locked/manual-protected assignments marked to keep. Only eligible unstarted unlocked assignments are recomputed.
- Regeneration preview/confirmation must state what will change. It validates availability and conflicts and never deletes historical results.
- Completing a match on confirmation updates derived statistics/counts/waiting, releases the court, advances only that court's queue, applies ratings only if eligible under [`RATING_SYSTEM.md`](./RATING_SYSTEM.md), appends audit, and persists safely.

## 7. Session/UI requirements

For every session the host must see: format before generation, available/present/late/sitting-out/departed/removed players, waiting/eligible status, completed-match counts, current/in-progress court states, scheduled matches, completed results, next action, and why generation is blocked (insufficient players/courts, paused/cancelled session, locks, etc.). Generation/reroll is deterministic for the same input state/options, and it never changes statistics or ratings merely by generating scheduled matches.

## 8. Implementation status

Implemented in `src/domain/matchmaking/generator.ts`:

- Exact owner weights (30/30/25/10/5), each factor normalized 0–100 across the valid candidate set with the documented neutral-100 rule.
- Full single-match candidate enumeration, highest-score selection, and exact top-score ties presented for host selection with deterministic presentation order only.
- Soft-maximum and rest gating with explicit host overrides, reserved/in-progress/locked exclusions, waiting intervals derived from attendance (`lastAvailableAt`), and deterministic output.
- Unit tests cover weights, normalization, ties, balance, waiting, completed-match preference, repeat avoidance, soft-max/rest gating, overrides, reservations and singles.

Remaining gap: the host UI for choosing among exact ties and recording override reasons is partial, and full E2E coverage is still pending.

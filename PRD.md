# DINKR --- Product Requirements Document (PRD)

**Version:** 2.0 --- Functional Specification\
**Status:** Detailed product specification; implementation must respect
the release gates in §18\
**Product:** Dinkr\
**Platform:** Responsive, installable Progressive Web App (PWA)\
**Deployment:** GitHub Pages\
**Architecture:** Local-first, offline-capable, single-device
application\
**Primary operator:** Club host / event organizer

> **Authority rule:** This document is the complete product
> specification for Dinkr v1. The implementation agent must use this
> file as its sole product-requirements source. It must not rely on
> another app, external conversation, assumed convention, or its own
> preferred product design. Where this document marks a rule as a
> release blocker, the agent must not invent a replacement rule or
> implement that part until the owner resolves the blocker in this
> document.

------------------------------------------------------------------------

# 1. Product vision and operating model

## 1.1 Vision

Dinkr is a premium pickleball club and event management application. It
gives a host the tools to manage a club's player directory, organize
Open Play, create fair matchups, operate multiple courts, record match
results, maintain player ratings, manage events, and run tournaments.

Dinkr is an organizer's command center, not a player social network or a
player self-service portal.

## 1.2 Primary user and device model

-   The primary and only operator in v1 is the host using the device on
    which Dinkr is installed.
-   Players are records managed by the host. Players do not sign in.
-   The application is local to one device. It does not provide cloud
    sync or simultaneous multi-device operation.
-   Multiple courts may be managed in one session, but the host operates
    them through the same device. Dinkr must not imply that multiple
    courts can be independently controlled by different devices.
-   The host can use the application offline. Internet access is only
    needed to initially obtain or update the hosted application and is
    not required for core workflows after installation.

## 1.3 Product outcomes

A host must be able to: 1. Maintain a player directory and player
histories. 2. Create and operate Open Play sessions. 3. Track attendance
and player availability. 4. Generate and manually adjust singles or
doubles matchups. 5. Assign matches to courts and advance courts
independently. 6. Score matches using traditional side-out scoring. 7.
Preserve completed results and unfinished matches. 8. Apply official
ratings only to eligible completed matches. 9. Create and operate events
and tournaments. 10. Recover from accidental changes, interrupted
sessions, and data corruption using backups and snapshots.

## 1.4 Product vocabulary

Use these terms consistently:

-   **Player:** A person stored in the club directory.
-   **Host:** The person operating Dinkr.
-   **Division:** A host-managed club skill grouping; it is separate
    from the numeric rating.
-   **Rating:** A player's current numeric club rating.
-   **Eligible match:** A completed match explicitly classified as
    eligible for official club rating.
-   **Open Play session:** A host-created session in which players are
    scheduled into matches and courts rotate as matches finish.
-   **Match:** One contest between two sides. A side contains one player
    in singles or two players in doubles.
-   **Team:** A stable pair of players in a fixed-partner doubles
    tournament, or a match-side grouping where relevant.
-   **Game:** One scoring unit within a match. A match may contain one
    or more games.
-   **Scheduled match:** A generated or assigned match that has not
    started or completed. It does not count as a played match.
-   **In-progress match:** A match whose scoring has started but whose
    final result has not been confirmed.
-   **Completed match:** A match with a validated final result.
-   **Void match:** A match invalidated by the host. A void match is not
    eligible for statistics or ratings.
-   **Fixed doubles:** The two registered players remain partners for
    the duration of the relevant event/tournament.
-   **Rotating doubles:** Players are selected into different pairs
    across Open Play rounds.
-   **Snapshot:** A recoverable copy of a tournament or other protected
    state created before a risky operation.

------------------------------------------------------------------------

# 2. Product principles and hard constraints

## 2.1 Preserve Dinkr's identity

Keep: - Product name Dinkr. - Existing visual identity, colors,
typography, iconography, component language, and interaction patterns. -
Existing animations and motion character. - Responsive mobile, tablet,
and desktop experience. - Existing premium sports-oriented
presentation. - Existing PWA installation and offline experience. -
Existing scoring interface and scoring logic where it complies with this
specification. - Existing reliable backup/restore mechanics where they
can be safely adapted.

Do not copy another application's visual interface. The new features
must be presented using Dinkr's own design language.

## 2.2 Replace the old product purpose

Remove the old demo/personal-player experience and replace it with
host-operated club management. Remove all seeded demo people, results,
events, ratings, activity, and statistics from the new club database.

## 2.3 Commercial and technical exclusions

Version 1 must not include: - Paid services or required paid
infrastructure. - Subscription plans. - Payment processing. - Club dues,
collections, expenses, or financial tracking. - Cloud database. - User
accounts, player login, or authentication. - Multi-device
synchronization. - Multi-tenant workspaces. - Required external APIs. -
Online court booking or reservation. - Player social networking,
messaging, or chat. - Player-facing self-service features.

GitHub Pages remains the deployment platform. Core functions must not
depend on GitHub being reachable after the application is loaded and
installed.

## 2.4 No silent product invention

The implementation agent must: - Implement only behavior defined here. -
Use the stated defaults exactly. - Preserve distinctions such as
scheduled versus completed, eligible versus ineligible, and inactive
versus deleted. - Never create a new scoring mode, rating formula,
matchmaking priority, tournament rule, or data migration policy because
it seems conventional. - List any missing requirement as a blocker with
the exact affected feature and the decision needed. - Never quietly
substitute a simpler behavior while presenting the feature as complete.

------------------------------------------------------------------------

# 3. Application navigation and global behavior

## 3.1 Modules

The application contains these modules: 1. Dashboard 2. Players 3. Open
Play 4. Ratings 5. Events 6. Tournaments 7. Settings

All seven modules must remain reachable on phone, tablet, and desktop.
Navigation may adapt responsively, but no width range may create an
inaccessible navigation dead zone.

## 3.2 Global record behavior

-   Every persisted record has a stable unique ID. Names are display
    values, never identifiers.
-   Editing a record must not silently create a duplicate.
-   Destructive actions require clear confirmation.
-   Deactivation is preferred to deletion where historical records refer
    to a player.
-   Empty states must explain the next useful host action.
-   Loading, saving, validation, offline, recovery, and error states
    must be visible and understandable.
-   All dates and times are local device values displayed consistently.
    Persist timestamps in an unambiguous ISO-8601 representation,
    retaining enough information to display the original local event
    date/time correctly.

------------------------------------------------------------------------

# 4. Players and club management

## 4.1 Player record

Each player record must support:

-   Stable unique player ID.
-   Full name (required).
-   Optional avatar/profile image.
-   Optional phone and email.
-   Status: Active or Inactive.
-   Division.
-   Current numeric rating.
-   Rating classification (derived; do not independently edit).
-   Eligible completed-match count (derived).
-   Wins and losses (derived from valid completed matches under the
    statistics rules).
-   Match history.
-   Rating history.
-   Date added / created timestamp.
-   Updated timestamp.
-   Host notes.

The player profile must display the player's current status, division,
rating, classification, eligible match count, record, match history, and
rating progression.

## 4.2 Player status

-   New players are Active unless the host chooses otherwise.
-   Active players may be selected for new Open Play sessions, events,
    and tournament entries.
-   Inactive players are excluded from new scheduling and new
    registrations by default.
-   A player may be reactivated.
-   Deactivation must not delete or rewrite historical matches,
    statistics, or rating ledger entries.
-   A player who is already participating in an in-progress match must
    not be silently removed from that match by deactivation.
-   Historical records must continue to show the player even when
    inactive.

## 4.3 Divisions

The default divisions, in this order, are: 1. Beginner 2. Advanced
Beginner 3. Low Novice 4. High Novice 5. Low Intermediate 6. High
Intermediate

The host can add, rename, reorder, deactivate, or otherwise manage
divisions in Settings. Existing player records must remain valid if a
division is renamed or made inactive. Division is a club classification
and must not be silently inferred from rating unless an explicitly
specified feature is later approved.

## 4.4 Initial rating

-   Default starting rating for a newly created player: **2.50**.
-   Minimum permitted official rating: **2.00**.
-   The host may assign a different initial rating when creating or
    assessing a player, provided it is not below the minimum.
-   The initial rating is the baseline before the player has eligible
    match results.
-   A host-assigned initial rating must be recorded as an initial
    assessment/audit event, not disguised as a match result.
-   The player's rating classification is determined by eligible
    completed-match count, not by rating value or division.

## 4.5 Rating classifications

Classification is derived from the count of rating-eligible completed
matches: - **Provisional:** 0--8 eligible completed matches. -
**Developing:** 9--19 eligible completed matches. - **Established:** 20
or more eligible completed matches.

Only eligible completed matches count. Scheduled, in-progress, void,
friendly, external tournament, or other ineligible matches do not
increase this count.

## 4.6 Player statistics

-   Player statistics must be derived from stored match records, not
    manually maintained counters that can drift.
-   Only valid completed matches count toward played-match statistics.
-   Void and unplayed matches do not count.
-   Statistics must be separated where necessary by match format and
    match category.
-   Correcting or voiding a result must update derived statistics.
-   The profile must retain a complete chronological match history.

## 4.7 Player search and management

The host can: - Add a player. - Edit a player. - View a player
profile. - Search by name. - Filter by active/inactive status and
division. - Deactivate/reactivate a player. - View match and rating
histories.

Player deletion must not be used as a normal substitute for
deactivation. If a hard-delete operation is ever exposed for a record
with history, it must be blocked unless a complete, safe
anonymization/retention policy is separately specified.

------------------------------------------------------------------------

# 5. Match formats and scoring

## 5.1 Singles and doubles support

Dinkr supports both match formats throughout the application wherever a
match can be created: - **Singles:** one player on Side A and one player
on Side B. - **Doubles:** two players on Side A and two players on Side
B.

Doubles is the primary Open Play format. Singles remains a supported
format for sessions, events, standalone matches, and tournaments where
the host selects it.

Validation: - A singles side must contain exactly one player. - A
doubles side must contain exactly two distinct players. - A player
cannot appear on both sides of the same match. - A player cannot be
assigned to two simultaneous active matches. - Fixed doubles tournament
teams must preserve the same partnership unless an explicitly permitted
roster operation is applied and recorded. - The interface must change
player selection controls according to the selected format.

## 5.2 Scoring system: traditional side-out only

Dinkr uses **traditional side-out scoring only**. Rally scoring is not
supported and must not appear as an option or label.

Core rules: - Only the serving side can score a point. - A receiving
side that wins a rally does not score; it gains the serve/causes a
side-out according to the applicable singles or doubles service
sequence. - In doubles, the service sequence must support the first
server and second server before the side-out, including the
initial-service exception as required by traditional doubles scoring. -
Singles uses the traditional side-out service rule for one server. - The
score and server/service state must persist across app reloads and
interruptions. - Undo must restore the prior score and service state
exactly. - A fault or side-out must not accidentally award a point to
the receiving side. - The UI must clearly show which side is serving and
the current service/server state.

The existing Dinkr scoring engine should be retained/adapted only after
its behavior is tested against these rules. Correct misleading labels
that call the existing side-out engine "rally scoring."

## 5.3 Game and match configuration

The host must be able to configure: - Target points for a game. -
Win-by-two behavior. - Number of games in a match / best-of setting.

The existing Dinkr engine supports target-score and win-by-two behavior.
Traditional side-out is fixed.

**Release gate:** The PRD v1 source identifies configurable target and
win-by-two behavior, but does not establish a complete club-wide list of
permitted target scores or the default best-of setting. The
implementation must expose only values already supported by the existing
verified scoring engine and must not invent additional official
defaults. The owner must approve the default best-of setting before
match setup is finalized.

## 5.4 Match lifecycle

A match has one of these statuses: - Scheduled. - In progress. -
Completed. - Void.

Transitions: 1. A generated or manually created match begins as
Scheduled. 2. Starting score changes it to In progress and creates a
durable live snapshot. 3. A valid final score can be submitted for
confirmation. 4. On confirmation, it becomes Completed and the result is
committed. 5. A host may void a match with a reason. Voiding must
reverse its effects on derived statistics and any applied rating ledger
entries. 6. A completed match may be corrected through the
result-correction workflow in §9.8.

A scheduled match must never count as played. An in-progress match must
never count as completed. A match must not affect ratings until it is
completed, validated, and explicitly eligible.

## 5.5 Match record contents

A match must preserve: - Match ID. - Match category/source (Open Play,
tournament, event, practice, friendly, standalone). - Optional
session/event/tournament relationship. - Match format. - Side A and Side
B player IDs. - Participant-name snapshots for historical display. -
Scoring configuration snapshot. - Game-by-game scores. - Winner. - Court
and scheduled order where applicable. - Status. - Created, started,
completed, and updated timestamps. - Rating-eligibility flag and
reason. - Result version/correction history. - Host notes and audit
metadata.

A match must be reconstructable without relying on transient UI state.

------------------------------------------------------------------------

# 6. Open Play sessions

## 6.1 Purpose

An Open Play session is a host-operated series of matches with a roster,
attendance state, court allocation, matchmaking, live scoring, and
independent court progression.

## 6.2 Session setup

A session supports: - Session name. - Date. - Start time and optional
end time. - Venue. - Selected courts. - Player roster. - Notes. - Match
format (singles or doubles; doubles is the primary/default format). -
Optional maximum games per player. - Scoring configuration snapshot. -
Session status: Planned, Active, Completed, or Cancelled.

The host can create a one-time session and manage recurring sessions.
The source PRD mentions recurring sessions but does not define
recurrence patterns or template behavior. Do not implement an automatic
recurrence engine until recurrence rules are approved. A safe
duplicate-session action may be offered only if it creates a new
independent session and does not imply automatic recurrence.

## 6.3 Attendance states

A session participant must support: - Invited/rostered. - Present. -
Late. - Sitting out. - Departed. - Removed from future scheduling.

Rules: - Only players who are present and available may be assigned to a
newly generated match. - Late arrivals become eligible for future
matches from the time they are marked present. - Sitting-out players are
temporarily excluded until returned to available status. - Departed and
removed players are excluded from future scheduling. - A departure must
not silently cancel or rewrite an in-progress match. - If a player
departs while a match is in progress, the current match remains intact
until the host records a valid completion, void, or other explicit
resolution. The player is excluded from future matches. - Attendance
changes must be timestamped and preserved.

## 6.4 Session counters and waiting information

-   Completed games per player must be derived from completed matches in
    that session, not trusted as an independently edited counter.
-   Waiting time and last-played time must be based on session
    attendance and completed-match timestamps.
-   The host must be able to see who is available, playing, sitting out,
    late, or departed.
-   The exact definition of "longest waiting" (time since arrival versus
    time since last completed match) was not conclusively specified in
    the source requirements. The matchmaking release gate in §7.6 must
    be resolved before the final algorithm is implemented.

## 6.5 Session controls

The host can: - Start, pause, resume, complete, and cancel a session. -
Add a late player. - Change attendance. - Temporarily sit out or return
a player. - Record a departure. - Remove a player from future
scheduling. - Generate or regenerate future matchups. - Manually edit
future match assignments. - Assign or reassign an available court. -
Open a scheduled match for live scoring. - View completed matches and
player game counts.

The host must receive a warning before an action that affects an
in-progress match.

------------------------------------------------------------------------

# 7. Matchmaking and court rotation

## 7.1 Matchmaking objective

The matchmaking engine must generate fair and varied matchups while
making efficient use of available courts and players. It must use player
participation history and rating information, not rating alone.

## 7.2 Required matchmaking priorities

The generator must account for these priorities, in this order of
importance as established in the product requirements:

1.  Prioritize players with fewer completed games in the current
    session.
2.  Respect configured maximum-games-per-player limits.
3.  Diversify partners.
4.  Diversify opponents.
5.  Prioritize players who have waited longest.
6.  Balance team ratings where possible.
7.  Minimize consecutive sit-outs.
8.  Avoid repeatedly assigning the same partnerships.

These are competing objectives. The generator must report when all
constraints cannot be satisfied with the current available roster/court
count rather than silently violating a hard limit.

## 7.3 Singles and doubles matchmaking

-   The generator must support the selected session format.
-   Doubles requires four distinct available players per match.
-   Singles requires two distinct available players per match.
-   A player can appear in at most one match in a given generated round.
-   Match format must be visible before generation.
-   The generated assignment must retain the exact player IDs and match
    format used at generation time.

**Important:** The historical Team Katungod workflow emphasized doubles
matchmaking. The source requirements do not fully define
singles-specific balancing or whether mixed-format rounds are permitted.
Do not mix singles and doubles in one generated round unless the host
explicitly creates separate format groups under an approved rule.

## 7.4 Generation and reroll

-   The generator must be deterministic for the same input state and
    options, so a saved result can be reproduced in tests.
-   A generated match is Scheduled, not Completed.
-   Generating or rerolling does not change player statistics or
    ratings.
-   The host can regenerate future, not-yet-started assignments.
-   In-progress matches are immutable to a reroll.
-   Manually adjusted assignments must be identifiable as manual.
-   A reroll must explain which scheduled assignments will change and
    must not silently overwrite a manually protected assignment.
-   A reroll must not duplicate a player across simultaneous matches.

## 7.5 Manual assignment

The host can manually: - Choose players for each side. - Change
partners. - Move a scheduled match to another available court. - Remove
a scheduled match from the queue. - Re-run matchmaking for unstarted
matches.

Manual edits must pass the same format, availability, duplicate-player,
and court validation as generated assignments.

## 7.6 Matchmaking algorithm release gate

The source requirements establish the priorities in §7.2 but do **not**
establish: - Whether maximum games is always a hard limit or may be
exceeded when needed to use available courts. - Whether waiting time
means time since arrival or time since last completed match. - The
precise weighting/optimization method for balancing the competing
priorities. - Whether a minimum rest interval is required. - The precise
tie-break order when players are equal on all listed priorities. -
Whether a player who has reached the game limit can be manually assigned
with an override.

The implementation agent must not invent weights, score coefficients, or
exception rules. It may implement and test non-controversial validation
and the priority data collection, but the production matchmaking
decision engine is blocked until these specific rules are recorded in
this PRD.

## 7.7 Court rotation

-   Each selected court has its own current match and future queue
    position.
-   A court is locked while its match is In progress.
-   When a match on one court completes, that court becomes available
    and may advance independently.
-   Other courts continue their current matches and must not be reset or
    delayed.
-   A completed match on Court 1 must not cause the match on Court 2 to
    be replaced.
-   Late arrivals may be included in future matches, never inserted into
    a match already in progress.
-   Departures affect future matches, not the participants of a live
    match.
-   The host may manually assign or reorder future matches.
-   The session board must show court state, scheduled match,
    in-progress match, completed result, and next available action.

## 7.8 Queue regeneration

When the host regenerates a queue: - Preserve completed matches. -
Preserve all in-progress matches and their live scoring state. -
Preserve manual assignments that the host has marked to keep. -
Recompute only eligible unstarted assignments. - Validate player
availability and court conflicts. - Show a preview/confirmation if
existing scheduled assignments will change. - Never delete historical
results as a side effect of queue generation.

## 7.9 Match completion effects

On confirmed completion: - Save the final score and winner. - Update
derived player statistics. - Update session game counts and waiting
state. - Release the court. - Advance only that court's queue. - Apply
official rating only if the match is eligible under §9. - Append an
activity/audit event. - Persist the whole operation safely.

------------------------------------------------------------------------

# 8. Events

## 8.1 Purpose and event types

Events manage club activities outside the rolling Open Play session
workflow. Event types may include: - Club gathering. - Friendly games. -
Practice session. - Mini-tournament. - Special pickleball event.

An event itself does not automatically create rating changes. Ratings
are driven by completed match records and the eligibility rules in §9.

## 8.2 Event fields

Each event supports: - Event ID. - Name. - Type. - Date. - Start/end
time. - Venue. - Description. - Optional capacity. - Status. - Notes. -
Participant list. - Optional linked tournament. - Created/updated
timestamps.

## 8.3 Participant lifecycle

The host can add/remove participants and manage: - Registered. - Checked
in. - Late. - Withdrawn. - No-show. - Waitlisted (only if
capacity/waitlist policy is enabled and approved).

The host can view event history and attendance.

## 8.4 Capacity and waitlist release gate

The source PRD includes capacity but does not specify whether capacity
is a hard stop, whether overflow waitlisting exists, how waitlist
promotion works, or whether non-player guests may be registered. Do not
invent these policies. The base event feature may store a capacity value
and show current registrations, but must not claim to enforce a waitlist
policy until these rules are approved.

------------------------------------------------------------------------

# 9. Official rating system

## 9.1 Purpose

The rating system maintains each player's official internal club rating
based on eligible completed matches. It must be transparent, auditable,
reproducible, and correctable.

## 9.2 Initial parameters

Use these initial parameter values:

  Parameter                    Initial value
  -------------------------- ---------------
  Starting rating                       2.50
  Minimum rating                        2.00
  K-factor                             0.060
  Margin multiplier                    0.500
  Expected-outcome divisor             0.350
  Maximum rating change                0.150

The host may configure rating parameters in Settings only after the
exact formula and parameter semantics have been approved and
implemented. The UI must explain that parameter changes apply
prospectively unless an explicit historical replay is initiated.

## 9.3 Rating classifications

Classification is based on eligible completed-match count: -
Provisional: 0--8. - Developing: 9--19. - Established: 20+.

## 9.4 Eligible and ineligible match categories

Eligible: - Official club Open Play matches. - Approved internal
mini-tournament matches.

Ineligible: - External tournament results. - Outside friendly matches. -
Practice or exhibition matches unless explicitly approved as eligible
under a later rule. - Scheduled matches. - In-progress matches. - Void
matches. - Any match not explicitly marked eligible.

An event is not itself eligible or ineligible; the match associated with
it determines eligibility. A mini-tournament match must be explicitly
identified as an internal club mini-tournament match to qualify.

External tournament results may be stored separately for reference but
must not change the official club rating.

## 9.5 Team strength

For doubles, the stated Team Katungod rule is that team rating is the
average of the two partners' ratings:

\[ R\_{`\text{team}`{=tex}} = `\frac{R_1 + R_2}{2}`{=tex} \]

For singles, team strength is the individual player's current rating. Do
not average or duplicate a singles player's rating.

## 9.6 Rating calculation --- mandatory implementation blocker

The source PRD supplies the parameter values and says to compare
expected and actual outcomes, use a margin factor, distribute changes to
players, and cap the maximum change. It does **not** supply the exact
equation or define the semantics of each parameter.

The following are not specified and must not be guessed: -
Expected-outcome function and how the 0.350 divisor is used. - Exact
margin-of-victory function and how the 0.500 multiplier is used. -
Whether game score differential, point differential, or another measure
determines margin. - How the K-factor is combined with expected outcome
and margin. - Whether the 0.150 cap applies to a team result or to each
individual player. - How a doubles team's rating change is allocated to
each partner. - Rounding precision and order of rounding. - Whether and
how the minimum clamp is applied before/after allocation. - Whether a
maximum rating exists. - How ties, forfeits, incomplete matches, or
unusual scorelines are treated by the formula. - Whether rating changes
are applied sequentially using ratings at match completion or another
rating snapshot.

**No production rating calculation may be implemented until this
subsection is completed with the exact formula and worked examples.**
The coding AI may build the rating history display, settings shell,
ledger structure, and test harness with placeholder interfaces, but it
must not create a guessed formula or apply guessed changes to player
ratings.

## 9.7 Rating application integrity

Once the formula is approved: - Only a validated Completed and eligible
match may apply a rating. - A match may apply its official rating effect
at most once. - Duplicate clicks, reloads, retries, and import/restore
must not duplicate rating applications. - Store an immutable rating
application record for every affected player. - Record rating before,
rating change, rating after, match reference, calculation
parameters/version, timestamp, and reason. - Preserve the rating
application audit trail. - Inactive players retain their ratings and
history. - Generated/unplayed matches never create rating rows.

## 9.8 Result correction and rating replay

A host may correct an incorrect completed result. The system must: 1.
Require confirmation and a correction reason. 2. Preserve the prior
result in the audit history. 3. Record the corrected score and winner as
a new result version. 4. Recompute derived match statistics. 5. Reverse
the old rating application without deleting its history. 6. Recalculate
affected players' subsequent eligible matches in chronological order
using the approved rating rules and the parameter snapshot associated
with each match. 7. Ensure the final ratings match a clean replay of the
same eligible match sequence. 8. Update any dependent tournament
standings/bracket state only through the tournament correction policy.

A correction must not depend on the live scoring snapshot still
existing.

## 9.9 Rating parameter changes

-   Each eligible match must retain the rating parameter/version
    snapshot used when it was rated.
-   Changing current Settings must not silently rewrite historical
    ratings.
-   Historical replay must be a separate, explicit, snapshot-protected
    operation.
-   The UI must explain the scope and consequences before a replay.

------------------------------------------------------------------------

# 10. Tournament management

## 10.1 Purpose and supported formats

Dinkr must support tournaments of varying sizes and these formats: 1.
Round Robin. 2. Swiss. 3. Pool Play. 4. Single Elimination. 5. Double
Elimination. 6. Consolation bracket.

Tournament generation must be based on stable team/player IDs and must
be reproducible from the saved tournament configuration.

## 10.2 Tournament setup

A tournament record supports: - Name. - Date. - Venue. - Selected
courts. - Match format (singles or doubles). - Tournament format. -
Entry mode. - Player/team roster. - Seeding configuration. - Scoring
rules snapshot. - Qualification rules. - Status: Draft, In Progress,
Completed, Cancelled. - Roster-lock timestamp. - Notes and audit
history.

## 10.3 Singles and doubles entry

-   Singles entries contain one player.
-   Fixed doubles entries contain two players who remain partners
    throughout the tournament.
-   A tournament cannot contain duplicate active entries for the same
    player unless an explicitly approved multi-event arrangement permits
    it.
-   Team/player IDs, not names, determine bracket identity.
-   The match format must be consistent with entry composition.
-   Historical matches retain participant snapshots if a later roster
    change occurs.

The source PRD mentions fixed doubles and other pairing arrangements but
does not fully specify rotating doubles tournament entry or mixed-format
tournaments. Do not silently create those modes.

## 10.4 Seeding

Tournament setup must provide a seeding configuration and preserve each
assigned seed. The source PRD does not define the default seeding
algorithm, whether seeds are manual or rating-based, or how rating ties
are broken. Tournament generation must not silently invent these rules.
A host may manually assign seeds where the UI supports it; automated
seeding is blocked until its ranking source and tie-break rules are
approved.

## 10.5 Round Robin

A Round Robin tournament schedules each entrant against every other
entrant in the same competition group once, unless a different number of
meetings is explicitly configured and approved.

Required behavior: - Generate a complete fixture list. - Do not generate
a duplicate pairing. - Track each match result. - Calculate standings
from completed valid matches. - Do not treat scheduled or void matches
as wins/losses. - Rebuild only through a protected operation that
preserves a snapshot.

## 10.6 Pool Play

-   Divide entrants into pools.
-   Generate pool fixtures.
-   Track standings separately per pool.
-   Apply the tournament's qualification rule to determine who advances.
-   Show which entrants qualify and which are eliminated.
-   Preserve pool assignments and advancement history.

The source PRD requires automatic distribution and configurable
qualification, but does not specify pool-balancing algorithm, pool-size
limits, snake seeding, or default number advancing. These must be
explicit tournament settings or remain blocked; the coding AI must not
invent a default distribution policy.

## 10.7 Standings and tie-breakers

Apply this order: 1. Match wins. 2. Head-to-head result **only when
exactly two teams are tied**. 3. Point differential. 4. Points scored.

For three or more tied teams, do not use a head-to-head result as the
initial deciding factor. Apply point differential, then points scored
after wins. If all listed criteria remain equal, the source requirements
do not specify a final tie-breaker; do not use an arbitrary team name or
ID as a sporting result. Flag a tied standing for host resolution or
require an approved final tie-break rule before automatic qualification.

Point differential is points scored minus points conceded over the
applicable completed matches in the relevant standings group. Standings
must exclude scheduled, in-progress, and void matches.

## 10.8 Single elimination

-   A losing entrant is eliminated from the championship bracket.
-   A winning entrant advances to the next bracket slot.
-   Byes must be represented explicitly and must not be recorded as
    played matches or rating-eligible results.
-   The bracket must preserve source-match references for each advancing
    slot.
-   A completed result advances the winner automatically.
-   A correction to an earlier result must not silently leave an
    inconsistent downstream bracket.

The source PRD requires bye support but does not define exact bye
placement/seeding behavior. That rule must be configured or approved
before automatic bracket generation.

## 10.9 Double elimination

-   The bracket must track the winners and losers paths.
-   A team is not eliminated from the overall tournament merely because
    it loses once.
-   Losers-bracket progression must reference the appropriate losing
    team from a source match.
-   A team is eliminated from the tournament after the required
    elimination condition is met.
-   Bracket slots must reference winner-of/loser-of source matches; do
    not store only a copied team name that can become stale.

The source PRD does not specify whether the grand final resets when the
losers-bracket finalist wins the first final. This is a tournament-rule
blocker; do not choose a reset policy without approval.

## 10.10 Consolation

The source PRD requires consolation matches/bracket support but does not
define eligibility, structure, or whether it is a separate elimination
bracket for teams eliminated from the main bracket. Do not invent the
consolation format. The tournament UI may reserve the feature entry
point, but generation is blocked until the consolation rule is
explicitly defined.

## 10.11 Swiss

Swiss is supported as a tournament format, but the source PRD does not
define: - Number of rounds. - Pairing algorithm. - Repeat-opponent
avoidance rules. - Bye allocation. - Score/tie-break points. - Pairing
behavior for odd entrant counts. - Whether final standings or a playoff
bracket determines the champion.

Do not implement an invented Swiss algorithm. The Swiss engine is
blocked until these rules are specified in this PRD.

## 10.12 Scheduling

-   Allocate matches to selected courts.
-   Do not schedule a team/player into two simultaneous matches.
-   Account for matches already in progress.
-   Allow manual court assignment and match-order changes.
-   Avoid consecutive games where possible.
-   Show the host when a schedule cannot satisfy all constraints.

The source PRD does not define a minimum rest interval or a strict
optimization rule for "avoid consecutive games." The scheduling engine
must not claim a hard rest guarantee until that rule is approved.

## 10.13 Tournament operations

The host must be able to manage: - Participant check-in. - Roster
locking. - Late arrivals. - No-shows. - Withdrawals. - Replacements. -
Disqualifications. - Walk-ins. - Substitutions. - Bracket rebuilding.

All operations affecting a locked roster or a match already completed
must be audited and protected by a tournament snapshot.

The source PRD names these operations but does not fully define the
competitive consequences of each (forfeit score, whether a replacement
inherits a seed, whether a substitute may play after roster lock, or how
a disqualified team is represented). The UI may record operational
status, but must not fabricate a result or progression rule.

## 10.14 Tournament snapshots and recovery

Before bracket rebuild, roster replacement, destructive reset, or other
high-impact operation: - Create a snapshot of the complete tournament
state. - Include tournament settings, entrants, pools, matches, results,
bracket references, and progression state. - Record timestamp, reason,
and operation. - Allow the host to inspect and restore a snapshot. - A
restore must validate the snapshot before replacing current tournament
state. - A restore must not overwrite unrelated club records. -
Completed tournament records remain accessible after completion.

Snapshot retention count is not specified by the source PRD. Do not
silently delete snapshots based on an invented retention limit. Provide
explicit host-managed deletion only after confirmation, or retain all
snapshots until a retention policy is approved.

------------------------------------------------------------------------

# 11. Dashboard

The Dashboard is the host's operational overview, not a personal player
profile.

Display actual stored data: - Total registered players. -
Active/inactive player counts. - Rating overview and classification
distribution. - Recent completed match results. - Upcoming events. -
Planned and active Open Play sessions. - Active court/match status. -
Tournament progress. - Recent activity. - Quick actions: Add Player,
Start Open Play, Create Event, Create Tournament, Record Match Result.

Every metric must be derived from the canonical records. Empty states
must be meaningful and must not display fabricated numbers or sample
activity.

------------------------------------------------------------------------

# 12. Settings

Settings must expose understandable controls for: - Club name/details. -
Venues and courts. - Divisions. - Default starting rating and minimum
rating. - Rating parameters (only once formula is approved). - Open Play
defaults. - Match format defaults. - Maximum games per player. -
Matchmaking preferences (only where their semantics are specified). -
Traditional side-out scoring defaults. - Target score and win-by-two. -
Best-of setting (after default is approved). - Tournament defaults and
format-specific rules. - Backup, restore, export, and data management.

Settings changes must be validated and persisted. Each
match/session/tournament must preserve the relevant configuration
snapshot so later settings changes do not rewrite history.

------------------------------------------------------------------------

# 13. Data model and relationships

## 13.1 General data rules

-   Use stable opaque IDs (UUID where available, with a collision-safe
    fallback).
-   Use explicit foreign-key-like references between records.
-   Never use a player's name as a key.
-   Keep domain logic independent of React components and storage
    implementation.
-   Store canonical facts once; derive totals, standings, and profile
    summaries from canonical records where practical.
-   Validate both individual record shape and cross-record relationships
    on load and before commit.

## 13.2 Required entities

### ClubSettings

Singleton containing club details, divisions, venue/court references,
defaults, and versioned rule settings.

### Player

ID, name, optional contact/avatar, active status, division ID, current
rating cache, created/updated timestamps, notes. Classification,
eligible-match count, wins/losses, and progression are derived from
canonical match/rating records.

### Venue

ID, name, optional address/notes, active status.

### Court

ID, venue ID, name/label, sort order, active status.

### OpenPlaySession

ID, name, date/time, venue ID, selected court IDs, match format, scoring
snapshot, max-games setting, status, notes, timestamps.

### SessionParticipant

ID, session ID, player ID, attendance/availability status, arrival
timestamp, last availability timestamp, departure timestamp, notes.

### Match

ID, category/source, optional session/event/tournament references, match
format, two sides with player IDs, participant display snapshots,
scoring snapshot, game scores, winner, court, scheduled order, status,
eligibility flag/reason, result version, timestamps, notes.

### MatchResultVersion

Match ID, version number, score, winner, correction reason, timestamp,
actor/host label if applicable. Preserve prior versions.

### LiveMatchSnapshot

Match ID, current game, score, serving side, server number/sequence,
timeout/pause state, undo history required by the scoring engine, and
last-saved timestamp. One independent snapshot per active match.

### RatingApplication

Application ID, match ID, player ID, rating before, delta, rating after,
parameter/formula version, timestamp, and reversal reference.
Append-only; never silently edit/delete prior applications.

### Event

ID, name, type, date/time, venue, description, capacity, status, notes,
linked tournament ID, timestamps.

### EventParticipant

ID, event ID, player ID, registration/attendance status,
registration/check-in timestamps.

### Tournament

ID, name, date/time, venue/courts, match format, tournament format,
entry mode, scoring snapshot, qualification/seeding configuration,
status, roster lock, timestamps.

### TournamentEntry / TournamentTeam

Stable entry ID, tournament ID, one player for singles or two players
for fixed doubles, seed, pool, operational status, check-in,
replacement/substitution audit references.

### TournamentPool

ID, tournament ID, name, entrant membership references.

### TournamentMatchReference

Tournament ID, match ID, stage, round, pool, bracket slot A/B
references. A slot may be a seed, a fixed entrant, winner-of a source
match, or loser-of a source match.

### TournamentSnapshot

ID, tournament ID, timestamp, reason, operation, full tournament-state
payload, schema version.

### ActivityLog

ID, timestamp, action kind, entity type/ID, concise summary, and
relevant before/after references.

## 13.3 Match atomicity

A match is the canonical record connecting players, sides, games,
result, source session/event/tournament, scoring rules, and rating
eligibility. Avoid separate partially synchronized match-player and
match-result records unless a normalized storage implementation requires
them. If normalized, commit all related records as one logical
transaction.

## 13.4 Derived projections

The following must be derived or rebuildable: - Player wins/losses and
match counts. - Rating classification. - Session completed-game
counts. - Current wait order. - Event attendance totals. - Tournament
standings. - Bracket advancement state where possible. - Dashboard
metrics.

A cache may be used for performance only if it can be rebuilt and
validated against canonical records.

------------------------------------------------------------------------

# 14. Persistence, backup, migration, and recovery

## 14.1 Storage

-   Local-only storage.
-   Versioned schema.
-   Storage adapter boundary so LocalStorage can later be replaced by
    IndexedDB without rewriting domain logic.
-   Persist every confirmed mutation.
-   Persist each active match independently.
-   Persist Open Play queues, attendance, and court state.
-   Do not depend on a single global live-match snapshot for a
    multi-court session.
-   Do not claim cloud backup or synchronization.

Use LocalStorage only while the data size and write patterns remain
safe. Evaluate IndexedDB when data size, quota failures, write latency,
or snapshot volume makes LocalStorage unreliable. The source PRD does
not establish a numeric migration threshold; do not invent one as a
product rule. Instrument/handle quota failures and provide a safe
migration plan before changing storage engines.

## 14.2 Empty first launch

A fresh Dinkr club database must start empty: - No demo players. - No
demo matches. - No demo events. - No demo ratings. - No demo
statistics. - No fake activity. - No pre-populated tournament history.

Default configuration values and the six default divisions are allowed;
they are configuration, not demo club records.

## 14.3 Legacy data

The user confirmed that existing Dinkr records were created by the
coding AI and are not genuine club data. Do not migrate them into the
new club database.

Do not delete or alter the separate protected backup copy. Do not assume
a backup file path or modify any backup outside the working application.

If legacy backup import is retained for recovery, it must be clearly
separated from the new club-data restore flow. Never silently convert
old demo records into new club records. Any conversion must require
explicit host selection and preview.

## 14.4 Backup format and restore

Backup must include all canonical club records and
active-session/live-match state needed to resume work: - Club
settings. - Players. - Venues/courts. - Sessions and attendance. -
Matches and result versions. - Rating ledger and formula/parameter
snapshots. - Events and participants. - Tournaments, entries, pools,
match references, snapshots. - Activity log. - Live match snapshots.

Backup envelope must include app identifier, backup kind, format
version, schema version, export timestamp, and payload.

Restore sequence: 1. Read file without changing current data. 2.
Validate envelope, version, record shapes, IDs, and relationships. 3.
Show a summary of what will be restored. 4. Create a safety copy of
current data. 5. Apply restore as one logical transaction. 6. Verify the
saved result by reading it back. 7. If any step fails, roll back to the
pre-restore state and report the failure. 8. Never merge duplicate
records by matching names.

## 14.5 Corruption and recovery

-   Validate stored data on load.
-   If invalid data is detected, preserve a raw rescue copy before
    attempting recovery.
-   Do not silently overwrite corrupted data with an empty database.
-   Show a recovery screen with available actions and explain whether
    the app is using recovered, empty, or restored data.
-   Never silently discard a valid backup.
-   Destructive reset requires confirmation and a current backup
    recommendation.

## 14.6 PWA update safety

-   An update must not discard an in-progress match or unsaved state.
-   Defer activation/reload while any match is actively being scored or
    any critical write is pending.
-   Prompt the host to save/finish or explicitly confirm before applying
    an update that requires reload.
-   Offline reload and navigation must continue to work with cached
    assets.

------------------------------------------------------------------------

# 15. Architecture and implementation requirements

## 15.1 Separation of concerns

Separate: - Domain types and validation. - Pure business logic. -
Persistence and backup. - UI components and screens. -
PWA/service-worker lifecycle.

Matchmaking, rating calculations, standings, bracket progression, and
scheduling must be testable without rendering React or accessing browser
storage.

## 15.2 Commands and transactions

UI components must not directly mutate domain collections. Use explicit
commands that: 1. Validate inputs and current state. 2. Create a working
copy/transaction. 3. Apply the requested domain change. 4. Recompute
dependent projections. 5. Validate cross-record integrity. 6. Persist
and verify the write. 7. Publish the updated state to the UI. 8. Record
an activity/audit event.

If persistence fails, the UI must not display the operation as
successfully saved.

## 15.3 IDs and determinism

-   Use stable IDs for all entities and references.
-   Pure generators must be deterministic for the same inputs and
    options.
-   Randomized generation, if later explicitly supported, must persist
    its seed and generated result so it can be reproduced.
-   Never use display names as identity or bracket references.

## 15.4 Testing

Automated tests are required for: - Singles/doubles validation. -
Traditional side-out scoring and service sequence. - Match lifecycle. -
Attendance transitions. - Matchmaking constraints and fairness
priorities. - Court independence and queue regeneration. - Rating
formula golden cases once formula is approved. - Rating idempotency and
correction/replay. - Event registration and capacity policy once
specified. - Round Robin fixtures. - Pool allocation and qualification
once specified. - Standings tie-breakers. - Single- and
double-elimination progression once rules are specified. - Swiss and
consolation once their rules are specified. - Snapshot/restore. - Backup
validation and rollback. - Empty first launch and no demo-data
migration. - Offline reload/resume. - Responsive layouts and
keyboard-accessible dialogs.

------------------------------------------------------------------------

# 16. User experience and visual requirements

Preserve Dinkr's existing design system: - Warm paper background. - Dark
ink surfaces. - Lime accent. - Coral, amber, and sky accents. - Space
Grotesk, Inter, and JetBrains Mono typography. - Rounded cards and
layered shadows. - Premium sports-oriented composition. - Existing
animation style and interaction feedback.

Do not copy another product's interface.

Required UX quality: - No horizontal overflow at 320, 360, 390, 768,
1024 pixels, or desktop widths. - Navigation is reachable at every
supported width. - Dialogs scroll internally on small screens. - Dialogs
support Escape where appropriate, focus management, and body scroll
locking. - Respect reduced-motion preference. - Touch targets and
controls are usable on phones. - Long player/match/tournament histories
remain performant and navigable. - Empty, loading, success, validation,
offline, and error states are explicit. - No decorative control may
appear interactive if it has no working action.

------------------------------------------------------------------------

# 17. Explicitly excluded from v1

Do not implement: - Player accounts or login. - Cloud database or
sync. - Multi-device operation. - Multi-tenant workspaces. - Payments or
financial tracking. - Subscriptions. - Online reservations. -
Messaging/social features. - Paid integrations. - External API
dependency for core operation. - Player self-service portal.

------------------------------------------------------------------------

# 18. Specification gaps and release gates

This section is intentionally explicit. These items are not fully
determined by the current approved requirements. The implementation
agent must not fill them with assumptions. Before the affected feature
is marked complete, the owner must update this PRD with the final rule.

## 18.1 Rating formula --- BLOCKS official rating calculation

Complete §9.6 with: - Exact expected-outcome equation. - Exact margin
factor equation. - How all parameters are used. - Exact cap scope. -
Doubles delta distribution. - Rounding precision/order. - Minimum clamp
behavior. - Maximum rating, if any. - Tie/forfeit handling. - Worked
examples for equal teams, upset, large margin, clamp, and doubles.

## 18.2 Matchmaking policy --- BLOCKS automatic production matchmaking

Complete §7.6 with: - Hard/soft maximum games behavior. - Waiting-time
definition. - Priority/weighting or lexicographic optimization. -
Minimum rest rule, if any. - Tie-break order. - Manual override
policy. - Singles-specific and mixed-format policy.

## 18.3 Match scoring defaults --- BLOCKS final default configuration

Specify: - Default target score. - Allowed target scores. - Default
best-of setting. - Whether best-of can vary by session/tournament. -
Default win-by-two setting.

Traditional side-out is already fixed and must not be reopened as a
choice.

## 18.4 Events capacity --- BLOCKS waitlist enforcement

Specify: - Hard capacity versus waitlist. - Waitlist ordering and
promotion. - Whether non-player guests can be registered.

## 18.5 Tournament seeding and pools --- BLOCKS automated tournament generation defaults

Specify: - Default seeding method. - Rating source and tie-breaks if
rating-based. - Pool distribution algorithm. - Pool size limits. -
Default number advancing per pool. - Bye placement.

## 18.6 Double-elimination final --- BLOCKS final progression behavior

Specify whether a bracket reset is required if the losers-bracket
finalist wins the first grand final.

## 18.7 Consolation --- BLOCKS consolation generation

Specify eligibility, structure, entry timing, and championship
determination.

## 18.8 Swiss --- BLOCKS Swiss generation

Specify round count, pairing algorithm, rematch avoidance, bye rules,
scoring points, tie-breaks, and champion determination.

## 18.9 Tournament operations --- BLOCKS automated competitive consequences

Specify: - Forfeit/no-show score and result treatment. - Withdrawal
behavior before/after play begins. - Replacement and seed inheritance. -
Substitution rules after roster lock. - Walk-in eligibility after roster
lock. - Disqualification and downstream bracket treatment. - Correction
of a result after dependent matches have been played. - Whether
correction requires snapshot restore or automated downstream rebuild.

## 18.10 Scheduling --- BLOCKS guaranteed rest optimization

Specify minimum rest and what "avoid consecutive games" means when the
number of entrants/courts makes it impossible.

## 18.11 Snapshot retention --- BLOCKS automatic pruning

Specify retention count/size and whether deletion is automatic or
host-managed. Until specified, do not automatically prune snapshots.

## 18.12 Recurring sessions --- BLOCKS automatic recurrence

Specify recurrence frequency, end conditions, exceptions, and whether
future sessions copy roster/courts/settings.

## 18.13 Legacy backup conversion

The new database must start empty and must not auto-import demo data. If
legacy backup import is needed, specify whether it is view-only
recovery, explicit conversion with preview, or unsupported. Never alter
the protected backup copy.

------------------------------------------------------------------------

# 19. Implementation phases and phase gates

## Phase 0 --- Specification and architecture gate

-   Read this PRD completely.
-   Map every requirement to domain types, commands, storage, UI, and
    tests.
-   Identify all §18 blockers.
-   Do not code feature behavior whose rules are blocked.
-   Produce architecture and migration plan for approval.
-   No destructive action or backup modification.

**Exit:** Owner approves architecture and confirms which blocked
features are deferred versus specified.

## Phase 1 --- Foundation

-   Preserve Dinkr shell/design/PWA.
-   Fix responsive/navigation/dialog defects.
-   Establish domain types, IDs, validation, and storage adapter.
-   Create versioned empty club database.
-   Implement backup/restore with safety copy and rollback.
-   Remove demo data from the new club experience without touching
    protected backups.
-   Implement hash/deep-link routing if required for GitHub Pages
    navigation.

**Acceptance:** Fresh install has zero players/matches/events/ratings;
offline reload works; backup round-trip succeeds; no horizontal overflow
at required widths; protected backup remains untouched.

## Phase 2 --- Players and Dashboard

-   Player CRUD and status.
-   Divisions.
-   Initial rating assignment.
-   Player profile and derived statistics.
-   Dashboard based only on real records.

**Acceptance:** CRUD survives reload/offline; inactive players retain
history and are excluded from new scheduling; classification boundaries
are correct; dashboard has truthful empty states.

## Phase 3 --- Match and Open Play foundation

-   Match model and lifecycle.
-   Traditional side-out scoring integration.
-   Session creation and attendance.
-   Multiple independent live match snapshots.
-   Court board and court-independent completion.
-   Manual match assignment.
-   Automatic matchmaking only after §18.2 is resolved.

**Acceptance:** Generated matches do not count as played; live matches
resume after reload; completing one court does not alter another;
singles/doubles validation works; scoring tests pass.

## Phase 4 --- Ratings

-   Implement exact approved formula.
-   Rating ledger and idempotency.
-   Classification and progression.
-   Correction/reversal/replay.
-   Audit display.

**Acceptance:** Golden examples match approved calculations; duplicate
application is impossible; corrections replay deterministically;
ineligible matches never change official ratings.

## Phase 5 --- Events

-   Event CRUD.
-   Participant registration and attendance.
-   Capacity/waitlist only after §18.4 is resolved.
-   Event history and optional tournament linkage.

## Phase 6 --- Tournaments

Implement formats only after their corresponding rules in §18 are
resolved: 1. Round Robin. 2. Pool Play. 3. Single Elimination. 4. Double
Elimination. 5. Consolation. 6. Swiss.

Include snapshots, roster operations, scheduling, standings, correction
policy, and bracket visualization.

## Phase 7 --- Quality assurance and release

-   Unit and integration tests.
-   Offline and reload/resume tests.
-   Backup/restore/corruption tests.
-   PWA install/update tests.
-   Mobile/tablet/desktop tests.
-   Accessibility and reduced-motion checks.
-   Performance tests with long histories and tournament records.
-   GitHub Pages production verification.

Do not claim the app is complete if a feature is only a UI shell or if
its required rules remain blocked.

------------------------------------------------------------------------

# 20. Definition of done

Dinkr v1 is ready only when: 1. The host can manage a real club player
directory. 2. Player divisions, starting ratings, and classifications
work as specified. 3. The host can create and operate Open Play
sessions. 4. Attendance and player availability are persisted. 5.
Singles and doubles matches validate correctly. 6. Traditional side-out
scoring works and resumes after interruption. 7. Multiple courts advance
independently. 8. Match results, statistics, and eligible ratings remain
consistent. 9. Result corrections preserve audit history and recalculate
dependent data correctly. 10. Events can be created and attendance
managed. 11. Every released tournament format follows its written rules
and passes tests. 12. Tournament snapshots can restore a valid prior
state. 13. Backup/restore is validated and rollback-safe. 14. Fresh
installation contains no demo club data. 15. Core functionality works
offline. 16. The app preserves Dinkr's identity and is responsive and
accessible. 17. No unresolved §18 blocker is represented in the UI as a
finished, fully functioning feature.

**Final product principle: Preserve Dinkr's experience. Replace its
purpose. Build a reliable pickleball management platform.**

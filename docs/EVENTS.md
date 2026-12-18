# Dinkr Events, Capacity, Waitlists, and Guests

**Authoritative rules:** [PRD v2.1 Addendum §18.4](./PRD_V2.1_ADDENDUM.md#184--event-capacity-and-waitlists), clarifications E-1–E-4; [PRD v2.0 §8](./PRD.md#8-events)  
**Related documents:** [`OPEN_PLAY.md`](./OPEN_PLAY.md), [`TOURNAMENTS.md`](./TOURNAMENTS.md), [`DATA_MODEL.md`](./DATA_MODEL.md)

## 1. Purpose and event model

Events manage club activities outside the rolling Open Play session workflow. Supported event types include club gathering, friendly games, practice session, mini-tournament, special pickleball event, and host-defined types.

An event itself never directly creates rating changes. Ratings are driven only by completed match records and eligibility rules. A linked tournament or event match must independently satisfy matching/eligibility rules.

### Event fields

- Stable event ID.
- Name.
- Type.
- Date.
- Start/end local time.
- Venue.
- Description.
- Maximum participant capacity (`capacity`; numeric maximum or unset/unlimited).
- Registration opening and closing timestamps/dates (`registrationOpensAt`, `registrationClosesAt`).
- Status: Planned, Active, Completed, or Cancelled.
- Notes.
- Optional linked tournament ID.
- Created/updated timestamps and audit history.

## 2. Capacity and registration

Only **Confirmed** registrations consume capacity. Waitlisted and pending-offer registrations do not count as confirmed.

Rules:

- Capacity is a non-negative whole number maximum when set; unset means unlimited.
- New registration is processed atomically:
  - If confirmed count `< capacity` (or unlimited), status becomes **Confirmed**.
  - Otherwise status becomes **Waitlisted** with the next sequential waitlist position for that event.
- Waitlist positions are monotonic and are not reused after cancellation/removal. Order is the earliest/lowest position first.
- Registration requires the event to be Planned or Active and the current time to fall within the configured registration opening/closing window.
- Capacity cannot be reduced below the current confirmed count.
- Increasing capacity opens new available places and is processed through the promotion workflow.
- Registration status, attendance, and audit history are separate facts; cancellation/withdrawal preserves history according to audit rules rather than silently erasing it.
- Only the host operates the device; there is no player self-service or online registration in v1.

## 3. Waitlist promotion

When a confirmed participant cancels, or capacity increases, each freed/available place is processed atomically:

1. Find the **earliest eligible waitlisted participant**: lowest waitlist position among registrations still waitlisted/valid, participant active (or valid guest), not already confirmed or cancelled, event Planned/Active. Ineligible entries are skipped and recorded.
2. Create a promotion offer timestamped `offeredAt` with `expiresAt = offeredAt + 2 hours`. Reserve that one place against duplicate offers; the pending offer does not become a Confirmed registration until accepted.
3. On acceptance, atomically convert the registration to Confirmed and consume the place.
4. On decline or expiry, release the reservation and offer the same place to the next eligible waitlisted participant.
5. If less than two hours remain before the event starts, the host may confirm the earliest eligible waitlisted participant directly, atomically consuming the place.

Because offers reserve the specific place, two registrations can never be promoted into the same final place. Promote one place at a time in chronological freed-place order; if multiple places are free, each place may have at most one active offer to a distinct eligible waitlist registration. Expired offers are evaluated on load/actions and next eligible offers are created deterministically with timestamps. Every offer/accept/decline/expire/direct-confirm transition is timestamped and audited.

## 4. Guests

Hosts may register event guests without creating a permanent `Player` account. A guest record has:

- Stable guest ID.
- Display name (required).
- Optional contact information (phone/email).
- Explicit guest designation.
- Event participation history.

Guests may be attached to event participant records through a guest reference distinct from `playerId`; a participant is either a Player or a Guest, never both. Guests never automatically become permanent players, never receive official ratings, and never appear in rating-eligible match results without a separate approved rule. Registration/promotion capacity rules apply to guests the same way. Guest history must remain viewable after the event.

## 5. Attendance and participation history

Registration and attendance are **separate**:

- Confirmed/Waitlisted/Offered describe registration.
- Attendance states describe actual presence (e.g., not recorded, checked-in/present, late, withdrawn, no-show).
- A confirmed registration is not attendance or participation credit.
- A **no-show** receives no attendance or participation credit and is preserved in history with its status.
- Hosts can check in participants, mark late/no-show/withdrawn, and view event history/attendance.
- An event itself has no rating effect; attendance does not create rating rows.

Participant lifecycle supports registration/confirmation/waitlist, offer/promotion, attendance/check-in, late, withdrawal, and no-show. All transitions are timestamped and audited. Removing/cancelling a confirmed participant follows the promotion workflow above; cancelling a waitlisted/offered participant releases any offer. Event cancellation/completion preserves existing historical records and stops new registration/promotions unless the host explicitly manages attendance/notes under normal safeguards.

## 6. UX and validation requirements

- Show confirmed count vs capacity, waitlist order, active promotion offers and expiry countdown, guest labels, and attendance separately.
- Warn clearly before capacity reductions, cancellations, or removal affecting offers/confirmed participants.
- Empty states explain the next host action.
- Every mutation validates event status, capacity, participant references, uniqueness (no duplicate active registration for the same player/guest in one event), offer reservation/expiry, and cross-record integrity before persistence; failure rolls back/does not partially update.
- Invalid/schedule-conflicting records reject atomically with visible errors.
- Guests are visually identified and never imply a permanent player/rating account was created.

## 7. Current implementation gap (Stage 1)

At baseline `904aeb5`:

- Events CRUD, participation, check-in/attendance statuses, and event history exist.
- `Event` stores `capacity` but does not yet have registration opening/closing fields.
- `EventParticipant` references only `playerId` and carries one conflated status; there are no guest records/references, waitlist positions, promotion offers/expiry, sequential promotion, or enforced confirmed-only capacity accounting.
- Stage 2 must perform a versioned schema migration and implement all §18.4 rules above, with tests for capacity full/waitlist order, atomic two-hour offer promotion/expiry, capacity increase/decrease, direct confirmation within two hours, guest isolation, and attendance/no-show separation. Do not present capacity/waitlist as completed before then.

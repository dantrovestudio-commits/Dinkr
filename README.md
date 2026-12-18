# Dinkr.

A pickleball dashboard and live-session companion — track your rating and streaks, find runs, and score matches rally-by-rally with real pickleball rules handled for you.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

Production build: `npm run build` → `npm run preview`.

## Highlights

**Dashboard**
- Personal hero with rating, win rate, career record and weekly court time
- Next-session card with a live countdown, spots-left meter and tonight's rotation
- KPI cards with sparklines, quick actions, and two games streaming live
- Weekly activity chart (hover a day), recent matches, and a ladder preview

**Live session (game event)**
- Tap-to-score rally buttons for each team — plus keyboard scoring (`1` / `2`), undo (`U`), side-out (`S`), pause (`P`)
- Authentic scoring: only the serving team scores; receivers earn second serve, then side out. Full serve call (`9–7–1`), game/match-point detection, best-of-3 games, win-by-2
- Top-down court view where player tokens glide to their correct service positions and the server carries the ball
- Momentum bar, live win-probability model, match stats (rallies, longest rally, faults, shots), and an auto-logged referee feed
- Faults, rally-length stepper, timeouts, end-match-early, and an MVP summary modal
- Results sync to your dashboard: rating, win rate, streak and match history update (persisted in `localStorage`)

**Events & leaderboard**
- Filterable event cards with RSVP state, spots meters, and one-tap "start a session at this court"
- Podium + full ladder with form pills, trends, win %, and player search — your rank and gap update live

## Design

Ink-green and volt-lime courtside palette, Space Grotesk display type with JetBrains Mono scoring figures, glass pill navigation, mobile bottom bar with a center action button, and reduced-motion support. All icons are Lucide.

## Stack

Vite + React 19 + TypeScript, custom CSS design system (`src/index.css`), Lucide icons. No backend — state persists locally.

## Install on Android (PWA)

The built app is published at `https://dantrovestudio-commits.github.io/Dinkr/` by the GitHub Actions workflow in `.github/workflows/deploy.yml`.

1. Open that address in Chrome on the Android phone.
2. Menu (⋮) → **Install app** (or **Add to Home screen**).
3. Open Dinkr once while online, then it works in airplane mode.

## Your data

Everything stays on the device (browser storage). Use the **Backups** card on the dashboard to save or restore a JSON backup. Backup files are git-ignored and must never be committed.

## Matchmaking status

Dinkr's Open Play matchmaking is **not automatic yet**. The PRD (§7.6 and §18.2) requires owner approval of:

- maximum-games behavior (hard or soft),
- the waiting-time definition,
- priority weighting or lexicographic order,
- minimum rest, if any,
- tie-break order,
- manual override policy,
- singles-specific and mixed-format policy.

Until those rules are approved, Dinkr provides eligibility, court capacity, raw priority data and dry-run validation of host-supplied proposals only. No pairing algorithm, weights, coefficients or automatic queue regeneration are implemented.

## Rating status

The official club rating formula is **not approved yet**. The PRD (§9.6 and §18.1) requires the exact expected-outcome equation, margin factor, cap scope, doubles distribution, rounding and clamp rules, and worked examples before any rating is calculated.

Until then:

- ratings are stored values from host assessments only,
- the Ratings module shows the append-only ledger, classification and audit history read-only,
- parameter editing, match-derived rating application and rating replay are unavailable.

The ledger reports inconsistencies (for example a cached rating that differs from the surviving baseline) but never repairs them automatically.

# Architecture

Relocated verbatim from CLAUDE.md. Read when changing routes, data model, scoring, or UI flows (see AGENTS.md).

## Architecture

### Deployment
Four-stage CI/CD pipeline (`.github/workflows/deploy.yml`) triggered on push to master:
1. **Infrastructure** — CDK deploys/updates AWS resources, outputs S3 bucket + CloudFront distribution IDs for both sites
2. **Backend** — builds `dist/index.js`, zips it, calls `aws lambda update-function-code`
3. **Frontend** — Vite build of `frontend/`, sync to S3, CloudFront invalidation
4. **Admin** — Vite build of `admin/`, sync to admin S3 bucket, admin CloudFront invalidation

Two CloudFront distributions backed by the same API Gateway HTTP API:
- `golf.caseyhunter.net` — public site (S3 `golf-app-frontend-{account}`)
- `admin.golf.caseyhunter.net` — admin site (S3 `golf-admin-frontend-{account}`)

Both distributions have a `/api/*` behavior pointing at API Gateway, and `errorResponses` mapping 403 → 200/index.html for SPA deep links. S3 with OAC returns 403 (not 404) for missing objects — there is intentionally **no 404 rule** as it would intercept API Gateway JSON error bodies from the `/api/*` behavior.

### Backend: single Lambda, manual routing
`backend/src/index.ts` is the entire API. It splits `rawPath` into `segments[]` and pattern-matches on `[method, segments[0], segments[1], segments[2]]`. There is no framework — adding a new endpoint means adding an `if` branch to the router.

Route ordering matters: more-specific paths (`segments[2] === 'profile'`, `segments[2] === 'rounds'`) must come before catch-alls (`segments[1]` truthy). The `POST /tournaments` vs `POST /tournaments/:id/rounds` ambiguity is resolved with a `&& !segments[1]` guard.

Admin-only routes are wrapped in `adminOnly(() => handler())` which short-circuits with 401 if the JWT is absent or invalid.

### Backend: handlers + DynamoDB
Six tables (all PAY_PER_REQUEST, RemovalPolicy RETAIN):
- `golf-players` — `handicapIndex` + `handicapHistory[]` stored inline; updated on every score submission
- `golf-tournaments` — stores `playerIds[]`, `roundIds[]`, `payoutStructure[]`, `closestToPinFee?`, `longestDriveFee?`
- `golf-rounds` — stores `teeTimeGroups[]`, `holes[]`, `closestToPinContests[]`, `longestDriveWinnerId?` inline
- `golf-scores` — GSIs on both `roundId` and `playerId`; includes `holeScores[]`, `adjustments[]`, `handicapDifferential`
- `golf-courses` — cached GHIN course data (not cleared with other data resets)
- `golf-draft-scorecards` — GSI on `roundId`; stores group scorecards during public group entry; status lifecycle: `draft` → `submitted` → `confirmed`. ID is `${roundId}#${groupNumber}` and every lookup is a `getItem` by that ID. Older rows may still carry a legacy `pin` field.

`updateRound` spreads the request body onto the existing record, so any field sent is automatically persisted — no explicit field handling needed for new round properties.

`scanTable` and `queryIndex` both paginate via `LastEvaluatedKey` loop to handle tables larger than one DynamoDB page.

Submitting the first score auto-transitions a round from `scheduled` → `in_progress`. Completing the last round auto-transitions the tournament to `completed`. Reopening a completed round sets it back to `in_progress` and reopens the tournament if it was `completed`.

Score submission is idempotent: re-submitting for the same player+round reuses the existing score's `id` and `createdAt`, so DynamoDB `putItem` overwrites rather than appending. The old score is excluded when recalculating the handicap differential list to avoid double-counting.

Deleting a tournament cascades: queries all rounds by `tournamentId`, then all scores by `roundId`, deletes scores → rounds → tournament.

### GHIN integration
`backend/src/handlers/courses.ts` uses `@spicygolf/ghin` (USGA GHIN API) for course search and hole data. The client is cached as a module-level variable and reset to `null` on auth failure to force re-initialization. Credentials come from SSM SecureStrings (`/golf-app/ghin-username`, `/golf-app/ghin-password`). The Lambda IAM role has explicit `ssm:GetParameter` and `kms:Decrypt` permissions for these paths.

GHIN response shape for holes: `TeeSets[].Holes[{ Number, Par, Allocation (stroke index), Length }]`.

The GHIN client singleton lives in `backend/src/lib/ghinClient.ts` (`getGhinClient` / `resetGhinClient`), shared by courses and golfer lookup.

`@spicygolf/ghin` ≥ 0.12 returns neverthrow `Result`s instead of throwing — wrap every call in `unwrap(...)` from `ghinClient.ts`, which returns the value or throws the `GhinError`. A call that isn't unwrapped "succeeds" with an object whose fields are all undefined. `courses.search` returns `{ courses, invalid }`; `invalid` holds courses that failed the library's validation. Version 0.11 failed every course search after GHIN dropped `Address1`/`Address2` from its responses.

**Golfer lookup** (`backend/src/handlers/ghin.ts`, admin-only):
- `GET /ghin/golfers?q=&state=` — `q` all digits → `golfers.getOne(ghin)`; otherwise a name ("First Last", "Last, First", or "Last"). Uses `golfers.globalSearch` with `country: 'USA'` because `golfers.search` returns 400 for name searches without a state. `state` is an optional 2-letter code ("NC", not "US-NC"). Results come back one row per club affiliation and are deduped by GHIN number; response is `{ golfers: GhinGolfer[], truncated }`.
- `POST /players/:id/ghin-refresh` — pulls the official Handicap Index for a linked player and stores `handicapIndex`, `ghinHandicapIndex`, `ghinSyncedAt`.
- Players carry optional `ghinNumber`. `createPlayer` with a `ghinNumber` already on the roster returns the existing player instead of creating a duplicate.

Testing locally from Git Bash: set `MSYS_NO_PATHCONV=1` or the SSM param names (`/golf-app/...`) get rewritten into Windows paths and SSM returns `ParameterNotFound`.

### Handicap system
`backend/src/lib/handicap.ts` implements USGA World Handicap System:
- `calcDifferential` — `(adjustedGross − courseRating) × 113 / slope`, rounded to 1 decimal
- `calcHandicapIndex` — uses best N differentials from last 20 rounds (count-based table: 1 round → lowest 1 with −2 adj, up to 20+ → best 8 of last 20 × 0.96)
- `calcCourseHandicap` — `handicapIndex × (slope / 113) + (courseRating − par)`, rounded
- `applyESC` — per-hole stroke cap by course handicap bracket (≤9 → double bogey, 10–19 → 7, 20–29 → 8, 30–39 → 9, 40+ → 10). ESC only affects the handicap differential (stored as `HoleScore.adjustedScore`); `strokes`, `grossTotal`, and `netTotal` are the actual strokes played.
- `strokesOnHole` / `computeHoleScores` — allocates handicap strokes by stroke index, including 2+ strokes per hole for course handicaps over 18 and negative strokes for plus handicaps (`HoleScore.strokesReceived`)

Player `handicapIndex` defaults to `0.0` at creation if not supplied. For players **without** a `ghinNumber` it is automatically recalculated and overwritten after every scored round. GHIN-linked players keep their official index (refreshed via GHIN); the local calculation is still recorded in `handicapHistory`. The starting value is not separately stored; the `handicapHistory[]` array shows the progression from round 1 onward.

### Scoring formats and cup standings
`shared/src/formats.ts` is the single scoring engine, used by the backend results endpoint, public `TournamentView`/`TournamentResults`, and admin `RoundScoring`/`TeamsEditor`. Don't re-implement ranking logic in pages.

- **Per-round format**: `Round.format` is `'stroke_play'` (default) | `'stableford'` | `'best_ball'`. Stableford = net (or gross per `tournament.isNet`) points per hole, `max(0, 2 + par − strokes)`, highest wins. Best ball = `Round.teams[]` (`{ name?, playerIds[] }`), team hole score is the lower member score, lowest team total wins. A best-ball round with no teams falls back to individual stroke play with a warning. There is no tournament-level format: `Tournament.format` is legacy (optional, no longer set or read). Display labels are derived from the rounds with `tournamentFormatLabel(rounds, standingsMode)` (e.g. "Stableford", "Mixed formats", "Cup · 4 formats"); the public Home page fetches each listed tournament's rounds to show it.
- **Standings mode**: `Tournament.standingsMode` is `'cumulative'` (default: sum net/gross) or `'points'` (cup). In points mode each round ranks players by its own format and awards `Tournament.pointsTable` (default N…1). Tied players split the points of the positions they occupy; team partners share their team's positions (2v2 → winners 3.5 each, losers 1.5 with default 4/3/2/1). `Round.pointsMultiplier` scales a round (e.g. 2× for a championship round). Total ties are broken by the most recent round, then cumulative net.
- `computeRoundResult(round, scores, { useNet, pointsTable })` → per-round standings + `pointsByPlayer`; `computeCupStandings(rounds, scoresByRound, opts)` → overall cup table. The backend results endpoint passes completed non-practice rounds only; the public live view passes all non-practice rounds.
- `teamsFromStandings(orderedIds)` pairs 1st with last, 2nd with second-to-last (4 players → 1&4 vs 2&3). The admin **TeamsEditor** (`admin/src/components/TeamsEditor.tsx`, shown in a best-ball round's Pairings panel) has a "Set from standings" button that computes standings from earlier rounds.
- Score entry is format-agnostic: everyone still enters individual hole scores via group or admin entry; formats are applied only when ranking.
- Public cup table component: `frontend/src/components/CupStandingsCard.tsx`.

### Side contests (CTP / LD)
Tournaments have `hasClosestToPin` / `hasLongestDrive` boolean flags and optional `closestToPinFee` / `longestDriveFee` per-player ante amounts. LD is one hole per round (`longestDriveHole`). CTP can be several holes per round: `Round.closestToPinContests: { hole, winnerId? }[]`, picked in the round form from the course's par 3s (free-text hole list when there's no hole data). Always read CTP via `ctpContests(round)` in `shared/src/formats.ts` — it falls back to the legacy single `closestToPinHole` / `closestToPinWinnerId` fields on older rounds. The CTP pot is split evenly across all CTP holes in non-practice rounds (`CtpResult.amount`). Winners are selected on the RoundScoring admin page via dropdowns that **auto-save immediately on change** (calls `roundsApi.update` directly; no need to complete the round first). `closestToPinWinnerId` / `longestDriveWinnerId` are stored on the round. Prize pots (`fee × playerCount`) are shown on the public tournament view and results page.

### Tee time groups
Rounds store `startFormat?: 'sequential' | 'shotgun'` and `teeTimeGroups?: TeeTimeGroup[]` inline. Groups are managed from the TournamentSetup admin page (accordion panel per round). Each group has `groupNumber`, `teeTime` (display string e.g. "8:00 AM"), `playerIds[]`, and optional `startingHole` for shotgun starts. (`pin` is a legacy field — no longer generated or read.) The public tournament view shows the tee sheet above the scores table when groups exist.

### Public group scoring
There are no PINs: anyone can score any group, and admin confirmation is the safeguard. Public mobile scoring flow: `/score` (ScoreHub, rounds sorted by date) → tap a group → `/score/:roundId/:groupNumber` (ScoreEntry) for hole-by-hole entry. `/tournament/:id/score` is a tournament-scoped alias for ScoreHub.

Backend flow: `GET /score/rounds` lists active rounds and groups → `GET /score/group?roundId=&group=` returns round+group+players+draft → `PUT /score/draft` (`{ roundId, groupNumber, holeNumber, scores }`) saves one hole at a time → `POST /score/submit` (`{ roundId, groupNumber }`) validates all holes are present for every group player and marks draft `submitted` → admin confirms via `POST /rounds/:id/drafts/:group/confirm` which calls `submitScore` for each player and marks draft `confirmed`.

`POST /score/submit` accepts `allowIncomplete: true` (sent only after the scorekeeper ticks the acknowledgement on the review screen); the admin sees the missing holes flagged and fixes them before confirming. `GET /score/rounds` groups carry `playerNames` for display.

`GET /rounds/:id/provisional` (public, read-only) returns `ProvisionalScore[]` built from `draft`/`submitted` drafts (names, hole scores scored like confirmed ones, totals; no draft ids, PINs or handicap indexes). The public leaderboard merges these under confirmed scores (confirmed always wins) and marks such rows "unconfirmed".

`confirmDraft` is idempotent: a `confirmed` draft returns immediately without re-running score or handicap calculations.

`ScoreEntry.tsx` persists hole scores to localStorage (`golf_draft_${roundId}_${groupNumber}`) as an offline fallback; server draft and local draft are merged on load (local takes precedence). Both `ScoreHub` and `ScoreEntry` are rendered outside the `Layout` wrapper — they are full-screen mobile pages with their own sticky header.

Draft status lifecycle gates the mobile UI: `draft`/`submitted` → entry/review allowed; `confirmed` → shows a locked "Scores Confirmed" screen, no further edits possible.

`ScoreHub` fetches confirmed scores (`GET /rounds/:id/scores`) for each active round in parallel. Groups where all players have confirmed scores replace the group button with a compact Out/In/Tot scorecard. `ScoreEntry` shows a running Out/In/Tot summary table (per player, above the nav buttons) once any hole has been entered.

After admin manually edits a player's score on the RoundScoring page, the local `drafts` state is patched with the new hole values so the "Scorecard Submissions" table reflects the correction immediately (without a full reload).

### Frontend: routing and pages
Public site (`frontend/`) routes (no auth):
- `/` — active/upcoming tournaments
- `/history` — completed and archived tournaments
- `/tournament/:id` — live tournament view with leaderboard, tee sheet, and round scores
- `/tournament/:id/results` — final results with payouts
- `/players` — alphabetical player list
- `/players/:id` — player profile: handicap trend chart, stats, round history

Admin site (`admin/`) routes (JWT required, all at root — no `/admin` prefix):
- `/` — dashboard with stat cards linking to filtered tournament lists
- `/login` — admin login page
- `/tournaments` — tournament list with status filter tabs
- `/tournaments/:id` — tournament setup (next-action card + collapsible accordion sections)
- `/rounds/:id/scoring` — horizontal scorecard entry + live leaderboard
- `/players` — global player roster (edit, delete, link GHIN #, refresh from GHIN, handicap history). There is intentionally **no "Add player" here** — players are only added from a tournament's player picker.

`AdminLayout` wraps all admin pages and verifies the JWT on mount. `Layout` wraps public pages. The public site's "Admin" nav link is a cross-origin `<a href="https://admin.golf.caseyhunter.net">`.

### Shared API client and utilities
`shared/src/client.ts` is the single source of truth for all types and API calls. Both `frontend/` and `admin/` import it as `@shared/client` via Vite path alias. Types here must stay in sync with `backend/src/types/index.ts`. Key exported types: `Player`, `Tournament`, `Round`, `Score`, `Course`, `TournamentResults`, `PlayerProfile`.

The client exports `setUnauthorizedHandler(fn)` for configuring 401 behavior per-app. Admin app uses the default (`window.location.href = '/login'`). Public app registers a no-redirect handler in `frontend/src/main.tsx`.

### Key utilities
- `shared/src/dates.ts` — `parseLocalDate(dateStr)` parses `YYYY-MM-DD` as local midnight (not UTC) to prevent off-by-one-day display bugs. Import as `@shared/dates`. Use everywhere dates are displayed.
- `admin/src/lib/eventState.ts` — pure `computeEventState(tournament, rounds, drafts)` function that returns an `EventStateInfo` object (`key`, `label`, `description`, `cta`, `ctaTarget`, `urgent`). Evaluated in priority order: `completed` → `pending-confirmation` → `ready-to-complete` → `validate-leaderboard` → `scoring-open` → `ready` → `needs-players` → `incomplete`. Used by `TournamentSetup.tsx` via `useMemo`.
- `frontend/src/components/ErrorBoundary.tsx` and `admin/src/components/ErrorBoundary.tsx` — class component wrapping each app; shows a reload prompt on render errors.
- `frontend/src/components/StatusBadge.tsx` and `admin/src/components/StatusBadge.tsx` — colored badge for tournament/round status values (each app has its own copy using its own color tokens).

### Player profile endpoint
`GET /players/:id/profile` (public) returns `{ player, roundScores[] }`. It batch-fetches all scores via `player-index` GSI, then batch-fetches the associated rounds and tournaments via `Promise.all` to enrich each score with `courseName`, `tournamentName`, `date`, and `par`. The frontend renders a handicap trend SVG chart (inline, no chart library), a round history table, and a section showing upcoming/active tournaments the player is enrolled in (fetched client-side from `tournamentsApi.list()`).

### Public tournament view
`frontend/src/pages/TournamentView.tsx` ranks through `computeRoundResult` / `computeCupStandings`. The leaderboard (`components/LiveLeaderboard.tsx`, model in `components/leaderboardModel.ts`):
- Columns Pos, Player, To Par (Points for all-stableford events), Thru ("F" when finished), Net/Gross, Projected $. Ranks by cumulative strokes to par, never raw totals; ties show "T-n" and split projected payouts.
- Merges provisional (draft/submitted) scores under confirmed ones; unconfirmed rows are italic with a text label.
- Polls every 30s, pauses when the tab is hidden, shows "Updated Ns ago" and a Refresh button.
- "Find me": viewer's player id in localStorage `golf_me` (shared with ScoreHub/ScoreEntry), followed players in `golf_follow`.
- Prize Breakdown collapses once any score exists.
- Cumulative ranking for multi-round non-cup events is aggregated from per-round engine results in `leaderboardModel.ts` (the engine has no cumulative function).

Round cards (expanded view):
- CTP/LD hole number and winner name surface in the **collapsed** card header, not just when expanded
- Each player row is clickable — expands an inline hole-by-hole scorecard (`HoleScorecard` component at bottom of file) with eagle/birdie/par color coding
- Player name links to their profile page; HCP index change (e.g. `→ 14.2 (-0.8)`) shown inline next to the name for completed rounds
- The `HoleScorecard` component is a local function at the bottom of `TournamentView.tsx` (no separate file)

### Score entry UI
`admin/src/pages/RoundScoring.tsx` renders a horizontal golf scorecard: holes 1–9 across the top, OUT subtotal, holes 10–18, IN subtotal, TOT. Par and HCP (stroke index) rows are read-only when course data was loaded from GHIN, editable otherwise. Score cells are color-coded by +/- par (yellow = eagle+, red = birdie, green = par). The sticky left column keeps row labels visible while scrolling on small screens.

The score summary bar below the scorecard shows **Out · In · Gross · to-par** in real time as holes are filled in.

The player picker reorganizes into tee time groups when `round.teeTimeGroups` is populated — shows group header (time + hole for shotgun) with players listed under each. Attempting to complete a round with missing scores shows a `window.confirm` listing how many players are unscored.

The "Scorecard Submissions" panel (shown when drafts exist) displays submitted group scorecards with Out/In/Tot columns. When admin manually edits a player's score, the panel updates immediately via local state patch rather than waiting for a server refetch.

### Public score entry UX
`ScoreEntry.tsx` uses `components/ScoreStepper.tsx` (− / + plus Par−1…Par+2 quick buttons; first tap sets par), stroke dots from `components/ScoreStrokes.ts` (a local copy of the strokes-received logic in `backend/src/lib/handicap.ts`; keep in sync), a header save-status chip (Saved / Saving / Offline / Retry; failed holes retried on hole change, `online`, tap), tap-to-jump missing holes on review, and a post-submit screen that polls until Confirmed. `golf_me` (player id) and `golf_last_group` (`{roundId, groupNumber}`) pin "Your group" in ScoreHub.

### Admin command center and tee sheet
- Dashboard (`admin/src/pages/Dashboard.tsx`) leads with "Needs you now": per-tournament `computeEventState` rows (`AttentionRow`) with `eventStateLink`, and `RoundProgressStrip` for active rounds.
- `admin/src/lib/draftFlags.ts` `flagDraft` flags submitted cards (hole ≥ 10, missing hole, gross >15 from expected; expected = par + rounded index). "Confirm all submitted" (RoundScoring and TournamentSetup panels) skips flagged cards.
- `TeeSheetEditor.tsx`: auto-fill (size, first tee time, interval; as listed / random / handicap-balanced snake; shotgun hole assignment), tap-to-swap, dirty indicator with `beforeunload` guard.
- `ShareCard.tsx` (upcoming/active events): copy leaderboard and scoring links plus a QR (`lib/qr.ts`, self-contained, byte mode, ECC M, versions 1–10). Public origin from `lib/publicUrl.ts` (`VITE_PUBLIC_URL` override).
- Incomplete-round and destructive confirmations are inline banners, not `window.confirm`.

### Adding players: PlayerPicker
`admin/src/components/PlayerPicker.tsx` is the only way to add players, used both on the create-tournament screen and in the existing tournament's Players accordion. It shows the selected players (with GHIN badge, per-player and bulk "Update from GHIN", optional `renderActions` for the WD toggle), roster chips for one-tap re-adds, a GHIN search (name or GHIN #, optional state), and a manual-entry fallback that auto-opens when GHIN has no match or errors. It never uses its own `<form>` because it can sit inside the create-tournament form; Enter is handled via `data-role` on inputs. On an existing tournament, adds/removes persist `playerIds` immediately; on create they're held until "Create Tournament". Adding an existing GHIN-linked roster player triggers a background handicap refresh.

### Tournament setup: next-action-focused layout
`TournamentSetup.tsx` leads with a **NextActionCard** — a prominent banner computed via `computeEventState` (`admin/src/lib/eventState.ts`) from the already-fetched tournament, rounds, and drafts. The card shows the current state label, a one-sentence description, and a primary CTA button. Urgent states (`pending-confirmation`) render with an amber border.

Below the card, three **AccordionSection** components replace the old tab bar: Event Details, Players (with player count badge), and Rounds & Tee Sheets (with round count badge). On load, the section relevant to the current event state auto-opens; all sections can be open simultaneously.

A **ScoreConfirmationPanel** appears between the NextActionCard and the accordions whenever any drafts have `status === 'submitted'` or `'confirmed'`. Drafts are fetched in parallel for all rounds (`scoringApi.getDrafts(roundId)`) on initial load. Confirming a draft re-fetches all drafts and updates `eventState` via `useMemo`. This panel mirrors the one in `RoundScoring.tsx` — the admin can confirm from either page.

The "Mark event complete" CTA (shown in `ready-to-complete` state) calls `tournamentsApi.update(id, { status: 'completed' })` directly and updates local `tournament` state. Adding a player through the PlayerPicker also updates `tournament.playerIds` in local state so `eventState` recomputes correctly without a reload.

### Styling conventions
Tailwind CSS with the **CH Tournaments** brand palette. Custom `ep-*` color tokens are defined in both `frontend/tailwind.config.js` and `admin/tailwind.config.js`:

| Token | Hex | Role |
|---|---|---|
| `ep-cream` | `#F5F0E8` | Page background — never pure white |
| `ep-green` | `#004C54` | Primary text, headings, dark surfaces (Midnight Green) |
| `ep-orange` | `#D4691C` | CTAs, links, highlights, accents (Community Orange) |
| `ep-deep` | `#002B30` | Footer, dark nav, overlays (Deep Green) |
| `ep-silver` | `#B8B5AF` | Borders, dividers; text only on dark surfaces (Stadium Silver) |
| `ep-muted` | `#6B675F` | Secondary text/captions on cream/sand — text-weight Stadium Silver (≥4.5:1) |
| `ep-sand` | `#EDE6DA` | Cards, callout boxes, alternating sections |

**Typography:** Two fonts only — `font-heading` → Outfit (headings, ExtraBold), `font-sans` → DM Sans (body). The brand wordmark is "CH TOURNAMENTS" in Outfit ExtraBold, all caps, `tracking-[0.04em]`.

**Readability:** use `text-ep-muted` (not `text-ep-silver`) for secondary text on light surfaces; don't fade `text-ep-green` below `/80` on light surfaces; keep text ≥12px (`text-xs`).

**Never use** the legacy `sage-*`, `stone-*`, or `sand-[0-9]*` Tailwind classes — those tokens still exist in the config but are off-brand.

Shared utility classes (`btn-primary`, `btn-secondary`, `btn-gold`, `card`, `badge-*`, `label`, `input`, `page-header`, `section-title`) are defined in `frontend/src/index.css` and `admin/src/index.css` — use these rather than raw Tailwind for consistency. Both CSS files use `ep-*` tokens exclusively.

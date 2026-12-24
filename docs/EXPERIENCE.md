# Experience Spec

UX contract for the admin and player experiences. Companion to `docs/ARCHITECTURE.md` (data, routes) and `ch-tournaments-branding-guidelines.md` (visuals). Follow `AGENTS.md` conventions: `ep-*` tokens, shared classes, `computeRoundResult` for ranking, `ctpContests(round)`, `parseLocalDate`.

## Personas

- **Organizer (admin)**: runs the event from a laptop before, and from a phone on event day. Needs to know what to do next and to clear confirmations fast.
- **Scorekeeper (player)**: one person per group, on a phone, in sun, with spotty signal, tired. Needs fast entry and reassurance that scores are saved.
- **Spectator / player**: follows the event on a phone. Needs to find themselves, see who is winning, and trust the numbers.

## Principles

1. Surface the one thing that needs doing next.
2. Never lose a score; always show whether it is saved.
3. Show provisional data as provisional, not hide it.
4. Replace `alert()` / `window.confirm()` with inline, specific messages.
5. Tap targets ≥ 44px on mobile. Never rely on color alone (use label, shape, or text).

---

## Epic P1: Live leaderboard (public)

Owner files: `frontend/src/pages/TournamentView.tsx`, `frontend/src/components/*` (new), `shared/src/client.ts`, `backend/src/index.ts`, `backend/src/types/index.ts`, `backend/src/handlers/*`.

- **P1.1 Use the shared engine.** Rank stroke play, stableford and best ball through `computeRoundResult`, and cup mode through `computeCupStandings`. Remove the hand-rolled totals/sorting in `TournamentView`.
- **P1.2 Provisional scores.** Add a public read endpoint returning in-progress (`draft` and `submitted`) hole scores per round. The leaderboard merges them with confirmed scores. Rows containing any unconfirmed data show a subtle "unconfirmed" marker (text label plus italic, not color alone). Confirmed scores always win over drafts.
- **P1.3 To par and Thru.** Columns: Pos, Player, To Par (or points for stableford), Thru (holes completed, "F" when finished), Total. Net/gross per tournament setting. Never rank a partial round by raw total; rank by to-par.
- **P1.4 Ties.** Show "T2" for tied positions. Do not invent tie-breaks except where payouts require them, and then label them.
- **P1.5 Find me.** Highlight the viewer's own row. Remember the viewer's player in localStorage (shared key `golf_me`, a player id) and offer "That's me" on each row's overflow or a "Find me" picker at the top. Optional star to follow other players, stored locally and pinned to top.
- **P1.6 Freshness.** Keep the 30s poll. Show "Updated 12s ago" and a manual refresh button. Pause polling when the tab is hidden.
- **P1.7 Cleanup.** Collapse Prize Breakdown by default once any score exists. Rank-movement arrows get an accessible label ("up 2"). Birdie / eagle in scorecards get a shape or text cue in addition to color.

Acceptance: a Stableford round ranks by points; a group with only drafts appears as unconfirmed with correct Thru; ties display as T-n; page works with zero scores.

## Epic P2: Score entry (public, mobile)

Owner files: `frontend/src/pages/ScoreEntry.tsx`, `frontend/src/pages/ScoreHub.tsx`, `frontend/src/components/*` (new, prefix `Score`). Does not touch shared/backend.

- **P2.1 Stepper entry.** Replace the number input with a per-player control: large − / + buttons around the value (min 44px), and a quick row of buttons for Par−1, Par, Par+1, Par+2 where one tap sets the score. First tap on an empty hole defaults to par. Keep the badge (Birdie / Par / +N) with text.
- **P2.2 Advance.** When every player has a score for the hole, the primary button reads "Next hole" and is visually emphasized. No auto-advance without a tap.
- **P2.3 Stroke dots.** Show a dot (●) per handicap stroke the player receives on the hole, computed with the existing handicap helpers, not re-implemented. Fall back to nothing when course handicap data is unavailable.
- **P2.4 Save status.** A visible status chip in the header: "Saved", "Saving…", "Offline, will sync", "Retry". Failed server sync is retried on the next hole change, on reconnect (`online` event), and via a Retry tap. Local draft stays the source of truth.
- **P2.5 Submit.** Replace `alert()` with an inline error and retry. Review screen: missing holes listed with a tap-to-jump link to that hole. Allow "Submit with missing holes" only after an explicit inline acknowledgement.
- **P2.6 After submit.** Screen shows status "Waiting for organizer to confirm" that polls and flips to "Confirmed", plus buttons "View leaderboard" (`/tournament/:id`) and "Back to scoring". If the tournament id is not available from the group info, link to `/`.
- **P2.7 Which group am I?** In ScoreHub remember the last scored group and a chosen player (localStorage `golf_me`, same key as P1.5). Pin "Your group" at the top of its round. On entry show "Group 3: Alex, Sam, Jo, Pat" under the course name so a wrong-group mistake is obvious.
- **P2.8 Targets.** Hole dots grow to 44px tap area (can scroll horizontally in one row instead of wrapping). Header back button 44px.

Acceptance: entering a hole for four players at par takes ≤ 4 taps plus Next; airplane mode shows "Offline, will sync" and recovers on reconnect with no lost scores.

## Epic A1: Organizer command center (admin)

Owner files: `admin/src/pages/Dashboard.tsx`, `admin/src/pages/RoundScoring.tsx`, `admin/src/components/HelpModal.tsx`, `admin/src/components/*` (new, prefix `Round` / `Attention`), `admin/src/lib/eventState.ts`.

- **A1.1 "Needs you now" dashboard.** Replace the four stat tiles and the two quick-action cards. Top section lists tournaments that need attention, ordered urgent first, each row: name, `computeEventState` label, one sentence, one primary button linking to the right place. Below it: Upcoming and Recent, then small counts. "New Tournament" stays as a primary button in the header. Empty state: "You're all caught up".
- **A1.2 Round progress strip.** Component showing per group: not started / holes entered of 18 / submitted / confirmed. Use it on the dashboard rows for active rounds and at the top of RoundScoring.
- **A1.3 Confirm all.** In the RoundScoring submissions panel add "Confirm all submitted". Run each confirmation in sequence, report successes and failures inline. Any card with a flag (hole score ≥ 10, missing hole, gross total more than 15 strokes from the player's expected gross for their handicap) shows a warning chip and is excluded from "Confirm all" unless the admin opens and confirms it individually.
- **A1.4 Inline messages.** Replace `window.confirm` for incomplete rounds with an inline dialog listing the unscored players by name and "Complete anyway" / "Go back".
- **A1.5 Help text.** Fix `AdminHelp`: players are added via the tournament's Players section (GHIN search), not a Players-page "Add Player"; remove Match Play and any PIN mention; match actual formats (stroke play, stableford, best ball, cup points). The Dashboard must not offer "Add Player".

## Epic A2: Setup, tee sheet and sharing (admin)

Owner files: `admin/src/pages/TournamentSetup.tsx`, `admin/src/components/TeamsEditor.tsx`, `admin/src/components/*` (new, prefix `TeeSheet` / `Share`).

- **A2.1 Auto-fill tee sheet.** In a round's tee sheet panel: "Auto-fill groups" with group size (default 4), first tee time, interval minutes (default 10), and for shotgun a starting-hole assignment. Order options: as listed, random, balanced by handicap (snake draft by handicap index). Result fills the editable pairings; nothing saves until "Save Tee Sheet". Existing manual editing stays.
- **A2.2 Swap.** Tap a player in a group, then tap another player or an unassigned chip to swap or move them. Keep existing chips behavior.
- **A2.3 Unsaved changes.** Show an "Unsaved changes" indicator on the tee sheet and a `beforeunload` guard while dirty.
- **A2.4 Share panel.** Once the tournament is published/active, the next-action card area shows "Share": copy buttons for the public leaderboard URL (`/tournament/:id` on the public origin) and the scoring link (`/tournament/:id/score`), each with "Copied" feedback, plus a QR code for the scoring link. Derive the public origin from a constant (`https://golf.caseyhunter.net`) defined once, overridable by `import.meta.env.VITE_PUBLIC_URL`. QR rendering must not add a heavy dependency: generate it with a small self-contained QR encoder component, or if that is not practical, omit the QR and say so.
- **A2.5 Confirm all.** Add "Confirm all submitted" to the `ScoreConfirmationPanel` in TournamentSetup, with the same flag rules as A1.3 (share the flag logic via a helper in `admin/src/lib/draftFlags.ts`, created by whichever agent gets there first; check for it before creating).
- **A2.6 Inline messages.** Replace any `alert()` / `window.confirm()` in TournamentSetup with inline messages where practical.

---

## Out of scope

Real-time websockets, authentication for scorers, new scoring formats, redesigning the brand.

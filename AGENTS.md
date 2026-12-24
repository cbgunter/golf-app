<!-- Verified 2026-12-24 against 0a93d5a. -->

# golf-app (CH Tournaments)

Golf tournament manager. `frontend/` (public site) and `admin/` (admin site) are React + Vite + Tailwind; `backend/` is a single Lambda API over DynamoDB; `infrastructure/` is AWS CDK; `shared/` holds code both sites use. Data model, routes, scoring and UI flows: `docs/ARCHITECTURE.md`. Backlog: `BACKLOG.md`.

## Policy

- A push to `master` or `main` deploys to production (infrastructure, Lambda, both sites) via `.github/workflows/deploy.yml`. Pushing straight to master is accepted here; typecheck every touched workspace first.
- DynamoDB tables are RemovalPolicy RETAIN. `golf-courses` is cached GHIN data: leave it alone in data resets.

## Where things are

- Routes, data model, scoring formats, cup standings, score-entry and setup UI: `docs/ARCHITECTURE.md`.
- Colors, typography, logo, copy, any UI styling: `ch-tournaments-branding-guidelines.md`.
- Ranking and scoring formats: `shared/src/formats.ts` (single engine).
- API types and calls: `shared/src/client.ts`. Backend router: `backend/src/index.ts`.
- GHIN client: `backend/src/lib/ghinClient.ts`. Players are added only via `admin/src/components/PlayerPicker.tsx`.

## Running and verifying

- No automated tests. Verify with `npm run typecheck` in each touched workspace (`backend`, `frontend`, `admin`); CI runs only the builds.
- `shared/src/` has no build or package. After editing it, typecheck all three workspaces.
- Dev: `npm run dev` in `backend` (:3001), `frontend` (:5173), `admin` (:5174); both Vite apps proxy `/api` to :3001.
- `infrastructure`: `npm run synth` validates CDK changes without deploying.
- Git Bash: set `MSYS_NO_PATHCONV=1` before calling AWS with `/golf-app/...` SSM names, or they are rewritten into Windows paths.

## Conventions that differ from defaults

- New endpoint = new `if` branch in `backend/src/index.ts`. Put specific paths before catch-alls, guard `POST /tournaments` with `&& !segments[1]`, and wrap admin routes in `adminOnly(...)`.
- Edit types in `shared/src/client.ts` and `backend/src/types/index.ts` together; they must match.
- Keep `shared/src/formats.ts` import-free: Lambda (esbuild) and Vite both bundle it.
- Rank and score through `computeRoundResult` / `computeCupStandings` in `formats.ts`; do not re-implement ranking in a page.
- Read CTP via `ctpContests(round)`, never the legacy `closestToPinHole` / `closestToPinWinnerId`.
- Wrap every `@spicygolf/ghin` call in `unwrap(...)` from `ghinClient.ts`; an un-unwrapped call "succeeds" with all-undefined fields.
- Parse `YYYY-MM-DD` with `parseLocalDate` from `@shared/dates`, not `new Date(str)` (off-by-one-day in UTC).
- Public group scoring has no PINs; ignore legacy `pin` fields. Admin confirmation is the safeguard.
- The admin Players page has no "Add player" by design.
- No 404 → `index.html` CloudFront rule: it would swallow API Gateway JSON errors on `/api/*`.
- Style with `ep-*` tokens and the shared classes (`btn-primary`, `card`, `badge-*`, `input`); never `sage-*`, `stone-*`, or `sand-[0-9]*`. Page background is `ep-cream`, never white; secondary text on light surfaces is `text-ep-muted`; keep text ≥ `text-xs`.

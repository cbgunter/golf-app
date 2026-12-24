// Small frontend helpers for hand-held score entry: handicap strokes per hole
// and the shared "who am I / last group" localStorage keys.
// Mirrors backend/src/lib/handicap.ts (backend-only, not importable here).

export const ME_KEY = 'golf_me';
export const LAST_GROUP_KEY = 'golf_last_group';

export function getMe(): string | null {
  try { return localStorage.getItem(ME_KEY) || null; } catch { return null; }
}

export function setMe(playerId: string) {
  try { localStorage.setItem(ME_KEY, playerId); } catch {}
}

export interface LastGroup { roundId: string; groupNumber: number }

export function getLastGroup(): LastGroup | null {
  try {
    const raw = localStorage.getItem(LAST_GROUP_KEY);
    return raw ? (JSON.parse(raw) as LastGroup) : null;
  } catch { return null; }
}

export function setLastGroup(g: LastGroup) {
  try { localStorage.setItem(LAST_GROUP_KEY, JSON.stringify(g)); } catch {}
}

/** Course handicap = Index × (Slope / 113) + (Rating − Par). Null when data is missing. */
export function courseHandicapFor(
  handicapIndex: number | null | undefined,
  slope: number | undefined,
  rating: number | undefined,
  par: number | undefined,
): number | null {
  if (handicapIndex == null || !Number.isFinite(handicapIndex)) return null;
  if (!slope || !rating || !par) return null;
  return Math.round(handicapIndex * (slope / 113) + (rating - par));
}

/** Handicap strokes received on a hole (0 for plus handicaps; dots only show strokes received). */
export function strokesReceived(holeStrokeIndex: number, courseHandicap: number | null): number {
  if (courseHandicap == null || courseHandicap <= 0) return 0;
  return Math.floor(courseHandicap / 18) + (holeStrokeIndex <= courseHandicap % 18 ? 1 : 0);
}

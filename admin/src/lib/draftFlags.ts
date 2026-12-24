import type { DraftScorecard, Player } from '@shared/client';

export interface FlagHole {
  number: number;
  par: number;
}

/** Strokes beyond which a gross total is considered suspicious vs. expectation. */
export const GROSS_TOLERANCE = 15;

/**
 * Human-readable reasons a draft scorecard needs a manual look before confirming.
 * Pure. `players` are the players in the draft's group; `holes` are the round's
 * holes (pass [] if unknown — 18 holes with par 4 are assumed).
 * Expected gross = course par + the player's handicap index (rounded); slope is
 * not available here, so this is a deliberately loose approximation.
 */
export function flagDraft(
  draft: DraftScorecard,
  players: Pick<Player, 'id' | 'name' | 'handicapIndex'>[],
  holes: FlagHole[]
): string[] {
  const holeList: FlagHole[] = holes.length
    ? holes
    : Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4 }));
  const totalPar = holeList.reduce((s, h) => s + h.par, 0);
  const reasons: string[] = [];

  for (const p of players) {
    const scores = draft.holes[p.id] ?? {};
    const missing = holeList.filter(h => !(Number(scores[String(h.number)]) > 0)).map(h => h.number);
    if (missing.length > 0) {
      reasons.push(`${p.name}: missing hole${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`);
    }
    for (const h of holeList) {
      const s = Number(scores[String(h.number)]);
      if (s >= 10) reasons.push(`${p.name}: ${s} on hole ${h.number}`);
    }
    if (missing.length === 0) {
      const gross = holeList.reduce((sum, h) => sum + Number(scores[String(h.number)] || 0), 0);
      const expected = totalPar + Math.round(p.handicapIndex);
      if (Math.abs(gross - expected) > GROSS_TOLERANCE) {
        reasons.push(`${p.name}: gross ${gross} is far from expected ~${expected}`);
      }
    }
  }
  return reasons;
}

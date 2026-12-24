import type { Round, Score, ProvisionalScore } from '@shared/client';
import { computeRoundResult } from '@shared/formats';

/** One leaderboard row (cumulative across the counted rounds). */
export interface LeaderRow {
  playerId: string;
  playerName: string;
  /** Cumulative strokes relative to par for holes played; undefined when every round is stableford. */
  toPar?: number;
  /** Cumulative stableford points (only meaningful when `pointsMode`). */
  points: number;
  /** Net or gross strokes total (per tournament setting); team value for best ball. */
  total: number;
  grossTotal: number;
  netTotal: number;
  /** Holes completed in the player's most recent round. */
  thru: number;
  /** True when `thru` covers the whole course. */
  finished: boolean;
  /** Any score feeding this row is unconfirmed (draft or submitted, not yet confirmed by the organizer). */
  unconfirmed: boolean;
  rank: number;
  tied: boolean;
  /** Number of leaderboard rows sharing this rank (for payout splitting). */
  tieSize: number;
}

export interface LeaderModel {
  rows: LeaderRow[];
  /** All counted rounds are stableford: rank by points, higher is better. */
  pointsMode: boolean;
}

export type MergedScores = {
  scoresByRound: Record<string, Score[]>;
  /** `${roundId}:${playerId}` for scores that come from drafts. */
  unconfirmed: Set<string>;
};

/** Merge confirmed scores with provisional ones. A confirmed score always wins over a draft for the same player+round. */
export function mergeScores(
  confirmed: Record<string, Score[]>,
  provisional: Record<string, ProvisionalScore[]>,
): MergedScores {
  const scoresByRound: Record<string, Score[]> = {};
  const unconfirmed = new Set<string>();
  const roundIds = new Set([...Object.keys(confirmed), ...Object.keys(provisional)]);
  for (const rid of roundIds) {
    const real = confirmed[rid] ?? [];
    const have = new Set(real.map(s => s.playerId));
    const extra: Score[] = [];
    for (const p of provisional[rid] ?? []) {
      if (have.has(p.playerId)) continue;
      unconfirmed.add(`${rid}:${p.playerId}`);
      extra.push({
        id: `provisional-${rid}-${p.playerId}`,
        roundId: rid,
        tournamentId: '',
        playerId: p.playerId,
        playerName: p.playerName,
        holeScores: p.holeScores,
        grossTotal: p.grossTotal,
        netTotal: p.netTotal,
        courseHandicap: p.courseHandicap,
        adjustments: [],
        isComplete: false,
        createdAt: p.updatedAt,
        updatedAt: p.updatedAt,
      } as Score);
    }
    scoresByRound[rid] = [...real, ...extra];
  }
  return { scoresByRound, unconfirmed };
}

interface Acc {
  playerId: string;
  playerName: string;
  toPar: number;
  points: number;
  total: number;
  gross: number;
  net: number;
  thru: number;
  finished: boolean;
  unconfirmed: boolean;
  latestDate: string;
}

/**
 * Cumulative leaderboard built from per-round `computeRoundResult` standings.
 * Ranks by points when every round is stableford, otherwise by cumulative strokes-to-par
 * (never by raw total, so partial rounds compare fairly). Ties share a rank and are not broken.
 */
export function buildLeaderboard(
  rounds: Round[],
  merged: MergedScores,
  opts: { useNet: boolean; excludePlayerIds: Set<string>; names: Map<string, string> },
): LeaderModel {
  const counted = rounds
    .filter(r => !r.isPracticeRound && (merged.scoresByRound[r.id] ?? []).some(s => !opts.excludePlayerIds.has(s.playerId)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const results = counted.map(r => {
    const scores = (merged.scoresByRound[r.id] ?? []).filter(s => !opts.excludePlayerIds.has(s.playerId));
    return { round: r, scores, result: computeRoundResult(r, scores, { useNet: opts.useNet }) };
  });
  const pointsMode = results.length > 0 && results.every(x => x.result.format === 'stableford');

  const acc = new Map<string, Acc>();
  const get = (pid: string, fallbackName?: string): Acc => {
    let a = acc.get(pid);
    if (!a) {
      a = {
        playerId: pid, playerName: fallbackName ?? opts.names.get(pid) ?? '?', toPar: 0, points: 0, total: 0,
        gross: 0, net: 0, thru: 0, finished: false, unconfirmed: false, latestDate: '',
      };
      acc.set(pid, a);
    }
    return a;
  };

  for (const { round, scores, result } of results) {
    const courseHoles = round.holes?.length || 18;
    const scoreByPlayer = new Map(scores.map(s => [s.playerId, s]));
    for (const st of result.standings) {
      const anyUnconfirmed = st.playerIds.some(pid => merged.unconfirmed.has(`${round.id}:${pid}`));
      for (const pid of st.playerIds) {
        const own = scoreByPlayer.get(pid);
        const a = get(pid, own?.playerName);
        if (own) { a.gross += own.grossTotal; a.net += own.netTotal; }
        if (result.format === 'stableford') {
          a.points += st.value;
          if (own) {
            // For mixed-format events, a stableford round contributes its own strokes to par.
            const parPlayed = own.holeScores.reduce((s, h) => s + h.par, 0);
            const strokes = opts.useNet ? own.netTotal : own.grossTotal;
            a.toPar += strokes - parPlayed;
            a.total += strokes;
          }
        } else {
          a.toPar += st.toPar ?? 0;
          a.total += st.value;
        }
        if (anyUnconfirmed) a.unconfirmed = true;
        if (round.date >= a.latestDate) {
          a.latestDate = round.date;
          a.thru = st.holesPlayed;
          a.finished = st.holesPlayed >= courseHoles;
        }
      }
    }
  }

  const key = (a: Acc) => (pointsMode ? -a.points : a.toPar);
  const list = [...acc.values()].sort((a, b) => key(a) - key(b) || a.playerName.localeCompare(b.playerName));
  const rows: LeaderRow[] = list.map(a => {
    const same = list.filter(o => key(o) === key(a));
    return {
      playerId: a.playerId,
      playerName: a.playerName,
      toPar: pointsMode ? undefined : a.toPar,
      points: a.points,
      total: pointsMode ? a.points : a.total,
      grossTotal: a.gross,
      netTotal: a.net,
      thru: a.thru,
      finished: a.finished,
      unconfirmed: a.unconfirmed,
      rank: list.findIndex(o => key(o) === key(a)) + 1,
      tied: same.length > 1,
      tieSize: same.length,
    };
  });
  return { rows, pointsMode };
}

export function formatToPar(n: number | undefined): string {
  if (n === undefined) return '—';
  return n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`;
}

export function rankLabel(rank: number, tied: boolean): string {
  return `${tied ? 'T' : ''}${rank}`;
}

export function thruLabel(thru: number, finished: boolean): string {
  if (finished) return 'F';
  return thru > 0 ? String(thru) : '—';
}

/** Spoken label for a rank-movement arrow. */
export function movementLabel(movement: number): string {
  if (movement > 0) return `up ${movement}`;
  if (movement < 0) return `down ${-movement}`;
  return 'no change';
}

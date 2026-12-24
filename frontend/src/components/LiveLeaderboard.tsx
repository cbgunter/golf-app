import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trophy, RefreshCw, Star } from 'lucide-react';
import type { Player, Tournament } from '@shared/client';
import { LeaderModel, LeaderRow, formatToPar, rankLabel, thruLabel, movementLabel } from './leaderboardModel';

function payoutFor(p: Tournament['payoutStructure'][number] | undefined, totalPot: number): number {
  if (!p) return 0;
  return p.payoutType === 'flat' ? (p.amount ?? 0) : Math.round((p.percentage / 100) * totalPot);
}

/** Tied players share the average of the payouts for the positions they occupy (no tie-break is invented). */
function projectedFor(row: LeaderRow, tournament: Tournament, totalPot: number): { amount: number; split: boolean } | null {
  const slice = tournament.payoutStructure.slice(row.rank - 1, row.rank - 1 + row.tieSize);
  if (slice.length === 0) return null;
  const sum = slice.reduce((s, p) => s + payoutFor(p, totalPot), 0);
  const amount = Math.round(sum / row.tieSize);
  return amount > 0 ? { amount, split: row.tieSize > 1 } : null;
}

function useAgo(lastUpdated: number | null): string {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  if (!lastUpdated) return '';
  const secs = Math.max(0, Math.round((Date.now() - lastUpdated) / 1000));
  if (secs < 5) return 'Updated just now';
  if (secs < 60) return `Updated ${secs}s ago`;
  return `Updated ${Math.floor(secs / 60)}m ago`;
}

export default function LiveLeaderboard({
  tournament,
  model,
  prevRank,
  players,
  withdrawn,
  totalPot,
  roundsSubtitle,
  lastUpdated,
  refreshing,
  onRefresh,
  meId,
  onSetMe,
  followed,
  onToggleFollow,
}: {
  tournament: Tournament;
  model: LeaderModel;
  prevRank: Map<string, number>;
  players: Player[];
  withdrawn: Player[];
  totalPot: number;
  roundsSubtitle?: string;
  lastUpdated: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  meId: string | null;
  onSetMe: (id: string | null) => void;
  followed: Set<string>;
  onToggleFollow: (id: string) => void;
}) {
  const ago = useAgo(lastUpdated);
  const { rows, pointsMode } = model;
  const live = tournament.status === 'active';
  const showGross = tournament.isNet && tournament.isGross && !pointsMode;
  const anyUnconfirmed = rows.some(r => r.unconfirmed);
  const roster = players.filter(p => tournament.playerIds.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  const me = meId ? players.find(p => p.id === meId) : undefined;
  // Followed players are pinned above the rest; each keeps its true position.
  const pinned = rows.filter(r => followed.has(r.playerId));
  const display = [...pinned, ...rows.filter(r => !followed.has(r.playerId))];

  return (
    <div className="card mb-6">
      <div className="px-5 py-3.5 border-b border-ep-silver/20 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-heading font-semibold text-ep-green flex items-center gap-2">
            <Trophy size={15} className="text-ep-orange" />
            {live ? 'Live Leaderboard' : 'Leaderboard'}
          </h2>
          {roundsSubtitle && <p className="text-xs text-ep-muted mt-0.5">{roundsSubtitle}</p>}
        </div>
        <div className="flex items-center gap-2 text-xs text-ep-muted">
          {live && (
            <span className="flex items-center gap-1 text-ep-orange">
              <span className="w-1.5 h-1.5 bg-ep-orange rounded-full animate-pulse" />
              Live
            </span>
          )}
          <span>{pointsMode ? 'Stableford' : tournament.isNet ? 'Net' : 'Gross'}</span>
        </div>
      </div>

      {/* Freshness + find me */}
      <div className="px-5 py-2 border-b border-ep-silver/20 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ep-muted">
        <span className="flex items-center gap-2">
          <span aria-live="polite">{ago || 'Loading…'}</span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-0 px-2 text-ep-green hover:text-ep-orange disabled:opacity-60"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </span>
        {roster.length > 0 && (
          <label className="flex items-center gap-2 sm:ml-auto">
            <span>Find me</span>
            <select
              className="input !py-1 !w-auto text-xs min-h-[44px] sm:min-h-0"
              value={meId ?? ''}
              onChange={e => onSetMe(e.target.value || null)}
            >
              <option value="">Choose your name…</option>
              {roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {me && (
        <p className="px-5 py-1.5 text-xs text-ep-green bg-ep-sand/60 border-b border-ep-silver/20">
          You are {me.name}.{' '}
          <button type="button" className="underline hover:text-ep-orange" onClick={() => onSetMe(null)}>Not me</button>
        </p>
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-ep-muted text-center py-8 px-4">
          No scores yet. The leaderboard fills in as groups start entering scores.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-ep-sand text-ep-muted text-xs">
                <th className="text-left px-4 py-2 font-medium">Pos</th>
                <th className="text-left px-3 py-2 font-medium">Player</th>
                <th className="text-center px-3 py-2 font-medium">{pointsMode ? 'Points' : 'To Par'}</th>
                <th className="text-center px-3 py-2 font-medium">Thru</th>
                {!pointsMode && <th className="text-center px-3 py-2 font-medium">{tournament.isNet ? 'Net' : 'Gross'}</th>}
                {showGross && <th className="text-center px-3 py-2 font-medium hidden sm:table-cell">Gross</th>}
                {totalPot > 0 && <th className="text-center px-3 py-2 font-medium">Projected $</th>}
                <th className="px-2 py-2 font-medium text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ep-silver/10">
              {display.map(row => {
                const player = players.find(p => p.id === row.playerId);
                const prev = prevRank.get(row.playerId);
                const movement = prev !== undefined ? prev - row.rank : null;
                const isMe = row.playerId === meId;
                const isFollowed = followed.has(row.playerId);
                const proj = totalPot > 0 ? projectedFor(row, tournament, totalPot) : null;
                return (
                  <tr
                    key={row.playerId}
                    className={isMe ? 'bg-ep-orange/15 outline outline-2 -outline-offset-2 outline-ep-orange/50' : row.rank === 1 ? 'bg-ep-orange/10' : ''}
                    aria-current={isMe ? 'true' : undefined}
                  >
                    <td className="px-4 py-2.5 font-bold text-ep-muted whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        {rankLabel(row.rank, row.tied)}
                        {movement !== null && movement !== 0 && (
                          <span
                            className={`text-xs font-normal ${movement > 0 ? 'text-ep-green' : 'text-ep-muted'}`}
                            role="img"
                            aria-label={movementLabel(movement)}
                          >
                            {movement > 0 ? `▲${movement}` : `▼${-movement}`}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-ep-green">
                      <span className={row.unconfirmed ? 'italic' : ''}>
                        {player
                          ? <Link to={`/players/${player.id}`} className="hover:text-ep-orange hover:underline">{row.playerName}</Link>
                          : row.playerName}
                      </span>
                      {isMe && <span className="ml-1.5 text-xs font-semibold text-ep-orange not-italic">(You)</span>}
                      {row.unconfirmed && <span className="ml-1.5 text-xs font-normal italic text-ep-muted">unconfirmed</span>}
                    </td>
                    <td className={`px-3 py-2.5 text-center font-bold ${row.unconfirmed ? 'italic' : ''} text-ep-green`}>
                      {pointsMode ? row.points : formatToPar(row.toPar)}
                    </td>
                    <td className="px-3 py-2.5 text-center text-ep-muted">{thruLabel(row.thru, row.finished)}</td>
                    {!pointsMode && (
                      <td className={`px-3 py-2.5 text-center ${row.unconfirmed ? 'italic' : ''}`}>
                        {tournament.isNet ? row.netTotal || row.total : row.grossTotal || row.total}
                      </td>
                    )}
                    {showGross && (
                      <td className={`px-3 py-2.5 text-center hidden sm:table-cell text-ep-muted ${row.unconfirmed ? 'italic' : ''}`}>{row.grossTotal}</td>
                    )}
                    {totalPot > 0 && (
                      <td className="px-3 py-2.5 text-center font-semibold text-ep-orange">
                        {proj ? (
                          <>
                            ${proj.amount}
                            {proj.split && <span className="block text-xs font-normal text-ep-muted">split (tied)</span>}
                          </>
                        ) : '—'}
                      </td>
                    )}
                    <td className="px-2 py-1 text-right whitespace-nowrap">
                      {!isMe && (
                        <button
                          type="button"
                          onClick={() => onSetMe(row.playerId)}
                          className="text-xs text-ep-green hover:text-ep-orange underline min-h-[44px] px-2"
                        >
                          That's me
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleFollow(row.playerId)}
                        aria-pressed={isFollowed}
                        aria-label={isFollowed ? `Unfollow ${row.playerName}` : `Follow ${row.playerName}`}
                        className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-ep-green hover:text-ep-orange"
                      >
                        <Star size={16} className={isFollowed ? 'fill-ep-orange text-ep-orange' : ''} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {withdrawn.map(p => (
                <tr key={p.id} className="opacity-60">
                  <td className="px-4 py-2.5 text-xs font-semibold text-ep-muted">WD</td>
                  <td className="px-3 py-2.5 font-medium text-ep-green/80 line-through">
                    <Link to={`/players/${p.id}`} className="hover:underline">{p.name}</Link>
                  </td>
                  <td className="px-3 py-2.5 text-center text-ep-muted">—</td>
                  <td className="px-3 py-2.5 text-center text-ep-muted">—</td>
                  {!pointsMode && <td className="px-3 py-2.5 text-center text-ep-muted">—</td>}
                  {showGross && <td className="px-3 py-2.5 hidden sm:table-cell" />}
                  {totalPot > 0 && <td className="px-3 py-2.5 text-center text-ep-muted">—</td>}
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <p className="px-5 py-2.5 text-xs text-ep-muted border-t border-ep-silver/20">
          {pointsMode ? 'Ranked by Stableford points.' : 'Ranked by strokes to par, so partial rounds compare fairly.'}{' '}
          Tied players share a position (T2).
          {anyUnconfirmed && <> <span className="italic">Italic rows are unconfirmed</span>: scores are still being checked by the organizer.</>}
        </p>
      )}
    </div>
  );
}

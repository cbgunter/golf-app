import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { tournamentsApi, playersApi, roundsApi, provisionalApi, Tournament, Round, Score, Player, ProvisionalScore } from '@shared/client';
import StatusBadge from '../components/StatusBadge';
import { Trophy, MapPin, Calendar, ChevronDown, ChevronUp, X, HelpCircle } from 'lucide-react';
import LiveLeaderboard from '../components/LiveLeaderboard';
import { buildLeaderboard, mergeScores, thruLabel } from '../components/leaderboardModel';
import { parseLocalDate } from '@shared/dates';
import CupStandingsCard from '../components/CupStandingsCard';
import { computeCupStandings, computeRoundResult, stablefordTotal, ROUND_FORMAT_LABELS, ROUND_FORMAT_DESCRIPTIONS, formatPoints, ctpContests } from '@shared/formats';

export default function TournamentView() {
  const { id } = useParams<{ id: string }>();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [confirmedByRound, setConfirmedByRound] = useState<Record<string, Score[]>>({});
  const [provisionalByRound, setProvisionalByRound] = useState<Record<string, ProvisionalScore[]>>({});
  const [players, setPlayers] = useState<Player[]>([]);
  const [expandedRound, setExpandedRound] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [prizeOpen, setPrizeOpen] = useState<boolean | null>(null); // null = automatic (collapsed once scores exist)
  const [meId, setMeIdState] = useState<string | null>(() => localStorage.getItem('golf_me'));
  const [followed, setFollowed] = useState<Set<string>>(() => {
    try { return new Set<string>(JSON.parse(localStorage.getItem('golf_follow') ?? '[]')); } catch { return new Set<string>(); }
  });
  const roundRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const roundsRef = useRef<Round[]>([]);

  const setMeId = useCallback((pid: string | null) => {
    setMeIdState(pid);
    if (pid) localStorage.setItem('golf_me', pid); else localStorage.removeItem('golf_me');
  }, []);
  const toggleFollow = useCallback((pid: string) => {
    setFollowed(prev => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid); else next.add(pid);
      localStorage.setItem('golf_follow', JSON.stringify([...next]));
      return next;
    });
  }, []);

  // Confirmed scores for every round; provisional (draft/submitted) scores for rounds not yet completed.
  const refreshScores = useCallback(async (rs: Round[]) => {
    setRefreshing(true);
    try {
      const confirmed: Record<string, Score[]> = {};
      const provisional: Record<string, ProvisionalScore[]> = {};
      await Promise.all(rs.map(async r => {
        confirmed[r.id] = await roundsApi.scores(r.id);
        if (r.status !== 'completed') {
          try { provisional[r.id] = await provisionalApi.forRound(r.id); } catch { provisional[r.id] = []; }
        }
      }));
      setConfirmedByRound(confirmed);
      setProvisionalByRound(provisional);
      setLastUpdated(Date.now());
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    Promise.all([
      tournamentsApi.get(id),
      tournamentsApi.rounds(id),
      playersApi.list(),
    ]).then(async ([t, rs, ps]) => {
      setTournament(t);
      setRounds(rs);
      setPlayers(ps);
      roundsRef.current = rs;
      // Auto-expand in-progress round
      const active = rs.find(r => r.status === 'in_progress');
      if (active) {
        setExpandedRound(active.id);
        // Scroll to it after render
        setTimeout(() => roundRefs.current[active.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
      }
      await refreshScores(rs);
    }).finally(() => setLoading(false));
  }, [id, refreshScores]);

  // Poll every 30s; pause while the tab is hidden and catch up when it becomes visible again.
  useEffect(() => {
    if (!id) return;
    let interval: ReturnType<typeof setInterval> | null = null;
    const tick = () => { if (roundsRef.current.length > 0) refreshScores(roundsRef.current); };
    const start = () => { if (!interval) interval = setInterval(tick, 30_000); };
    const stop = () => { if (interval) { clearInterval(interval); interval = null; } };
    const onVisibility = () => {
      if (document.hidden) stop();
      else { tick(); start(); }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [id, refreshScores]);

  const withdrawnIds = useMemo(() => new Set(tournament?.withdrawnPlayerIds ?? []), [tournament]);
  const merged = useMemo(() => mergeScores(confirmedByRound, provisionalByRound), [confirmedByRound, provisionalByRound]);
  const scoresByRound = merged.scoresByRound;
  const nameMap = useMemo(() => new Map(players.map(p => [p.id, p.name])), [players]);
  const standingsRounds = useMemo(() => rounds.filter(r => !r.isPracticeRound), [rounds]);
  const scoredRoundsList = useMemo(
    () => standingsRounds
      .filter(r => (scoresByRound[r.id] ?? []).some(s => !withdrawnIds.has(s.playerId)))
      .sort((a, b) => a.date.localeCompare(b.date)),
    [standingsRounds, scoresByRound, withdrawnIds],
  );
  const lastScoredRound = scoredRoundsList[scoredRoundsList.length - 1];
  const useNet = !!tournament?.isNet;
  const leaderModel = useMemo(
    () => buildLeaderboard(standingsRounds, merged, { useNet, excludePlayerIds: withdrawnIds, names: nameMap }),
    [standingsRounds, merged, useNet, withdrawnIds, nameMap],
  );
  // Rank movement: standings without the most recent scored round vs with it
  const prevRankMap = useMemo(() => {
    const m = new Map<string, number>();
    if (lastScoredRound && scoredRoundsList.length > 1) {
      buildLeaderboard(standingsRounds.filter(r => r.id !== lastScoredRound.id), merged, { useNet, excludePlayerIds: withdrawnIds, names: nameMap })
        .rows.forEach(r => m.set(r.playerId, r.rank));
    }
    return m;
  }, [standingsRounds, merged, lastScoredRound, scoredRoundsList.length, useNet, withdrawnIds, nameMap]);
  const unconfirmedPlayerIds = useMemo(
    () => new Set([...merged.unconfirmed].map(k => k.split(':')[1])),
    [merged],
  );

  if (loading) return <div className="max-w-4xl mx-auto px-4 py-8 text-ch-muted">Loading...</div>;
  if (!tournament) return <div className="max-w-4xl mx-auto px-4 py-8 text-red-500">Tournament not found.</div>;

  const playerCount = tournament.playerIds.length;
  const totalPot = tournament.entryFee * playerCount;
  const ctpPot = tournament.hasClosestToPin && tournament.closestToPinFee ? tournament.closestToPinFee * playerCount : 0;
  const ldPot = tournament.hasLongestDrive && tournament.longestDriveFee ? tournament.longestDriveFee * playerCount : 0;
  const wdPlayers = players.filter(p => withdrawnIds.has(p.id) && tournament.playerIds.includes(p.id));
  const anyScores = scoredRoundsList.length > 0;
  const prizeExpanded = prizeOpen ?? !anyScores;

  const completedRoundsCount = scoredRoundsList.length;
  const standingsRoundsTotal = standingsRounds.length;
  const roundsSubtitle = completedRoundsCount > 0 && standingsRoundsTotal > 0
    ? `After ${completedRoundsCount} of ${standingsRoundsTotal} round${standingsRoundsTotal !== 1 ? 's' : ''}`
    : undefined;

  // Cup points standings (when the event uses per-round points); includes unconfirmed scores
  const isCup = tournament.standingsMode === 'points';
  const cupOpts = { useNet: tournament.isNet, pointsTable: tournament.pointsTable, excludePlayerIds: withdrawnIds };
  const cupStandings = isCup ? computeCupStandings(standingsRounds, scoresByRound, cupOpts) : [];
  const cupPrevRank = new Map<string, number>();
  if (isCup && lastScoredRound && scoredRoundsList.length > 1) {
    computeCupStandings(standingsRounds.filter(r => r.id !== lastScoredRound.id), scoresByRound, cupOpts)
      .forEach(e => cupPrevRank.set(e.playerId, e.rank));
  }
  const refreshNow = () => refreshScores(rounds);


  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Info modal */}
      {showInfo && <HandicapInfoModal isNet={tournament.isNet} isGross={tournament.isGross} onClose={() => setShowInfo(false)} />}

      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <StatusBadge status={tournament.status} />
          <button
            onClick={() => setShowInfo(true)}
            className="flex items-center gap-1.5 text-xs text-ch-muted hover:text-ch-orange transition-colors"
            title="How scoring works"
          >
            <HelpCircle size={16} />
            <span>How it works</span>
          </button>
        </div>
        <h1 className="text-3xl font-heading font-extrabold text-ch-green tracking-tight">{tournament.name}</h1>
        {tournament.description && <p className="text-ch-muted mt-1">{tournament.description}</p>}

        <div className="flex flex-wrap gap-6 mt-4 text-sm text-ch-green/80">
          <span className="flex items-center gap-1">
            <Calendar size={15} />
            {parseLocalDate(tournament.startDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
          </span>
          {totalPot > 0 && (
            <span className="flex items-center gap-1 text-ch-orange font-semibold">
              <Trophy size={15} />
              ${totalPot.toFixed(0)} pot
            </span>
          )}
          {ctpPot > 0 && (
            <span className="flex items-center gap-1 text-ch-muted text-xs font-medium">
              📍 CTP ${ctpPot.toFixed(0)}
            </span>
          )}
          {ldPot > 0 && (
            <span className="flex items-center gap-1 text-ch-muted text-xs font-medium">
              🏌️ LD ${ldPot.toFixed(0)}
            </span>
          )}
        </div>

        {/* Game info chips */}
        <div className="flex flex-wrap gap-2 mt-3">
          {tournament.isGross && <span className="badge badge-gray">Gross</span>}
          {tournament.isNet && <span className="badge badge-green">Net</span>}
          {isCup && <span className="badge badge-gold">Cup Points</span>}
          {[...new Set(standingsRounds.map(r => r.format ?? 'stroke_play'))].length > 1 &&
            [...new Set(standingsRounds.map(r => r.format ?? 'stroke_play'))].map(f => (
              <span key={f} className="badge badge-gray">{ROUND_FORMAT_LABELS[f]}</span>
            ))}
          {tournament.hasClosestToPin && <span className="badge badge-blue">Closest to Pin</span>}
          {tournament.hasLongestDrive && <span className="badge badge-blue">Longest Drive</span>}
        </div>
      </div>

      {/* Payout structure — only shown when there's an actual pot */}
      {(tournament.payoutStructure.length > 0 && totalPot > 0) || ctpPot > 0 || ldPot > 0 ? (
        <div className="card p-4 mb-6">
          <button
            type="button"
            onClick={() => setPrizeOpen(!prizeExpanded)}
            aria-expanded={prizeExpanded}
            className="w-full flex items-center justify-between min-h-[44px] text-left"
          >
            <h2 className="font-heading font-semibold text-ch-green flex items-center gap-2">
              <Trophy size={16} className="text-ch-orange" /> Prize Breakdown
            </h2>
            {prizeExpanded ? <ChevronUp size={18} className="text-ch-muted" /> : <ChevronDown size={18} className="text-ch-muted" />}
          </button>
          {prizeExpanded && <div className="divide-y divide-ch-silver/20 mt-2">
            {tournament.payoutStructure.map(p => (
              <div key={p.place} className="flex items-center justify-between py-2 text-sm">
                <span className="text-ch-green/80">{p.label}</span>
                <span className="font-semibold text-ch-green">
                  {p.payoutType === 'flat'
                    ? `$${(p.amount ?? 0).toFixed(0)}`
                    : `$${((p.percentage / 100) * totalPot).toFixed(0)}`}
                  {p.payoutType !== 'flat' && <span className="text-ch-muted font-normal ml-1">({p.percentage}%)</span>}
                </span>
              </div>
            ))}
            {ctpPot > 0 && (
              <div className="flex items-center justify-between py-2 text-sm">
                <span className="text-ch-green/80">📍 Closest to Pin</span>
                <span className="font-semibold text-ch-green">${ctpPot.toFixed(0)}</span>
              </div>
            )}
            {ldPot > 0 && (
              <div className="flex items-center justify-between py-2 text-sm">
                <span className="text-ch-green/80">🏌️ Longest Drive</span>
                <span className="font-semibold text-ch-green">${ldPot.toFixed(0)}</span>
              </div>
            )}
          </div>}
        </div>
      ) : null}

      {/* Results link if completed */}
      {tournament.status === 'completed' && (
        <Link
          to={`/tournament/${id}/results`}
          className="btn-gold w-full justify-center mb-6"
        >
          <Trophy size={16} /> View Final Results
        </Link>
      )}

      {/* Cup standings (points mode) */}
      {isCup && cupStandings.length > 0 && tournament.status !== 'completed' && (
        <CupStandingsCard
          standings={cupStandings}
          rounds={standingsRounds}
          prevRank={cupPrevRank}
          players={players}
          tournament={tournament}
          totalPot={totalPot}
          live={tournament.status === 'active'}
          subtitle={completedRoundsCount > 0 ? `After ${completedRoundsCount} of ${standingsRoundsTotal} rounds` : undefined}
          meId={meId}
          unconfirmedIds={unconfirmedPlayerIds}
        />
      )}

      {/* Live leaderboard */}
      {!isCup && tournament.status !== 'completed' && (
        <LiveLeaderboard
          tournament={tournament}
          model={leaderModel}
          prevRank={prevRankMap}
          players={players}
          withdrawn={wdPlayers}
          totalPot={totalPot}
          roundsSubtitle={roundsSubtitle}
          lastUpdated={lastUpdated}
          refreshing={refreshing}
          onRefresh={refreshNow}
          meId={meId}
          onSetMe={setMeId}
          followed={followed}
          onToggleFollow={toggleFollow}
        />
      )}

      {/* Rounds */}
      <h2 className="text-xl font-heading font-extrabold text-ch-green mb-3">Rounds</h2>
      {rounds.length === 0 ? (
        <div className="card p-8 text-center text-ch-muted text-sm">No rounds scheduled yet.</div>
      ) : (
        <div className="space-y-3">
          {rounds.map(round => (
            <div key={round.id} ref={el => { roundRefs.current[round.id] = el; }}>
              <RoundCard
                round={round}
                scores={scoresByRound[round.id] ?? []}
                players={players}
                expanded={expandedRound === round.id}
                onToggle={() => setExpandedRound(expandedRound === round.id ? null : round.id)}
                isNet={tournament.isNet}
                withdrawnIds={withdrawnIds}
                pointsTable={tournament.pointsTable}
                showCupPoints={isCup}
                unconfirmed={merged.unconfirmed}
                meId={meId}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RoundCard({
  round,
  scores,
  players,
  expanded,
  onToggle,
  isNet,
  withdrawnIds,
  pointsTable,
  showCupPoints,
  unconfirmed,
  meId,
}: {
  round: Round;
  scores: Score[];
  players: Player[];
  expanded: boolean;
  onToggle: () => void;
  isNet: boolean;
  withdrawnIds: Set<string>;
  pointsTable?: number[];
  showCupPoints: boolean;
  unconfirmed: Set<string>;
  meId: string | null;
}) {
  const [expandedPlayer, setExpandedPlayer] = useState<string | null>(null);
  const activeScores = scores.filter(s => !withdrawnIds.has(s.playerId));
  const result = computeRoundResult(round, activeScores, { useNet: isNet, pointsTable });
  const isStableford = result.format === 'stableford';
  const stbl = (s: Score) => stablefordTotal(s, isNet);
  // Row order and ranks come from the shared engine (team rounds: players follow their team's finish)
  const standingOrder = result.standings.flatMap(st => st.playerIds.map(pid => ({ pid, rank: st.rank, tied: st.tied })));
  const orderIndex = new Map(standingOrder.map((o, i) => [o.pid, i]));
  const rankInfo = new Map(standingOrder.map(o => [o.pid, o]));
  const sorted = [...activeScores].sort((a, b) =>
    (orderIndex.get(a.playerId) ?? 9999) - (orderIndex.get(b.playerId) ?? 9999) || a.playerName.localeCompare(b.playerName)
  );
  const courseHoles = round.holes?.length || 18;
  const anyUnconfirmed = activeScores.some(s => unconfirmed.has(`${round.id}:${s.playerId}`));
  const showPts = showCupPoints && !round.isPracticeRound;
  const colCount = 5 + (isNet ? 1 : 0) + (isStableford ? 1 : 0) + (showPts ? 1 : 0);

  return (
    <div className="card overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between p-4 text-left hover:bg-ch-sand/50 transition-colors"
      >
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <StatusBadge status={round.status} />
            <span className="text-xs text-ch-muted">{round.tee} tees</span>
            <span className="text-xs bg-ch-orange/10 text-ch-orange font-medium px-1.5 py-0.5 rounded">
              {ROUND_FORMAT_LABELS[round.format ?? 'stroke_play']}
              {round.pointsMultiplier && round.pointsMultiplier !== 1 ? ` · ${round.pointsMultiplier}× pts` : ''}
            </span>
            {round.isPracticeRound
              ? <span className="text-xs bg-ch-silver/20 text-ch-muted font-medium px-1.5 py-0.5 rounded">No leaderboard</span>
              : <span className="text-xs bg-ch-green/10 text-ch-green font-medium px-1.5 py-0.5 rounded">Leaderboard</span>
            }
          </div>
          <div className="font-heading font-semibold text-ch-green">{round.courseName}</div>
          <div className="text-xs text-ch-muted mt-0.5 flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Calendar size={12} />
              {parseLocalDate(round.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </span>
            <span>Par {round.par}</span>
            <span>Rating {round.courseRating} / Slope {round.slopeRating}</span>
          </div>
          {(ctpContests(round).length > 0 || round.longestDriveHole) && (
            <div className="flex flex-wrap gap-3 mt-1 text-xs text-ch-muted">
              {ctpContests(round).map(c => (
                <span key={c.hole}>
                  📍 CTP hole {c.hole}
                  {c.winnerId
                    ? ` — ${players.find(p => p.id === c.winnerId)?.name ?? 'TBD'}`
                    : ''}
                </span>
              ))}
              {round.longestDriveHole && (
                <span>
                  🏌️ LD hole {round.longestDriveHole}
                  {round.longestDriveWinnerId
                    ? ` — ${players.find(p => p.id === round.longestDriveWinnerId)?.name ?? 'TBD'}`
                    : ''}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {expanded ? <ChevronUp size={18} className="text-ch-muted" /> : <ChevronDown size={18} className="text-ch-muted" />}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-ch-silver/20">
          {/* Tee sheet */}
          {round.teeTimeGroups && round.teeTimeGroups.length > 0 && (
            <div className="px-4 pt-4 pb-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-heading font-semibold text-ch-muted uppercase tracking-wider">
                  Tee Sheet
                  {round.startFormat === 'shotgun' && (
                    <span className="ml-2 font-normal normal-case text-ch-muted">Shotgun</span>
                  )}
                </h3>
                {round.status !== 'completed' && (
                  <Link to={`/tournament/${round.tournamentId}/score`} className="text-xs font-medium text-ch-orange hover:text-ch-orange/80 hover:underline">
                    Score your round →
                  </Link>
                )}
              </div>
              <div className="space-y-1.5">
                {[...round.teeTimeGroups]
                  .sort((a, b) => a.groupNumber - b.groupNumber)
                  .map(group => {
                    const names = group.playerIds
                      .map(pid => players.find(p => p.id === pid)?.name)
                      .filter(Boolean)
                      .join(', ');
                    return (
                      <div key={group.groupNumber} className="flex items-baseline gap-3 text-sm">
                        <span className="font-medium text-ch-green w-20 shrink-0">
                          {group.teeTime || `Group ${group.groupNumber}`}
                        </span>
                        {round.startFormat === 'shotgun' && group.startingHole && (
                          <span className="text-xs text-ch-muted w-14 shrink-0">Hole {group.startingHole}</span>
                        )}
                        <span className="text-ch-green/80">{names || '—'}</span>
                      </div>
                    );
                  })}
              </div>
              <div className="border-t border-ch-silver/20 mt-3" />
            </div>
          )}

          <p className="px-4 pt-3 text-xs text-ch-muted">
            {ROUND_FORMAT_DESCRIPTIONS[result.format]}
            {isNet ? ' Net scores (handicap strokes applied).' : ''}
          </p>
          {result.warning && <p className="px-4 pt-1 text-xs text-ch-muted italic">{result.warning}</p>}

          {round.format === 'best_ball' && (round.teams?.length ?? 0) > 0 && (
            <div className="px-4 pt-3">
              <h3 className="text-xs font-heading font-semibold text-ch-muted uppercase tracking-wider mb-2">Teams</h3>
              <div className="rounded-lg border border-ch-silver/20 divide-y divide-ch-silver/10">
                {(result.isTeam && result.standings.length > 0
                  ? result.standings
                  : (round.teams ?? []).map((t, i) => ({
                      key: `t${i}`, rank: 0, tied: false, value: 0, toPar: undefined as number | undefined, holesPlayed: 0, playerIds: t.playerIds,
                      label: t.name || t.playerIds.map(pid => players.find(p => p.id === pid)?.name ?? '?').join(' & '),
                    }))
                ).map(t => (
                  <div key={t.key} className={`flex items-center px-3 py-2 text-sm ${t.rank === 1 ? 'bg-ch-orange/10' : ''}`}>
                    <span className="w-8 font-bold text-ch-muted">{t.rank ? (t.tied ? `T${t.rank}` : t.rank) : '—'}</span>
                    <span className="flex-1 font-medium text-ch-green">{t.label}</span>
                    {t.holesPlayed > 0 && (
                      <span className="text-right">
                        <span className="font-semibold text-ch-green">{t.value}</span>
                        <span className="text-xs text-ch-muted ml-2">
                          {t.toPar === 0 ? 'E' : t.toPar! > 0 ? `+${t.toPar}` : t.toPar}
                          {t.holesPlayed < 18 ? ` thru ${t.holesPlayed}` : ''}
                        </span>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {scores.length === 0 ? (
            <p className="text-sm text-ch-muted text-center py-6">No scores entered yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-ch-sand text-ch-muted text-xs">
                    <th className="text-left px-4 py-2 font-medium">Pos / Player</th>
                    <th className="text-center px-3 py-2 font-medium">HCP</th>
                    <th className="text-center px-3 py-2 font-medium">Thru</th>
                    <th className="text-center px-3 py-2 font-medium">Gross</th>
                    {isNet && <th className="text-center px-3 py-2 font-medium">Net</th>}
                    <th className="text-center px-3 py-2 font-medium">+/-</th>
                    {isStableford && <th className="text-center px-3 py-2 font-medium">Pts</th>}
                    {showPts && <th className="text-center px-3 py-2 font-medium">Cup</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ch-silver/10">
                  {sorted.map((score, idx) => {
                                        const playerObj = players.find(p => p.id === score.playerId);
                    const isPlayerExpanded = expandedPlayer === score.id;
                    const isUnconfirmed = unconfirmed.has(`${round.id}:${score.playerId}`);
                    const isMe = score.playerId === meId;
                    const ri = rankInfo.get(score.playerId);
                    const thru = score.holeScores.length;
                    const toParHoles = (isNet ? score.netTotal : score.grossTotal) - score.holeScores.reduce((sum, h) => sum + h.par, 0);
                    const histEntry = playerObj?.handicapHistory.find(h => h.roundId === round.id);
                    const histIdx = histEntry ? (playerObj?.handicapHistory.indexOf(histEntry) ?? -1) : -1;
                    const prevHcpEntry = histIdx > 0 ? playerObj?.handicapHistory[histIdx - 1] : null;
                    const hcpDelta = histEntry && prevHcpEntry
                      ? histEntry.handicapIndex - prevHcpEntry.handicapIndex
                      : null;
                    return (
                      <Fragment key={score.id}>
                        <tr
                          className={`cursor-pointer hover:bg-ch-sand/40 transition-colors ${isMe ? 'bg-ch-orange/15' : idx === 0 ? 'bg-ch-orange/10' : ''} ${isUnconfirmed ? 'italic' : ''}`}
                          aria-current={isMe ? 'true' : undefined}
                          onClick={() => setExpandedPlayer(isPlayerExpanded ? null : score.id)}
                        >
                          <td className="px-4 py-2.5 font-medium text-ch-green">
                            {ri && <span className="text-xs font-bold text-ch-muted mr-1.5 not-italic">{ri.tied ? 'T' : ''}{ri.rank}</span>}
                            {idx === 0 && <Trophy size={12} className="text-ch-orange inline mr-1" />}
                            {playerObj
                              ? <Link to={`/players/${playerObj.id}`} onClick={e => e.stopPropagation()} className="hover:text-ch-orange hover:underline">{score.playerName}</Link>
                              : score.playerName}
                            {isMe && <span className="ml-1.5 text-xs font-semibold text-ch-orange not-italic">(You)</span>}
                            {isUnconfirmed && <span className="ml-1.5 text-xs font-normal text-ch-muted">unconfirmed</span>}
                            {histEntry && !isUnconfirmed && (
                              <span className="ml-2 text-xs text-ch-muted">
                                → {histEntry.handicapIndex.toFixed(1)}
                                {hcpDelta !== null && (
                                  <span className={hcpDelta < 0 ? 'text-ch-green' : 'text-ch-muted'}>
                                    {' '}({hcpDelta > 0 ? '+' : ''}{hcpDelta.toFixed(1)})
                                  </span>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center text-ch-muted">{score.courseHandicap}</td>
                          <td className="px-3 py-2.5 text-center text-ch-muted">{thruLabel(thru, thru >= courseHoles)}</td>
                          <td className="px-3 py-2.5 text-center">{score.grossTotal}</td>
                          {isNet && <td className="px-3 py-2.5 text-center font-medium">{score.netTotal}</td>}
                          <td className={`px-3 py-2.5 text-center font-medium ${toParHoles < 0 ? 'text-ch-orange' : toParHoles === 0 ? 'text-ch-green' : 'text-ch-green/80'}`}>
                            {toParHoles === 0 ? 'E' : toParHoles > 0 ? `+${toParHoles}` : toParHoles}
                          </td>
                          {isStableford && <td className="px-3 py-2.5 text-center font-bold text-ch-orange">{stbl(score)}</td>}
                          {showPts && (
                            <td className="px-3 py-2.5 text-center text-ch-green/80">
                              {result.pointsByPlayer[score.playerId] !== undefined ? formatPoints(result.pointsByPlayer[score.playerId]) : '—'}
                            </td>
                          )}
                        </tr>
                        {isPlayerExpanded && score.holeScores.length > 0 && (
                          <tr className="bg-ch-sand/50">
                            <td colSpan={colCount} className="px-4 py-3 border-t border-ch-silver/20">
                              <HoleScorecard holeScores={score.holeScores} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {anyUnconfirmed && (
            <p className="px-4 py-2 text-xs text-ch-muted border-t border-ch-silver/20">
              <span className="italic">Italic rows are unconfirmed</span>: still being entered or awaiting organizer confirmation.
            </p>
          )}

          {/* Special contests */}
          {(ctpContests(round).length > 0 || round.longestDriveHole) && (
            <div className="px-4 pb-4 pt-2 flex flex-wrap gap-3 text-xs text-ch-muted border-t border-ch-silver/20 mt-2">
              {ctpContests(round).map(c => (
                <span key={c.hole} className="flex items-center gap-1">
                  <MapPin size={12} className="text-ch-orange" />
                  CTP: Hole {c.hole}
                  {c.winnerId && (
                    <span className="font-medium text-ch-green ml-1">
                      — {players.find(p => p.id === c.winnerId)?.name ?? 'Winner TBD'}
                    </span>
                  )}
                </span>
              ))}
              {round.longestDriveHole && (
                <span className="flex items-center gap-1">
                  <span>🏌️</span>
                  LD: Hole {round.longestDriveHole}
                  {round.longestDriveWinnerId && (
                    <span className="font-medium text-ch-green ml-1">
                      — {players.find(p => p.id === round.longestDriveWinnerId)?.name ?? 'Winner TBD'}
                    </span>
                  )}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function HandicapInfoModal({ isNet, isGross, onClose }: { isNet: boolean; isGross: boolean; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />

      {/* Panel */}
      <div className="relative bg-ch-cream w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl max-h-[90vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-ch-silver/20 shrink-0">
          <h2 className="font-heading font-bold text-ch-green text-lg">How Scoring Works</h2>
          <button onClick={onClose} className="text-ch-muted hover:text-ch-green p-1 rounded-lg hover:bg-ch-sand">
            <X size={18} />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto px-5 py-4 space-y-5 text-sm text-ch-green">

          <section>
            <h3 className="font-heading font-semibold text-ch-green mb-1.5">Handicap Index</h3>
            <p className="text-ch-green/80 leading-relaxed">
              Each player starts with a <span className="font-medium">manually entered Handicap Index</span> set
              by the tournament admin — this should reflect your current real-world handicap (e.g. from GHIN).
            </p>
            <p className="mt-2 text-ch-green/80 leading-relaxed">
              After each round is scored, your index is <span className="font-medium">automatically recalculated</span> using the{' '}
              <span className="font-medium">USGA World Handicap System</span>. A <span className="font-medium">differential</span> is computed for the round:
            </p>
            <div className="mt-2 bg-ch-sand rounded-lg px-4 py-3 font-mono text-xs text-ch-green leading-relaxed">
              Differential = (Adjusted Gross − Course Rating) × 113 ÷ Slope Rating
            </div>
            <p className="mt-2 text-ch-muted text-xs">
              The new index is derived from the <span className="font-medium">best differentials</span> across
              your last 20 rounds in this system. Your manually entered starting index is used for round 1
              scoring, then replaced once that round's differential is recorded.
              How many differentials are used depends on how many rounds you have:
            </p>
            <div className="mt-2 bg-ch-sand rounded-lg px-4 py-2.5 text-xs space-y-1 text-ch-green/80">
              {[
                ['1–3 rounds', 'Lowest 1 (with −2 or −1 adjustment)'],
                ['4–5 rounds', 'Lowest 1'],
                ['6–8 rounds', 'Average of lowest 2'],
                ['9–11 rounds', 'Average of lowest 3'],
                ['12–14 rounds', 'Average of lowest 4'],
                ['15–16 rounds', 'Average of lowest 5'],
                ['17–18 rounds', 'Average of lowest 6'],
                ['19 rounds', 'Average of lowest 7'],
                ['20+ rounds', 'Average of best 8 of last 20 × 0.96'],
              ].map(([rounds, rule]) => (
                <div key={rounds} className="flex gap-3">
                  <span className="w-28 shrink-0 text-ch-muted">{rounds}</span>
                  <span>{rule}</span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 className="font-heading font-semibold text-ch-green mb-1.5">Course Handicap</h3>
            <p className="text-ch-green/80 leading-relaxed">
              Before each round, your Handicap Index is converted to a Course Handicap specific to that course and tee:
            </p>
            <div className="mt-2 bg-ch-sand rounded-lg px-4 py-3 font-mono text-xs text-ch-green">
              Course Handicap = Index × (Slope ÷ 113) + (Course Rating − Par)
            </div>
            <p className="mt-2 text-ch-muted text-xs">
              This accounts for the difficulty of the specific course and tee you're playing from.
              A harder course (higher slope or rating) gives you more strokes.
            </p>
          </section>

          <section>
            <h3 className="font-heading font-semibold text-ch-green mb-1.5">Equitable Stroke Control (ESC)</h3>
            <p className="text-ch-green/80 leading-relaxed">
              To prevent one bad hole from unfairly inflating your handicap, the USGA caps the maximum score
              per hole before computing your differential:
            </p>
            <div className="mt-2 bg-ch-sand rounded-lg px-4 py-2.5 text-xs space-y-1 text-ch-green/80">
              {[
                ['0–9', 'Double bogey (Par + 2)'],
                ['10–19', '7'],
                ['20–29', '8'],
                ['30–39', '9'],
                ['40+', '10'],
              ].map(([hcp, max]) => (
                <div key={hcp} className="flex gap-3">
                  <span className="w-20 shrink-0 text-ch-muted">HCP {hcp}</span>
                  <span>Max {max} per hole</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-ch-muted text-xs">
              ESC only affects the handicap differential calculation — your gross score for the leaderboard
              uses the actual strokes you took.
            </p>
          </section>

          {isNet && (
            <section>
              <h3 className="font-heading font-semibold text-ch-green mb-1.5">Net Score</h3>
              <p className="text-ch-green/80 leading-relaxed">
                Net score subtracts your Course Handicap across the 18 holes. You receive{' '}
                <span className="font-medium">one stroke off</span> on holes whose Stroke Index (SI) is
                less than or equal to your Course Handicap, starting from the hardest hole (SI 1).
              </p>
              <p className="mt-2 text-ch-muted text-xs">
                Example: Course Handicap 12 → you get a stroke on the 12 hardest holes (SI 1–12).
                Net strokes on those holes = Gross strokes − 1.
              </p>
            </section>
          )}

          <section>
            <h3 className="font-heading font-semibold text-ch-green mb-1.5">Leaderboard</h3>
            <p className="text-ch-green/80 leading-relaxed">
              {isNet && isGross
                ? 'The leaderboard ranks players by total net score (lowest wins). Gross scores are shown for reference.'
                : isNet
                ? 'The leaderboard ranks players by total net score across all rounds. Lowest net score wins.'
                : 'The leaderboard ranks players by total gross score across all rounds. Lowest gross score wins.'}
            </p>
            <p className="mt-2 text-ch-muted text-xs">
              Multi-round tournaments accumulate scores across all rounds. The leaderboard updates live
              as scores are entered — projected payouts are shown until all rounds are complete.
            </p>
          </section>

          <section>
            <h3 className="font-heading font-semibold text-ch-green mb-1.5">A note on your starting index</h3>
            <p className="text-ch-green/80 leading-relaxed">
              Because handicaps here are recalculated from rounds played <span className="font-medium">in this system</span>,
              a player's index may differ from their official GHIN index after only a few rounds. The
              system uses USGA adjustment factors (e.g. −2 for 1 round) to compensate, but the index
              will stabilize to a reliable number once you have 6+ rounds recorded.
            </p>
          </section>

        </div>
      </div>
    </div>
  );
}

function HoleScorecard({ holeScores }: { holeScores: { hole: number; par: number; strokes: number }[] }) {
  const front = holeScores.filter(h => h.hole <= 9).sort((a, b) => a.hole - b.hole);
  const back = holeScores.filter(h => h.hole > 9).sort((a, b) => a.hole - b.hole);
  const outGross = front.reduce((s, h) => s + h.strokes, 0);
  const outPar = front.reduce((s, h) => s + h.par, 0);
  const inGross = back.reduce((s, h) => s + h.strokes, 0);
  const inPar = back.reduce((s, h) => s + h.par, 0);

  // Shape + text cues (not color alone): eagle = double circle, birdie = circle, bogey = square, double+ = double square
  function cue(strokes: number, par: number): { cls: string; label: string } {
    const d = strokes - par;
    if (d <= -2) return { cls: 'rounded-full ring-2 ring-ch-orange ring-offset-1 bg-ch-orange/30 font-bold', label: 'eagle or better' };
    if (d === -1) return { cls: 'rounded-full border border-ch-orange bg-ch-orange/15', label: 'birdie' };
    if (d === 0) return { cls: 'bg-ch-green/10', label: 'par' };
    if (d === 1) return { cls: 'border border-ch-muted', label: 'bogey' };
    return { cls: 'border-2 border-double border-ch-muted', label: 'double bogey or worse' };
  }
  function cell(h: { strokes: number; par: number }) {
    const c = cue(h.strokes, h.par);
    return (
      <span className={`inline-flex items-center justify-center w-6 h-6 ${c.cls}`}>
        {h.strokes}<span className="sr-only"> ({c.label})</span>
      </span>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="text-xs border-collapse min-w-max">
        <thead>
          <tr className="text-ch-muted">
            <th className="pr-3 py-1 text-left font-medium w-10">Hole</th>
            {front.map(h => <th key={h.hole} className="w-7 text-center">{h.hole}</th>)}
            <th className="w-8 text-center font-semibold text-ch-green/80 px-1">OUT</th>
            {back.map(h => <th key={h.hole} className="w-7 text-center">{h.hole}</th>)}
            <th className="w-8 text-center font-semibold text-ch-green/80 px-1">IN</th>
            <th className="w-8 text-center font-semibold text-ch-green px-1">TOT</th>
          </tr>
        </thead>
        <tbody>
          <tr className="text-ch-muted">
            <td className="pr-3 py-0.5 text-left">Par</td>
            {front.map(h => <td key={h.hole} className="text-center">{h.par}</td>)}
            <td className="text-center font-semibold text-ch-green/80">{outPar}</td>
            {back.map(h => <td key={h.hole} className="text-center">{h.par}</td>)}
            <td className="text-center font-semibold text-ch-green/80">{inPar}</td>
            <td className="text-center font-semibold text-ch-green/80">{outPar + inPar}</td>
          </tr>
          <tr>
            <td className="pr-3 py-0.5 text-left font-semibold text-ch-green">Score</td>
            {front.map(h => (
              <td key={h.hole} className="text-center py-0.5">{cell(h)}</td>
            ))}
            <td className="text-center font-semibold text-ch-green">{outGross}</td>
            {back.map(h => (
              <td key={h.hole} className="text-center py-0.5">{cell(h)}</td>
            ))}
            <td className="text-center font-semibold text-ch-green">{inGross}</td>
            <td className="text-center font-bold text-ch-green">{outGross + inGross}</td>
          </tr>
        </tbody>
      </table>
      <p className="text-xs text-ch-muted mt-1.5">◎ eagle · ○ birdie · □ bogey · ▣ double bogey+</p>
    </div>
  );
}

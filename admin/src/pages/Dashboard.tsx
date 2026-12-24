import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { tournamentsApi, playersApi, scoringApi, Tournament, Round, DraftScorecard } from '@shared/client';
import StatusBadge from '../components/StatusBadge';
import AttentionRow, { TournamentEventData } from '../components/AttentionRow';
import HelpModal, { HelpSection, HelpStep, HelpTip } from '../components/HelpModal';
import { computeEventState, eventStateLink, EventStateKey } from '../lib/eventState';
import { Plus, HelpCircle, CheckCircle2 } from 'lucide-react';
import { parseLocalDate } from '@shared/dates';

const PRIORITY: Record<EventStateKey, number> = {
  'pending-confirmation': 0,
  'ready-to-complete': 1,
  'validate-leaderboard': 2,
  'scoring-open': 3,
  'needs-players': 4,
  incomplete: 5,
  ready: 6,
  completed: 7,
};
const NEEDS_ATTENTION: EventStateKey[] = [
  'pending-confirmation', 'ready-to-complete', 'validate-leaderboard', 'scoring-open', 'needs-players', 'incomplete',
];

async function loadEventData(t: Tournament): Promise<TournamentEventData> {
  let rounds: Round[] = [];
  const drafts: DraftScorecard[] = [];
  let degraded = false;
  try {
    rounds = await tournamentsApi.rounds(t.id);
    const results = await Promise.allSettled(rounds.map(r => scoringApi.getDrafts(r.id)));
    results.forEach(res => {
      if (res.status === 'fulfilled') drafts.push(...res.value);
      else degraded = true;
    });
  } catch {
    degraded = true;
  }
  const info = computeEventState(t, rounds, drafts);
  return { tournament: t, rounds, drafts, info, to: eventStateLink(info, t.id, rounds, drafts), degraded };
}

export default function AdminDashboard() {
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [eventData, setEventData] = useState<Record<string, TournamentEventData>>({});
  const [playerCount, setPlayerCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ts = await tournamentsApi.list();
        if (cancelled) return;
        setTournaments(ts);
        setLoading(false);
        playersApi.list().then(ps => { if (!cancelled) setPlayerCount(ps.length); }).catch(() => {});
        const open = ts.filter(t => t.status === 'upcoming' || t.status === 'active');
        const loaded = await Promise.all(open.map(loadEventData));
        if (cancelled) return;
        setEventData(Object.fromEntries(loaded.map(d => [d.tournament.id, d])));
      } catch (e: any) {
        if (!cancelled) { setLoadError(e?.message ?? 'Could not load tournaments.'); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const { attention, upcoming, recent, counts } = useMemo(() => {
    const open = tournaments.filter(t => t.status === 'upcoming' || t.status === 'active');
    const withData = open.map(t => eventData[t.id]).filter(Boolean) as TournamentEventData[];
    const attention = withData
      .filter(d => d.degraded || NEEDS_ATTENTION.includes(d.info.key))
      .sort((a, b) =>
        Number(b.info.urgent) - Number(a.info.urgent) || PRIORITY[a.info.key] - PRIORITY[b.info.key]);
    const attentionIds = new Set(attention.map(d => d.tournament.id));
    const upcoming = open
      .filter(t => t.status === 'upcoming' && !attentionIds.has(t.id))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const recent = tournaments
      .filter(t => t.status === 'completed')
      .sort((a, b) => b.startDate.localeCompare(a.startDate))
      .slice(0, 5);
    return {
      attention, upcoming, recent,
      counts: {
        active: tournaments.filter(t => t.status === 'active').length,
        upcoming: tournaments.filter(t => t.status === 'upcoming').length,
        completed: tournaments.filter(t => t.status === 'completed').length,
      },
    };
  }, [tournaments, eventData]);

  if (loading) return <div className="text-ch-muted">Loading...</div>;

  const stillLoadingState = tournaments.some(t => (t.status === 'upcoming' || t.status === 'active') && !eventData[t.id]);

  return (
    <div className="space-y-6">
      {showHelp && <AdminHelp onClose={() => setShowHelp(false)} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-header">Dashboard</h1>
        <div className="flex items-center gap-4">
          <button
            onClick={() => setShowHelp(true)}
            className="flex items-center gap-1.5 text-xs text-ch-muted hover:text-ch-orange transition-colors"
          >
            <HelpCircle size={15} />
            Admin Guide
          </button>
          <Link to="/tournaments" className="btn-primary">
            <Plus size={14} /> New Tournament
          </Link>
        </div>
      </div>

      {loadError && <div className="card p-4 text-sm text-red-600 border-red-200">{loadError}</div>}

      {/* Needs you now */}
      <div className="card">
        <div className="px-5 py-4 border-b border-ch-silver/20">
          <h2 className="font-semibold text-ch-green">Needs you now</h2>
        </div>
        {stillLoadingState ? (
          <div className="px-5 py-6 text-sm text-ch-muted">Checking your tournaments…</div>
        ) : attention.length === 0 ? (
          <div className="px-5 py-8 flex items-center gap-3 text-ch-green">
            <CheckCircle2 size={20} className="text-ch-orange" />
            <span className="font-medium">You're all caught up</span>
          </div>
        ) : (
          <div className="divide-y divide-ch-silver/10">
            {attention.map(d => <AttentionRow key={d.tournament.id} data={d} />)}
          </div>
        )}
      </div>

      {upcoming.length > 0 && <TournamentList title="Upcoming" tournaments={upcoming} />}
      {recent.length > 0 && <TournamentList title="Recent" tournaments={recent} viewAll />}

      {/* Counts */}
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ch-muted">
        <Link to="/tournaments?status=active" className="hover:text-ch-orange">{counts.active} active</Link>
        <Link to="/tournaments?status=upcoming" className="hover:text-ch-orange">{counts.upcoming} upcoming</Link>
        <Link to="/tournaments?status=completed" className="hover:text-ch-orange">{counts.completed} completed</Link>
        {playerCount !== null && <Link to="/players" className="hover:text-ch-orange">{playerCount} players</Link>}
      </div>
    </div>
  );
}

function TournamentList({ title, tournaments, viewAll }: { title: string; tournaments: Tournament[]; viewAll?: boolean }) {
  return (
    <div className="card">
      <div className="px-5 py-4 border-b border-ch-silver/20 flex items-center justify-between">
        <h2 className="font-semibold text-ch-green">{title}</h2>
        {viewAll && <Link to="/tournaments" className="text-xs text-ch-orange hover:underline">View all</Link>}
      </div>
      <div className="divide-y divide-ch-silver/10">
        {tournaments.map(t => (
          <Link
            key={t.id}
            to={`/tournaments/${t.id}`}
            className="flex items-center justify-between px-5 py-3 hover:bg-ch-sand/50 transition-colors"
          >
            <div>
              <div className="font-medium text-sm text-ch-green">{t.name}</div>
              <div className="text-xs text-ch-muted mt-0.5">
                {parseLocalDate(t.startDate).toLocaleDateString()} · {t.playerIds.length} players
              </div>
            </div>
            <StatusBadge status={t.status} />
          </Link>
        ))}
      </div>
    </div>
  );
}

// ── Admin Help ────────────────────────────────────────────────────────────────

function AdminHelp({ onClose }: { onClose: () => void }) {
  return (
    <HelpModal title="Admin Guide" onClose={onClose}>

      <HelpSection title="Your Dashboard">
        <HelpStep n={1}><strong>Needs you now</strong> lists tournaments that are waiting on you, most urgent first. Each row has one button that takes you to the right place.</HelpStep>
        <HelpStep n={2}>The group chips show each group's progress: not started, holes entered, submitted, or confirmed.</HelpStep>
        <HelpTip>When nothing needs attention you'll see "You're all caught up".</HelpTip>
      </HelpSection>

      <HelpSection title="Creating a Tournament">
        <HelpStep n={1}>Click <strong>New Tournament</strong> (Dashboard or Tournaments page).</HelpStep>
        <HelpStep n={2}>Set the name, start date, and whether results are <strong>Net</strong> and/or <strong>Gross</strong>.</HelpStep>
        <HelpStep n={3}>Set the <strong>Entry Fee</strong> per player.</HelpStep>
        <HelpStep n={4}>Enable <strong>Closest to Pin</strong> or <strong>Longest Drive</strong> side contests and set their per-player fee if applicable.</HelpStep>
        <HelpStep n={5}>Add <strong>Payout Structure</strong> rows (e.g. "1st Place — 60%"). Percentages must total 100%.</HelpStep>
        <HelpStep n={6}>Choose standings: a single leaderboard, or <strong>cup points</strong> across rounds.</HelpStep>
      </HelpSection>

      <HelpSection title="Adding Players to a Tournament">
        <HelpStep n={1}>Open the tournament → <strong>Players</strong> section.</HelpStep>
        <HelpStep n={2}>Type a name (First Last) or GHIN number and press <strong>Search GHIN</strong>. Add a state to narrow common names.</HelpStep>
        <HelpStep n={3}>Pick the golfer. They're added with their official Handicap Index. Players already on your roster appear as chips you can tap to add.</HelpStep>
        <HelpStep n={4}>Not in GHIN? Use <strong>Enter a player manually</strong> right there. Use <strong>Update from GHIN</strong> before the event to refresh handicaps.</HelpStep>
        <HelpTip>The Players page is for viewing and editing existing players. Players are added from a tournament's Players section.</HelpTip>
      </HelpSection>

      <HelpSection title="Creating Rounds">
        <HelpStep n={1}>Open the tournament → <strong>Rounds &amp; Tee Sheets → Add Round</strong>.</HelpStep>
        <HelpStep n={2}>Search for the course by name (pulls from the GHIN database).</HelpStep>
        <HelpStep n={3}>Select the course, then pick a <strong>Tee</strong>. Rating and slope fill automatically.</HelpStep>
        <HelpStep n={4}>Set the round date and its <strong>format</strong>: Stroke Play, Stableford, or Two-Man Best Ball (teams).</HelpStep>
        <HelpStep n={5}>If CTP or LD contests are enabled, enter the hole number for each.</HelpStep>
        <HelpStep n={6}>Click <strong>Add Round</strong>.</HelpStep>
        <HelpTip>In a cup, each round can have its own format and a points multiplier.</HelpTip>
      </HelpSection>

      <HelpSection title="Tee Time Groups">
        <HelpStep n={1}>On the Rounds section, click a round row to expand it.</HelpStep>
        <HelpStep n={2}>Choose <strong>Sequential</strong> (tee times from hole 1) or <strong>Shotgun</strong> (each group on a different starting hole).</HelpStep>
        <HelpStep n={3}>Click <strong>Add Pairing</strong> and set the tee time. For shotgun, also set the starting hole.</HelpStep>
        <HelpStep n={4}>Click unassigned player chips at the bottom and choose their group.</HelpStep>
        <HelpStep n={5}>Click <strong>Save Tee Sheet</strong>.</HelpStep>
        <HelpTip>One person in each group opens the public <strong>Score</strong> page, taps their group, and enters scores for everyone. No PIN is needed.</HelpTip>
      </HelpSection>

      <HelpSection title="Entering Scores (Admin Scorecard)">
        <HelpStep n={1}>From the Rounds section, click the <strong>Scoring</strong> button next to a round.</HelpStep>
        <HelpStep n={2}>Tap a player, then type the strokes for each hole. OUT and IN subtotals calculate automatically.</HelpStep>
        <HelpStep n={3}>Click <strong>Submit Score</strong> to save it.</HelpStep>
        <HelpTip>Score cells are tinted: yellow = Eagle or better, red = Birdie, green = Par.</HelpTip>
      </HelpSection>

      <HelpSection title="CTP / Longest Drive Winners">
        <HelpStep n={1}>On the Round Scoring page, find the <strong>Special Contests</strong> section.</HelpStep>
        <HelpStep n={2}>Select the winning player from the dropdown.</HelpStep>
        <HelpStep n={3}>The selection saves automatically.</HelpStep>
      </HelpSection>

      <HelpSection title="Confirming Group Scorecards">
        <HelpStep n={1}>On the Round Scoring page, open <strong>Scorecard Submissions</strong>.</HelpStep>
        <HelpStep n={2}>Click a group card to expand and review the scorecard.</HelpStep>
        <HelpStep n={3}>Statuses: <strong>In progress</strong> (still entering), <strong>Submitted</strong> (ready to review), <strong>Confirmed</strong> (done).</HelpStep>
        <HelpStep n={4}>Click <strong>✓ Confirm Scores</strong> on a submitted card. This writes the scores and updates handicap indexes.</HelpStep>
        <HelpStep n={5}>Use <strong>Confirm all submitted</strong> to confirm every clean card at once. Cards with a warning (a score of 10 or more, a missing hole, or an unusual total) are skipped. Open and confirm those one by one.</HelpStep>
        <HelpTip>Confirming one group doesn't affect other groups.</HelpTip>
      </HelpSection>

      <HelpSection title="Completing a Round">
        <HelpStep n={1}>Click <strong>Complete Round</strong> on the Round Scoring page.</HelpStep>
        <HelpStep n={2}>If some players have no score, you'll see who is missing and can choose <strong>Complete anyway</strong> or <strong>Go back</strong>.</HelpStep>
        <HelpStep n={3}>When all rounds in a tournament are completed, the tournament moves to <strong>Completed</strong>.</HelpStep>
        <HelpTip>To correct an error, click <strong>Reopen Round</strong>. This moves the round and tournament back to Active.</HelpTip>
      </HelpSection>

      <HelpSection title="Viewing Results">
        <HelpStep n={1}>The public tournament page shows the leaderboard, payouts, and CTP/LD winners.</HelpStep>
        <HelpTip>Results are public. Share the tournament URL directly with players.</HelpTip>
      </HelpSection>

    </HelpModal>
  );
}

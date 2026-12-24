import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { scoringApi, GroupScoringInfo } from '@shared/client';
import { Loader2, CheckCircle, ChevronLeft, ChevronRight, Send, AlertCircle, Clock } from 'lucide-react';
import ScoreStepper from '../components/ScoreStepper';
import { courseHandicapFor, strokesReceived, getMe, setMe, setLastGroup } from '../components/ScoreStrokes';

const DRAFT_KEY = (key: string) => `golf_draft_${key}`;

type Holes = Record<string, Record<string, number>>;

// Persist draft to localStorage
function saveDraftLocally(key: string, holes: Holes) {
  try { localStorage.setItem(DRAFT_KEY(key), JSON.stringify(holes)); } catch {}
}

function loadLocalDraft(key: string): Holes | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY(key));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function clearLocalDraft(key: string) {
  try { localStorage.removeItem(DRAFT_KEY(key)); } catch {}
}

type Phase = 'loading' | 'entry' | 'review' | 'submitted' | 'confirmed' | 'error';
type SaveStatus = 'saved' | 'saving' | 'offline' | 'retry';

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  offline: 'Offline, will sync',
  retry: 'Retry',
};

export default function ScoreEntry() {
  const params = useParams<{ roundId: string; groupNumber: string }>();
  const roundId = params.roundId ?? '';
  const groupNumber = Number(params.groupNumber);
  const valid = !!roundId && Number.isInteger(groupNumber) && groupNumber > 0;
  const localKey = `${roundId}_${groupNumber}`;
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('loading');
  const [info, setInfo] = useState<GroupScoringInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // holes[playerId][holeNumber] = strokes
  const [holes, setHoles] = useState<Holes>({});
  const holesRef = useRef<Holes>({});
  const [currentHole, setCurrentHole] = useState(1);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const dirty = useRef<Set<number>>(new Set());
  const flushing = useRef(false);
  const infoRef = useRef<GroupScoringInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [me, setMeState] = useState<string | null>(getMe());
  const dotRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!valid) { setPhase('error'); setErrorMsg('This scorecard link is not valid.'); return; }

    scoringApi.getGroup(roundId, groupNumber)
      .then(result => {
        setInfo(result);
        infoRef.current = result;
        // Merge server draft + local draft (local takes precedence for newer edits)
        const serverHoles = result.draft?.holes ?? {};
        const localHoles = loadLocalDraft(localKey) ?? {};
        const merged: Holes = {};
        for (const pid of result.players.map(p => p.id)) {
          merged[pid] = { ...(serverHoles[pid] ?? {}), ...(localHoles[pid] ?? {}) };
          // Anything local that the server doesn't have yet still needs syncing
          for (const [h, v] of Object.entries(merged[pid])) {
            if (serverHoles[pid]?.[h] !== v) dirty.current.add(Number(h));
          }
        }
        holesRef.current = merged;
        setHoles(merged);
        if (dirty.current.size > 0) setSaveStatus(navigator.onLine ? 'retry' : 'offline');

        // Start on the first unscored hole
        const allHoleNums = result.holes.length > 0
          ? result.holes.map(h => h.number)
          : Array.from({ length: 18 }, (_, i) => i + 1);
        const firstUnscored = allHoleNums.find(n =>
          result.players.some(p => !(merged[p.id]?.[String(n)] != null))
        ) ?? allHoleNums[0];
        setCurrentHole(firstUnscored);
        setLastGroup({ roundId, groupNumber });

        if (result.draft?.status === 'confirmed') {
          setPhase('confirmed');
        } else if (result.draft?.status === 'submitted') {
          setPhase('submitted');
        } else {
          setPhase('entry');
        }
      })
      .catch(e => {
        setPhase('error');
        setErrorMsg(e.message ?? 'Could not load this group.');
      });
  }, [roundId, groupNumber]);

  // Retry failed sync when the connection returns
  useEffect(() => {
    const onOnline = () => { void flushDirty(); };
    const onOffline = () => { if (dirty.current.size > 0) setSaveStatus('offline'); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [roundId, groupNumber]);

  // Poll for admin confirmation after submit
  useEffect(() => {
    if (phase !== 'submitted' || !valid) return;
    const id = window.setInterval(() => {
      scoringApi.getGroup(roundId, groupNumber)
        .then(r => { if (r.draft?.status === 'confirmed') setPhase('confirmed'); })
        .catch(() => {});
    }, 15000);
    return () => window.clearInterval(id);
  }, [phase, roundId, groupNumber]);

  // Keep the current hole dot in view
  useEffect(() => {
    dotRefs.current[currentHole]?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [currentHole, phase]);

  function getHoleInfo(holeNum: number) {
    return info?.holes?.find(h => h.number === holeNum) ?? { number: holeNum, par: 4, handicap: holeNum };
  }

  function setScore(playerId: string, holeNum: number, num: number) {
    const prev = holesRef.current;
    const updated: Holes = {
      ...prev,
      [playerId]: { ...(prev[playerId] ?? {}), [String(holeNum)]: num },
    };
    holesRef.current = updated;
    setHoles(updated);
    if (valid) saveDraftLocally(localKey, updated);
    dirty.current.add(holeNum);
    setSaveStatus(s => (s === 'saving' ? s : navigator.onLine ? 'retry' : 'offline'));
  }

  /** Push every hole with unsynced changes. Local draft stays the source of truth. */
  async function flushDirty() {
    const cur = infoRef.current;
    if (!valid || !cur || flushing.current) return;
    if (dirty.current.size === 0) { setSaveStatus('saved'); return; }
    flushing.current = true;
    setSaveStatus('saving');
    let failed = false;
    try {
      for (const h of Array.from(dirty.current).sort((a, b) => a - b)) {
        const holeScores: Record<string, number> = {};
        for (const p of cur.players) {
          const s = holesRef.current[p.id]?.[String(h)];
          if (s != null) holeScores[p.id] = s;
        }
        if (Object.keys(holeScores).length === 0) { dirty.current.delete(h); continue; }
        try {
          await scoringApi.saveDraftHole(roundId, groupNumber, h, holeScores);
          dirty.current.delete(h);
        } catch {
          failed = true;
          break;
        }
      }
    } finally {
      flushing.current = false;
    }
    if (failed || dirty.current.size > 0) setSaveStatus(navigator.onLine ? 'retry' : 'offline');
    else setSaveStatus('saved');
  }

  function goToHole(next: number) {
    setCurrentHole(next);
    void flushDirty();
  }

  function handleReview() {
    setPhase('review');
    void flushDirty();
  }

  function pickMe(id: string) {
    setMe(id);
    setMeState(id);
  }

  async function handleSubmit() {
    if (!valid) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      // Wait for any in-flight sync, then flush
      while (flushing.current) await new Promise(r => setTimeout(r, 100));
      await flushDirty();
      if (dirty.current.size > 0) throw new Error('Could not sync your scores to the server. Check your connection and try again.');
      // The review screen only enables submit with missing holes after the scorekeeper ticks the acknowledgement
      const holeNums = info && info.holes.length > 0 ? info.holes.map(h => h.number) : Array.from({ length: 18 }, (_, i) => i + 1);
      const hasMissing = !!info && info.players.some(p => holeNums.some(n => holes[p.id]?.[String(n)] == null));
      await scoringApi.submitDraft(roundId, groupNumber, hasMissing);
      clearLocalDraft(localKey);
      setPhase('submitted');
    } catch (e: any) {
      setSubmitError(e.message ?? 'Failed to submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (phase === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-3 text-ep-muted">
        <Loader2 className="animate-spin" size={32} />
        <p>Loading scorecard…</p>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 px-6 text-center">
        <AlertCircle size={40} className="text-red-400" />
        <h2 className="text-xl font-heading font-semibold text-ep-green">Scorecard unavailable</h2>
        <p className="text-ep-muted text-sm">{errorMsg}</p>
        <button onClick={() => navigate('/score')} className="btn-secondary">Back to Score Hub</button>
      </div>
    );
  }

  if (phase === 'submitted' || phase === 'confirmed') {
    const confirmed = phase === 'confirmed';
    // Tournament id comes from the group info; fall back to home if absent.
    const leaderboardHref = info?.tournamentId ? `/tournament/${info.tournamentId}` : '/';
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 px-6 text-center">
        {confirmed
          ? <CheckCircle size={48} className="text-ep-orange" />
          : <Clock size={48} className="text-ep-orange" />}
        <h2 className="text-2xl font-heading font-extrabold text-ep-green">
          {confirmed ? 'Scores Confirmed' : 'Scores Submitted!'}
        </h2>
        <span className={`badge ${confirmed ? 'badge-green' : 'badge-gold'}`} role="status">
          {confirmed ? 'Confirmed' : 'Waiting for organizer to confirm'}
        </span>
        <p className="text-ep-muted text-sm">
          {confirmed
            ? `Your scorecard for Group ${info?.groupNumber} has been reviewed and confirmed by the tournament admin. No further changes can be made.`
            : `Your scorecard for Group ${info?.groupNumber} has been submitted. This page updates automatically when the organizer confirms it.`}
        </p>
        <div className="flex flex-col gap-2 w-full max-w-xs mt-2">
          <Link to={leaderboardHref} className="btn-primary min-h-[44px]">View leaderboard</Link>
          <Link to="/score" className="btn-secondary min-h-[44px]">Back to scoring</Link>
        </div>
      </div>
    );
  }

  if (phase === 'review' && info) {
    return (
      <ReviewScreen
        info={info}
        holes={holes}
        onEdit={() => setPhase('entry')}
        onJump={n => { setCurrentHole(n); setPhase('entry'); }}
        onSubmit={handleSubmit}
        submitting={submitting}
        error={submitError}
        saveStatus={saveStatus}
        onRetrySave={() => void flushDirty()}
      />
    );
  }

  if (!info) return null;

  // ── Entry phase ───────────────────────────────────────────────────────────
  const holeInfo = getHoleInfo(currentHole);
  const allHoleNums = info.holes.length > 0
    ? info.holes.map(h => h.number)
    : Array.from({ length: 18 }, (_, i) => i + 1);
  const currentIdx = allHoleNums.indexOf(currentHole);
  const isLastHole = currentIdx === allHoleNums.length - 1;
  const totalEntered = info.players.reduce((count, p) => {
    return count + allHoleNums.filter(n => holes[p.id]?.[String(n)] != null).length;
  }, 0);
  const totalExpected = info.players.length * allHoleNums.length;
  const holeComplete = info.players.every(p => holes[p.id]?.[String(currentHole)] != null);

  return (
    <div className="max-w-lg mx-auto min-h-screen flex flex-col">
      {/* Header */}
      <div className="bg-ep-green text-ep-cream px-2 py-2 flex items-center justify-between sticky top-0 z-10">
        <button
          onClick={() => navigate('/score')}
          aria-label="Back to Score Hub"
          className="w-11 h-11 flex items-center justify-center hover:text-ep-cream/80"
        >
          <ChevronLeft size={22} />
        </button>
        <div className="text-center min-w-0 flex-1 px-1">
          <div className="text-sm font-heading font-semibold truncate">{info.courseName}</div>
          <div className="text-xs text-ep-cream/70 truncate">
            Group {info.groupNumber}: {info.players.map(p => p.name.split(' ')[0]).join(', ')}
          </div>
          <div className="text-xs text-ep-cream/70">{info.teeTime}</div>
        </div>
        <div className="flex flex-col items-end gap-0.5 pr-2">
          <SaveChip status={saveStatus} onRetry={() => void flushDirty()} />
          <span className="text-xs text-ep-cream/70">{totalEntered}/{totalExpected}</span>
        </div>
      </div>

      {/* Hole navigation dots (single scrolling row) */}
      <div className="bg-ep-deep px-2 flex gap-1 overflow-x-auto flex-nowrap">
        {allHoleNums.map(n => {
          const allScored = info.players.every(p => holes[p.id]?.[String(n)] != null);
          const someScored = info.players.some(p => holes[p.id]?.[String(n)] != null);
          return (
            <button
              key={n}
              ref={el => { dotRefs.current[n] = el; }}
              onClick={() => goToHole(n)}
              aria-label={`Hole ${n}`}
              className="w-11 h-11 shrink-0 flex items-center justify-center"
            >
              <span
                className={`w-8 h-8 rounded flex items-center justify-center text-xs font-medium transition-colors ${
                  n === currentHole
                    ? 'bg-ep-cream text-ep-green font-bold'
                    : allScored
                    ? 'bg-ep-green text-ep-cream'
                    : someScored
                    ? 'bg-ep-green/60 text-ep-cream/70'
                    : 'bg-ep-green/30 text-ep-cream/70'
                }`}
              >
                {n}
              </span>
            </button>
          );
        })}
      </div>

      {/* Wrong-group guard: who am I (shared with ScoreHub via golf_me) */}
      {info.players.length > 0 && (
        <div className="bg-ep-sand/60 border-b border-ep-silver/20 px-4 py-1 flex items-center gap-2 flex-wrap">
          <span className="text-xs text-ep-muted">I'm:</span>
          {info.players.map(p => (
            <button
              key={p.id}
              onClick={() => pickMe(p.id)}
              className={`min-h-[44px] px-3 rounded-full text-xs font-medium border ${
                me === p.id ? 'bg-ep-green text-ep-cream border-ep-green' : 'bg-ep-cream text-ep-green border-ep-silver/50'
              }`}
            >
              {p.name.split(' ')[0]}
            </button>
          ))}
        </div>
      )}

      {/* Hole info */}
      <div className="bg-ep-cream border-b border-ep-silver/20 px-4 py-3 flex items-center justify-between">
        <div>
          <div className="text-2xl font-heading font-extrabold text-ep-green">Hole {currentHole}</div>
          <div className="text-sm text-ep-muted">Par {holeInfo.par} · HCP {holeInfo.handicap}</div>
        </div>
        <div className="text-4xl font-light text-ep-muted/80">Par {holeInfo.par}</div>
      </div>

      {/* Score inputs */}
      <div className="flex-1 px-4 py-4 space-y-3">
        {info.players.map(player => {
          const score = holes[player.id]?.[String(currentHole)];
          const diff = score != null ? score - holeInfo.par : null;
          const ch = courseHandicapFor(player.handicapIndex, info.slopeRating, info.courseRating, info.par);
          const dots = strokesReceived(holeInfo.handicap, ch);
          return (
            <div key={player.id} className="card p-3 space-y-2">
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-ep-green flex items-center gap-1.5">
                    <span className="truncate">{player.name}</span>
                    {dots > 0 && (
                      <span className="text-ep-orange tracking-tight" aria-label={`${dots} handicap stroke${dots > 1 ? 's' : ''}`}>
                        {'●'.repeat(dots)}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-ep-muted">HCP {player.handicapIndex}</div>
                </div>
                {diff != null && (
                  <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${
                    diff <= -2 ? 'bg-ep-orange/30 text-ep-orange' :
                    diff === -1 ? 'bg-ep-orange/15 text-ep-orange/80' :
                    diff === 0 ? 'bg-ep-green/15 text-ep-green' :
                    'bg-ep-silver/20 text-ep-muted'
                  }`}>
                    {diff <= -2 ? 'Eagle+' : diff === -1 ? 'Birdie' : diff === 0 ? 'Par' : `+${diff}`}
                  </span>
                )}
              </div>
              <ScoreStepper
                name={player.name}
                value={score}
                par={holeInfo.par}
                onChange={v => setScore(player.id, currentHole, v)}
              />
            </div>
          );
        })}
      </div>

      {/* Running totals */}
      {info.players.some(p => Object.keys(holes[p.id] ?? {}).length > 0) && (
        <div className="bg-ep-sand/60 border-t border-ep-silver/20 px-4 py-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-ep-muted">
                <th className="text-left font-normal pb-0.5">Player</th>
                <th className="text-center font-normal pb-0.5 w-10">Out</th>
                <th className="text-center font-normal pb-0.5 w-10">In</th>
                <th className="text-center font-semibold pb-0.5 w-10 text-ep-green/80">Tot</th>
              </tr>
            </thead>
            <tbody>
              {info.players.map(p => {
                const front = allHoleNums.filter(n => n <= 9).reduce((s, n) => s + (holes[p.id]?.[String(n)] ?? 0), 0);
                const back = allHoleNums.filter(n => n >= 10).reduce((s, n) => s + (holes[p.id]?.[String(n)] ?? 0), 0);
                const hasFront = allHoleNums.filter(n => n <= 9).some(n => holes[p.id]?.[String(n)] != null);
                const hasBack = allHoleNums.filter(n => n >= 10).some(n => holes[p.id]?.[String(n)] != null);
                return (
                  <tr key={p.id}>
                    <td className="py-0.5 text-ep-green/80 font-medium">{p.name.split(' ')[0]}</td>
                    <td className="py-0.5 text-center text-ep-muted">{hasFront ? front : '—'}</td>
                    <td className="py-0.5 text-center text-ep-muted">{hasBack ? back : '—'}</td>
                    <td className="py-0.5 text-center font-bold text-ep-green">{hasFront || hasBack ? front + back : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Navigation */}
      <div className="sticky bottom-0 bg-ep-cream border-t border-ep-silver/20 px-4 py-3 flex gap-2">
        <button
          onClick={() => currentIdx > 0 && goToHole(allHoleNums[currentIdx - 1])}
          disabled={currentIdx === 0}
          className="btn-secondary flex-1 min-h-[44px] disabled:opacity-30"
        >
          <ChevronLeft size={16} /> Prev
        </button>

        {isLastHole ? (
          <button onClick={handleReview} className="btn-primary flex-1 min-h-[44px]">
            <CheckCircle size={16} /> Review & Submit
          </button>
        ) : (
          <button
            onClick={() => goToHole(allHoleNums[currentIdx + 1])}
            className={`flex-1 min-h-[44px] ${holeComplete ? 'btn-primary ring-4 ring-ep-orange/40 font-bold' : 'btn-secondary'}`}
          >
            {holeComplete ? 'Next hole' : 'Next'} <ChevronRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

function SaveChip({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  const cls = status === 'saved' || status === 'saving'
    ? 'bg-ep-cream/20 text-ep-cream'
    : 'bg-ep-orange text-ep-cream';
  const base = `inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${cls}`;
  const content = (
    <>
      {status === 'saving' && <Loader2 size={12} className="animate-spin" />}
      {STATUS_LABEL[status]}
    </>
  );
  if (status === 'retry' || status === 'offline') {
    return <button onClick={onRetry} className={`${base} min-h-[24px]`}>{content}</button>;
  }
  return <span className={base} role="status">{content}</span>;
}

// ── Review Screen ─────────────────────────────────────────────────────────────
function ReviewScreen({
  info,
  holes,
  onEdit,
  onJump,
  onSubmit,
  submitting,
  error,
  saveStatus,
  onRetrySave,
}: {
  info: GroupScoringInfo;
  holes: Holes;
  onEdit: () => void;
  onJump: (hole: number) => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string;
  saveStatus: SaveStatus;
  onRetrySave: () => void;
}) {
  const [ackMissing, setAckMissing] = useState(false);
  const allHoleNums = info.holes.length > 0
    ? info.holes.map(h => h.number)
    : Array.from({ length: 18 }, (_, i) => i + 1);

  const missingScores = info.players.flatMap(p =>
    allHoleNums.filter(n => holes[p.id]?.[String(n)] == null).map(n => ({ player: p.name, hole: n }))
  );
  const missingHoles = Array.from(new Set(missingScores.map(m => m.hole))).sort((a, b) => a - b);
  const canSubmit = missingScores.length === 0 || ackMissing;

  return (
    <div className="max-w-lg mx-auto min-h-screen flex flex-col">
      <div className="bg-ep-green text-ep-cream px-2 py-2 flex items-center gap-2 sticky top-0 z-10">
        <button onClick={onEdit} aria-label="Back to entry" className="w-11 h-11 flex items-center justify-center hover:text-ep-cream/80">
          <ChevronLeft size={22} />
        </button>
        <div className="flex-1">
          <div className="font-heading font-semibold">Review Scorecard</div>
          <div className="text-xs text-ep-cream/70">{info.courseName} · Group {info.groupNumber}</div>
        </div>
        <div className="pr-2"><SaveChip status={saveStatus} onRetry={onRetrySave} /></div>
      </div>

      <div className="flex-1 px-4 py-4 overflow-auto">
        {missingScores.length > 0 && (
          <div className="bg-ep-orange/10 border border-ep-orange/40 rounded-lg p-3 mb-4 text-sm text-ep-orange">
            <div className="font-semibold mb-1">Missing scores</div>
            <div className="flex flex-wrap gap-2 mb-2">
              {missingHoles.map(n => (
                <button
                  key={n}
                  onClick={() => onJump(n)}
                  className="min-h-[44px] min-w-[44px] px-3 rounded-lg border border-ep-orange/60 bg-ep-cream text-ep-orange font-medium underline"
                >
                  Hole {n}
                </button>
              ))}
            </div>
            {missingScores.map((m, i) => (
              <div key={i}>{m.player} · Hole {m.hole}</div>
            ))}
            <label className="flex items-start gap-2 mt-3 min-h-[44px] cursor-pointer text-ep-green">
              <input
                type="checkbox"
                checked={ackMissing}
                onChange={e => setAckMissing(e.target.checked)}
                className="mt-1 w-5 h-5"
              />
              <span>I understand some holes are missing and want to submit anyway.</span>
            </label>
          </div>
        )}

        {/* Scorecard table */}
        <div className="card overflow-x-auto mb-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-ep-sand">
                <th className="text-left px-3 py-2 font-medium text-ep-muted">Player</th>
                {allHoleNums.map(n => (
                  <th key={n} className="px-1 py-2 text-center text-ep-muted font-normal">{n}</th>
                ))}
                <th className="px-2 py-2 text-center font-medium text-ep-green/80">Tot</th>
              </tr>
            </thead>
            <tbody>
              {info.players.map(player => {
                const scoredNums = allHoleNums.filter(n => holes[player.id]?.[String(n)] != null);
                const total = scoredNums.reduce((sum, n) => sum + holes[player.id][String(n)], 0);
                const isComplete = scoredNums.length === allHoleNums.length;
                return (
                  <tr key={player.id} className="border-t border-ep-silver/20">
                    <td className="px-3 py-2 font-medium text-ep-green whitespace-nowrap">{player.name}</td>
                    {allHoleNums.map(n => {
                      const s = holes[player.id]?.[String(n)];
                      const hInfo = info.holes.find(h => h.number === n);
                      const diff = s != null && hInfo ? s - hInfo.par : null;
                      return (
                        <td key={n} className="px-1 py-2 text-center">
                          <span className={`inline-block w-5 h-5 rounded text-center leading-5 ${
                            s == null ? 'text-ep-muted/80' :
                            diff != null && diff <= -2 ? 'bg-ep-orange/30 font-bold' :
                            diff === -1 ? 'bg-ep-orange/15' :
                            diff === 0 ? 'bg-ep-green/10' :
                            ''
                          }`}>
                            {s ?? '–'}
                          </span>
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-center font-bold text-ep-green">
                      {scoredNums.length === 0 ? '–' : isComplete ? total : `${total}*`}
                    </td>
                  </tr>
                );
              })}
              {/* Par row */}
              <tr className="border-t border-ep-silver/30 bg-ep-sand">
                <td className="px-3 py-1 text-ep-muted text-xs">Par</td>
                {allHoleNums.map(n => {
                  const hInfo = info.holes.find(h => h.number === n);
                  return <td key={n} className="px-1 py-1 text-center text-ep-muted">{hInfo?.par ?? 4}</td>;
                })}
                <td className="px-2 py-1 text-center text-ep-green/80 font-medium">{info.par}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="text-xs text-ep-muted text-center mb-1">
          Compare with your paper scorecard before submitting. The admin will do a final review.
        </p>
        {missingScores.length > 0 && (
          <p className="text-xs text-ep-orange text-center mb-4">* Partial total — some holes not yet scored.</p>
        )}
        {error && (
          <div role="alert" className="bg-ep-orange/10 border border-ep-orange/40 rounded-lg p-3 text-sm text-ep-orange flex items-start gap-2">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="sticky bottom-0 bg-ep-cream border-t border-ep-silver/20 px-4 py-3 flex gap-2">
        <button onClick={onEdit} className="btn-secondary flex-1 min-h-[44px]">Edit Scores</button>
        <button
          onClick={onSubmit}
          disabled={submitting || !canSubmit}
          className="btn-primary flex-1 min-h-[44px] disabled:opacity-50"
        >
          {submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          {error ? 'Retry submit' : missingScores.length > 0 ? 'Submit with missing holes' : 'Submit Scorecard'}
        </button>
      </div>
    </div>
  );
}

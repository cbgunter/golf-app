import { useEffect, useMemo, useState } from 'react';
import { roundsApi, Round, Player } from '@shared/client';
import toast from 'react-hot-toast';
import { Plus, Save, X, Loader2, Shuffle, ArrowLeftRight } from 'lucide-react';

type GroupEdit = { groupNumber: number; teeTime: string; playerIds: string[]; startingHole?: number };
type StartFormat = 'sequential' | 'shotgun';
type FillOrder = 'listed' | 'random' | 'balanced';
// A tapped player: sitting in group `g`, or unassigned when g === null.
type Selection = { pid: string; g: number | null };

export function convertTo24h(display: string): string {
  if (!display) return '';
  const match = display.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return '';
  let h = parseInt(match[1], 10);
  const m = match[2];
  const period = match[3].toUpperCase();
  if (period === 'AM' && h === 12) h = 0;
  if (period === 'PM' && h !== 12) h += 12;
  return `${String(h).padStart(2, '0')}:${m}`;
}

export function convertTo12h(time24: string): string {
  if (!time24) return '';
  const [hStr, mStr] = time24.split(':');
  let h = parseInt(hStr, 10);
  const period = h >= 12 ? 'PM' : 'AM';
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return `${h}:${mStr} ${period}`;
}

function addMinutes(time24: string, mins: number): string {
  const [h, m] = time24.split(':').map(Number);
  const total = (((h * 60 + m + mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Snake draft by handicap index: low → high across groups, then back. */
function snakeByHandicap(ids: string[], players: Player[], groupCount: number): string[][] {
  const hcp = (id: string) => players.find(p => p.id === id)?.handicapIndex ?? 99;
  const sorted = [...ids].sort((a, b) => hcp(a) - hcp(b));
  const out: string[][] = Array.from({ length: groupCount }, () => []);
  sorted.forEach((id, i) => {
    const row = Math.floor(i / groupCount);
    const col = i % groupCount;
    out[row % 2 === 0 ? col : groupCount - 1 - col].push(id);
  });
  return out;
}

const snapshot = (format: StartFormat, groups: GroupEdit[]) => JSON.stringify({ format, groups });

export default function TeeSheetEditor({
  round, players, poolIds, onSaved, onDirtyChange,
}: {
  round: Round;
  players: Player[];
  /** Players eligible for this tee sheet (tournament players, withdrawn excluded). */
  poolIds: string[];
  onSaved: (updated: Round) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const initial = useMemo(() => ({
    format: (round.startFormat ?? 'sequential') as StartFormat,
    groups: (round.teeTimeGroups ?? []).map(g => ({ ...g })) as GroupEdit[],
  }), [round.startFormat, round.teeTimeGroups]);

  const [startFormat, setStartFormat] = useState<StartFormat>(initial.format);
  const [groups, setGroups] = useState<GroupEdit[]>(initial.groups);
  const [savedSnap, setSavedSnap] = useState(() => snapshot(initial.format, initial.groups));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);

  // Auto-fill options
  const [fillOpen, setFillOpen] = useState(false);
  const [groupSize, setGroupSize] = useState('4');
  const [firstTime, setFirstTime] = useState('08:00');
  const [interval, setIntervalMins] = useState('10');
  const [firstHole, setFirstHole] = useState('1');
  const [order, setOrder] = useState<FillOrder>('listed');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const dirty = snapshot(startFormat, groups) !== savedSnap;

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Warn before closing/reloading the tab while there are unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const assignedIds = new Set(groups.flatMap(g => g.playerIds));
  const unassigned = poolIds.filter(pid => !assignedIds.has(pid));
  const nameOf = (pid: string) => players.find(p => p.id === pid)?.name ?? null;

  function updateGroup(gIdx: number, patch: Partial<GroupEdit>) {
    setGroups(gs => gs.map((g, i) => (i === gIdx ? { ...g, ...patch } : g)));
  }

  // ── Swap / move ──
  function tapPlayer(pid: string, g: number | null) {
    if (!selected) { setSelected({ pid, g }); return; }
    if (selected.pid === pid) { setSelected(null); return; }
    // Swap selected with tapped player.
    setGroups(gs => gs.map((grp, i) => {
      if (selected.g === i && g === i) {
        return { ...grp, playerIds: grp.playerIds.map(x => (x === selected.pid ? pid : x === pid ? selected.pid : x)) };
      }
      if (selected.g === i) return { ...grp, playerIds: grp.playerIds.map(x => (x === selected.pid ? pid : x)) };
      if (g === i) return { ...grp, playerIds: grp.playerIds.map(x => (x === pid ? selected.pid : x)) };
      return grp;
    }));
    setSelected(null);
  }

  function moveSelectedTo(gIdx: number) {
    if (!selected) return;
    const pid = selected.pid;
    setGroups(gs => gs.map((grp, i) => {
      const without = grp.playerIds.filter(x => x !== pid);
      return i === gIdx ? { ...grp, playerIds: [...without, pid] } : { ...grp, playerIds: without };
    }));
    setSelected(null);
  }

  function removeFromGroup(gIdx: number, pid: string) {
    updateGroup(gIdx, { playerIds: groups[gIdx].playerIds.filter(x => x !== pid) });
    if (selected?.pid === pid) setSelected(null);
  }

  // ── Auto-fill ──
  function runAutoFill() {
    const size = Math.max(1, Math.floor(Number(groupSize)) || 4);
    const gap = Math.max(0, Math.floor(Number(interval)) || 0);
    const hole0 = Math.min(18, Math.max(1, Math.floor(Number(firstHole)) || 1));
    if (poolIds.length === 0) { setError('Add players to the tournament before auto-filling groups.'); return; }
    if (startFormat === 'sequential' && !firstTime) { setError('Enter a first tee time.'); return; }

    const groupCount = Math.ceil(poolIds.length / size);
    let buckets: string[][];
    if (order === 'balanced') {
      buckets = snakeByHandicap(poolIds, players, groupCount);
    } else {
      const list = order === 'random' ? shuffled(poolIds) : poolIds;
      buckets = Array.from({ length: groupCount }, (_, i) => list.slice(i * size, (i + 1) * size));
    }
    const time0 = firstTime || '08:00';
    setGroups(buckets.map((playerIds, i) => ({
      groupNumber: i + 1,
      teeTime: convertTo12h(startFormat === 'shotgun' ? time0 : addMinutes(time0, i * gap)),
      playerIds,
      ...(startFormat === 'shotgun' ? { startingHole: ((hole0 - 1 + i) % 18) + 1 } : {}),
    })));
    setSelected(null);
    setError(null);
    setConfirmReplace(false);
    setFillOpen(false);
  }

  function requestAutoFill() {
    if (groups.some(g => g.playerIds.length > 0)) setConfirmReplace(true);
    else runAutoFill();
  }

  // ── Save ──
  async function handleSave() {
    const empty = groups.filter(g => g.playerIds.length === 0);
    if (empty.length > 0) {
      setError(`Pairing${empty.length > 1 ? 's' : ''} ${empty.map(g => g.groupNumber).join(', ')} ${empty.length > 1 ? 'have' : 'has'} no players.`);
      return;
    }
    const all = groups.flatMap(g => g.playerIds);
    const dupes = all.filter((id, i) => all.indexOf(id) !== i);
    if (dupes.length > 0) {
      setError(`Players assigned to multiple pairings: ${dupes.map(pid => nameOf(pid) ?? pid).join(', ')}.`);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const updated = await roundsApi.update(round.id, { startFormat, teeTimeGroups: groups } as any);
      setSavedSnap(snapshot(startFormat, groups));
      onSaved(updated);
      toast.success('Tee sheet saved');
    } catch (e: any) {
      setError(e.message ?? 'Could not save the tee sheet.');
    } finally {
      setSaving(false);
    }
  }

  const chipBase = 'flex items-center gap-1 text-xs rounded-full transition-colors';
  const selectedRing = 'ring-2 ring-ch-orange';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="label mb-1.5">Start Format</p>
          <div className="flex rounded-lg border border-ch-silver/30 overflow-hidden w-fit text-sm">
            {(['sequential', 'shotgun'] as const).map(fmt => (
              <button
                key={fmt}
                type="button"
                onClick={() => setStartFormat(fmt)}
                className={`px-4 py-1.5 font-medium capitalize transition-colors ${
                  startFormat === fmt ? 'bg-ch-green text-ch-cream' : 'bg-ch-cream text-ch-muted hover:bg-ch-sand'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {dirty && (
            <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-300 px-2 py-1 rounded-full" role="status">
              Unsaved changes
            </span>
          )}
          <button type="button" onClick={() => setFillOpen(o => !o)} className="btn-secondary text-xs">
            <Shuffle size={13} /> Auto-fill groups
          </button>
        </div>
      </div>

      {/* Auto-fill panel */}
      {fillOpen && (
        <div className="bg-ch-cream rounded-lg border border-ch-silver/30 p-3 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="label">Group size</label>
              <input className="input" type="number" min="1" max="8" value={groupSize} onChange={e => setGroupSize(e.target.value)} />
            </div>
            <div>
              <label className="label">First tee time</label>
              <input className="input" type="time" value={firstTime} onChange={e => setFirstTime(e.target.value)} />
            </div>
            {startFormat === 'sequential' ? (
              <div>
                <label className="label">Interval (min)</label>
                <input className="input" type="number" min="0" max="60" value={interval} onChange={e => setIntervalMins(e.target.value)} />
              </div>
            ) : (
              <div>
                <label className="label">First hole</label>
                <input className="input" type="number" min="1" max="18" value={firstHole} onChange={e => setFirstHole(e.target.value)} />
              </div>
            )}
            <div>
              <label className="label">Order</label>
              <select className="input" value={order} onChange={e => setOrder(e.target.value as FillOrder)}>
                <option value="listed">As listed</option>
                <option value="random">Random</option>
                <option value="balanced">Balanced by handicap</option>
              </select>
            </div>
          </div>
          <p className="text-xs text-ch-muted">
            {startFormat === 'shotgun'
              ? 'Shotgun: every group tees off at the first tee time; each group gets the next starting hole.'
              : 'Each group tees off one interval after the previous.'}
            {order === 'balanced' && ' Balanced uses a snake draft by handicap index.'}
            {' '}Nothing is saved until you press Save Tee Sheet.
          </p>
          {confirmReplace ? (
            <div role="alertdialog" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-ch-green">
              <p>This replaces the current pairings (not yet saved). Continue?</p>
              <div className="flex gap-2 mt-2">
                <button type="button" onClick={runAutoFill} className="btn-primary text-xs">Replace pairings</button>
                <button type="button" onClick={() => setConfirmReplace(false)} className="btn-secondary text-xs">Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={requestAutoFill} className="btn-primary text-xs">
              <Shuffle size={13} /> Fill {poolIds.length} player{poolIds.length !== 1 ? 's' : ''}
            </button>
          )}
        </div>
      )}

      {selected && (
        <div className="flex items-center justify-between gap-2 text-xs bg-ch-orange/10 border border-ch-orange/40 text-ch-green rounded-lg px-3 py-2" role="status">
          <span className="flex items-center gap-1.5">
            <ArrowLeftRight size={13} />
            Selected <strong>{nameOf(selected.pid)}</strong> — tap another player to swap, or a pairing's "Move here".
          </span>
          <button type="button" onClick={() => setSelected(null)} className="underline shrink-0">Cancel</button>
        </div>
      )}

      <div className="space-y-3">
        {groups.map((group, gIdx) => (
          <div key={gIdx} className="bg-ch-cream rounded-lg border border-ch-silver/30 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-sm font-semibold text-ch-green">Pairing {group.groupNumber}</span>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  className="input py-1 text-sm w-32"
                  value={convertTo24h(group.teeTime)}
                  onChange={e => updateGroup(gIdx, { teeTime: convertTo12h(e.target.value) })}
                />
                {startFormat === 'shotgun' && (
                  <input
                    type="number" min="1" max="18"
                    placeholder="Hole #"
                    className="input py-1 text-sm w-24"
                    value={group.startingHole ?? ''}
                    onChange={e => updateGroup(gIdx, { startingHole: e.target.value ? Number(e.target.value) : undefined })}
                  />
                )}
                <button
                  type="button"
                  title="Delete pairing"
                  onClick={() => setGroups(gs => gs.filter((_, i) => i !== gIdx).map((grp, i) => ({ ...grp, groupNumber: i + 1 })))}
                  className="p-1 text-ch-muted/80 hover:text-red-400"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 min-h-[28px] items-center">
              {group.playerIds.map(pid => {
                const name = nameOf(pid);
                if (!name) return null;
                const isSel = selected?.pid === pid;
                return (
                  <span key={pid} className={`${chipBase} bg-ch-green/10 text-ch-green ${isSel ? selectedRing : ''}`}>
                    <button
                      type="button"
                      title={selected ? 'Swap with selected player' : 'Select to swap or move'}
                      aria-pressed={isSel}
                      onClick={() => tapPlayer(pid, gIdx)}
                      className="pl-2.5 pr-1 py-1 hover:text-ch-orange"
                    >
                      {name}
                    </button>
                    <button
                      type="button"
                      title={`Remove ${name} from pairing`}
                      aria-label={`Remove ${name} from pairing ${group.groupNumber}`}
                      onClick={() => removeFromGroup(gIdx, pid)}
                      className="pr-2 pl-0.5 py-1 hover:text-red-700"
                    >
                      <X size={11} />
                    </button>
                  </span>
                );
              })}
              {group.playerIds.length === 0 && <span className="text-xs text-ch-muted italic">No players yet</span>}
              {selected && selected.g !== gIdx && (
                <button type="button" onClick={() => moveSelectedTo(gIdx)} className="text-xs text-ch-orange font-semibold underline px-1.5 py-1">
                  Move here
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setGroups(gs => [...gs, { groupNumber: gs.length + 1, teeTime: '', playerIds: [] }])}
        className="btn-secondary text-xs"
      >
        <Plus size={13} /> Add Pairing
      </button>

      {unassigned.length > 0 && (
        <div>
          <p className="label mb-1.5">Unassigned Players — tap to select, or use + to add to a pairing</p>
          <div className="flex flex-wrap gap-1.5">
            {unassigned.map(pid => {
              const name = nameOf(pid);
              if (!name) return null;
              return (
                <UnassignedChip
                  key={pid}
                  name={name}
                  selected={selected?.pid === pid}
                  groups={groups}
                  onSelect={() => tapPlayer(pid, null)}
                  onAssign={gIdx => updateGroup(gIdx, { playerIds: [...groups[gIdx].playerIds, pid] })}
                />
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
      )}

      <div className="flex items-center justify-end gap-3 pt-1 border-t border-ch-silver/20">
        {dirty && <span className="text-xs text-amber-700 font-medium">Unsaved changes</span>}
        <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save Tee Sheet
        </button>
      </div>
    </div>
  );
}

function UnassignedChip({
  name, selected, groups, onSelect, onAssign,
}: {
  name: string;
  selected: boolean;
  groups: { groupNumber: number; teeTime: string }[];
  onSelect: () => void;
  onAssign: (groupIdx: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <span className={`flex items-center bg-ch-sand text-ch-green text-xs rounded-full ${selected ? 'ring-2 ring-ch-orange' : ''}`}>
        <button type="button" aria-pressed={selected} onClick={onSelect} className="pl-2.5 pr-1 py-1 hover:text-ch-orange">
          {name}
        </button>
        {groups.length > 0 && (
          <button
            type="button"
            aria-label={`Add ${name} to a pairing`}
            onClick={() => setOpen(o => !o)}
            className="pr-2 pl-0.5 py-1 hover:text-ch-orange"
          >
            <Plus size={11} />
          </button>
        )}
      </span>
      {open && (
        <div className="absolute top-full left-0 mt-1 z-20 bg-ch-cream border border-ch-silver/30 rounded-lg shadow-md min-w-[130px]">
          {groups.map((g, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => { onAssign(idx); setOpen(false); }}
              className="block w-full text-left px-3 py-2 text-xs hover:bg-ch-sand text-ch-green first:rounded-t-lg last:rounded-b-lg"
            >
              Group {g.groupNumber}{g.teeTime ? ` · ${g.teeTime}` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

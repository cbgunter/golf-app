import type { Round, DraftScorecard } from '@shared/client';

type GroupState = 'not-started' | 'in-progress' | 'submitted' | 'confirmed';

interface Props {
  round: Pick<Round, 'teeTimeGroups' | 'holes'>;
  drafts: DraftScorecard[];
  /** Player ids that already have a confirmed score in this round. */
  scoredPlayerIds?: Set<string>;
  compact?: boolean;
}

export function groupProgress(
  group: { groupNumber: number; playerIds: string[] },
  round: Pick<Round, 'holes'>,
  drafts: DraftScorecard[],
  scoredPlayerIds?: Set<string>
): { state: GroupState; holesEntered: number; totalHoles: number } {
  const totalHoles = round.holes?.length || 18;
  const draft = drafts.find(d => d.groupNumber === group.groupNumber);
  const holesEntered = draft
    ? Math.max(0, ...group.playerIds.map(pid => Object.values(draft.holes[pid] ?? {}).filter(v => Number(v) > 0).length))
    : 0;
  const allScored = !!scoredPlayerIds && group.playerIds.length > 0 && group.playerIds.every(p => scoredPlayerIds.has(p));
  if (draft?.status === 'confirmed' || allScored) return { state: 'confirmed', holesEntered: totalHoles, totalHoles };
  if (draft?.status === 'submitted') return { state: 'submitted', holesEntered, totalHoles };
  if (holesEntered > 0) return { state: 'in-progress', holesEntered, totalHoles };
  return { state: 'not-started', holesEntered: 0, totalHoles };
}

const STYLE: Record<GroupState, string> = {
  'not-started': 'bg-ep-sand text-ep-muted border-ep-silver/40',
  'in-progress': 'bg-ep-orange/10 text-ep-green border-ep-orange/40',
  submitted: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  confirmed: 'bg-ep-green/10 text-ep-green border-ep-green/30',
};

export default function RoundProgressStrip({ round, drafts, scoredPlayerIds, compact }: Props) {
  const groups = round.teeTimeGroups ?? [];
  if (groups.length === 0) {
    return <p className="text-xs text-ep-muted">No groups set up yet.</p>;
  }
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Group progress">
      {groups.map(g => {
        const p = groupProgress(g, round, drafts, scoredPlayerIds);
        const text =
          p.state === 'not-started' ? 'Not started'
          : p.state === 'in-progress' ? `${p.holesEntered}/${p.totalHoles}`
          : p.state === 'submitted' ? 'Submitted'
          : 'Confirmed';
        const icon = p.state === 'confirmed' ? '✓ ' : p.state === 'submitted' ? '● ' : '';
        return (
          <li key={g.groupNumber} className={`text-xs border rounded-md px-2 py-1 ${STYLE[p.state]}`}>
            <span className="font-semibold">{compact ? `G${g.groupNumber}` : `Group ${g.groupNumber}`}</span>{' '}
            <span>{icon}{text}</span>
          </li>
        );
      })}
    </ul>
  );
}

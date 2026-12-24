import { Link } from 'react-router-dom';
import type { Round, DraftScorecard, Tournament } from '@shared/client';
import type { EventStateInfo } from '../lib/eventState';
import RoundProgressStrip from './RoundProgressStrip';

export interface TournamentEventData {
  tournament: Tournament;
  rounds: Round[];
  drafts: DraftScorecard[];
  info: EventStateInfo;
  to: string;
  /** True when rounds/drafts could not be loaded; state is a best guess. */
  degraded: boolean;
}

export default function AttentionRow({ data }: { data: TournamentEventData }) {
  const { tournament: t, rounds, drafts, info, to, degraded } = data;
  const activeRounds = rounds.filter(r => r.status === 'in_progress' || (r.teeTimeGroups?.length && r.status !== 'completed'));
  return (
    <div className={`px-5 py-4 ${info.urgent ? 'border-l-4 border-ch-orange' : 'border-l-4 border-transparent'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ch-green">{t.name}</span>
            <span className={info.urgent ? 'badge-gold' : 'badge-gray'}>{info.label}</span>
          </div>
          <p className="text-sm text-ch-muted mt-1">
            {degraded ? 'Could not load round details. Open the tournament to check.' : info.description}
          </p>
          {!degraded && activeRounds.length > 0 && (
            <div className="mt-2 space-y-2">
              {activeRounds.map(r => (
                <div key={r.id}>
                  {activeRounds.length > 1 && <div className="text-xs text-ch-muted mb-1">{r.courseName}</div>}
                  <RoundProgressStrip
                    round={r}
                    drafts={drafts.filter(d => d.roundId === r.id)}
                    compact
                  />
                </div>
              ))}
            </div>
          )}
        </div>
        <Link to={to} className={`${info.urgent ? 'btn-primary' : 'btn-secondary'} shrink-0 min-h-[44px] sm:min-h-0`}>
          {info.cta}
        </Link>
      </div>
    </div>
  );
}

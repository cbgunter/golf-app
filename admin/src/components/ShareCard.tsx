import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { PUBLIC_ORIGIN } from '../lib/publicUrl';
import ShareQr from './ShareQr';

function CopyRow({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div>
      <p className="label mb-1">{label}</p>
      <div className="flex items-center gap-2">
        <input className="input flex-1 min-w-0 text-xs" readOnly value={url} onFocus={e => e.currentTarget.select()} />
        <button type="button" onClick={copy} className="btn-secondary text-xs shrink-0" aria-live="polite">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {failed && <p className="text-xs text-red-700 mt-1">Could not copy automatically — select the link and copy it.</p>}
    </div>
  );
}

export default function ShareCard({ tournamentId }: { tournamentId: string }) {
  const leaderboardUrl = `${PUBLIC_ORIGIN}/tournament/${tournamentId}`;
  const scoringUrl = `${PUBLIC_ORIGIN}/tournament/${tournamentId}/score`;
  return (
    <div className="card p-4 sm:p-5">
      <h2 className="font-semibold text-ep-green mb-3 text-sm uppercase tracking-wide">Share</h2>
      <div className="flex flex-col sm:flex-row gap-4 sm:items-start">
        <div className="flex-1 min-w-0 space-y-3">
          <CopyRow label="Public leaderboard" url={leaderboardUrl} />
          <CopyRow label="Scoring link (send to scorekeepers)" url={scoringUrl} />
        </div>
        <div className="shrink-0 flex flex-col items-center gap-1">
          <ShareQr value={scoringUrl} label="QR code for the scoring link" />
          <span className="text-xs text-ep-muted">Scan to open scoring</span>
        </div>
      </div>
    </div>
  );
}

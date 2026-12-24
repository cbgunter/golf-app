import { Minus, Plus } from 'lucide-react';

const MIN = 1;
const MAX = 15;

interface Props {
  name: string;
  value: number | undefined;
  par: number;
  onChange: (value: number) => void;
}

/** Per-player stepper: big −/+ around the value, plus Par−1..Par+2 quick buttons. */
export default function ScoreStepper({ name, value, par, onChange }: Props) {
  const clamp = (n: number) => Math.max(MIN, Math.min(MAX, n));
  // First tap on an empty hole defaults to par.
  const step = (delta: number) => onChange(value == null ? clamp(par) : clamp(value + delta));
  const quick = [par - 1, par, par + 1, par + 2].filter(n => n >= MIN);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-label={`Decrease ${name} score`}
          onClick={() => step(-1)}
          className="w-12 h-12 min-w-[44px] min-h-[44px] rounded-lg border-2 border-ep-silver/50 bg-ep-cream text-ep-green flex items-center justify-center active:bg-ep-sand"
        >
          <Minus size={22} />
        </button>
        <div
          className={`flex-1 text-center text-4xl font-heading font-extrabold ${value == null ? 'text-ep-muted' : 'text-ep-green'}`}
          aria-live="polite"
        >
          {value ?? '–'}
        </div>
        <button
          type="button"
          aria-label={`Increase ${name} score`}
          onClick={() => step(1)}
          className="w-12 h-12 min-w-[44px] min-h-[44px] rounded-lg border-2 border-ep-silver/50 bg-ep-cream text-ep-green flex items-center justify-center active:bg-ep-sand"
        >
          <Plus size={22} />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {quick.map(n => {
          const label = n === par ? 'Par' : n < par ? `Par${n - par}` : `Par+${n - par}`;
          const selected = value === n;
          return (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              className={`min-h-[44px] rounded-lg text-xs font-medium border-2 transition-colors ${
                selected
                  ? 'bg-ep-green text-ep-cream border-ep-green'
                  : 'bg-ep-cream text-ep-green border-ep-silver/50 active:bg-ep-sand'
              }`}
            >
              <div className="text-base font-bold leading-none">{n}</div>
              <div>{label}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

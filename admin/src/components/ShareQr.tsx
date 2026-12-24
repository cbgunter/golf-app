import { useMemo } from 'react';
import { encodeQr } from '../lib/qr';

/** SVG QR code for a short string (see lib/qr.ts). Renders nothing if it cannot be encoded. */
export default function ShareQr({ value, size = 160, label }: { value: string; size?: number; label?: string }) {
  const matrix = useMemo(() => {
    try { return encodeQr(value); } catch { return null; }
  }, [value]);
  if (!matrix) return null;
  const quiet = 4;
  const n = matrix.length + quiet * 2;
  const path: string[] = [];
  matrix.forEach((row, y) => {
    row.forEach((dark, x) => { if (dark) path.push(`M${x + quiet} ${y + quiet}h1v1h-1z`); });
  });
  return (
    <svg
      viewBox={`0 0 ${n} ${n}`}
      width={size}
      height={size}
      role="img"
      aria-label={label ?? `QR code for ${value}`}
      shapeRendering="crispEdges"
      className="rounded-md"
    >
      <rect width={n} height={n} fill="#ffffff" />
      <path d={path.join('')} fill="#002B30" />
    </svg>
  );
}

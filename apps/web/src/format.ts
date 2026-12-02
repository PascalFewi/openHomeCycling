/** Display helpers. Metric only for now. */

export function km(metres: number, digits = 1): string {
  return (metres / 1000).toFixed(digits);
}

export function kmh(metresPerSecond: number): string {
  return (metresPerSecond * 3.6).toFixed(1);
}

export function percent(fraction: number, digits = 1): string {
  const value = fraction * 100;
  // Avoid "-0.0".
  return (Math.abs(value) < 0.05 ? 0 : value).toFixed(digits);
}

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

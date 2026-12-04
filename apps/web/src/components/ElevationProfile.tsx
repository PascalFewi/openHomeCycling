import { useMemo } from 'react';
import { useI18n } from '../i18n/index.tsx';

const WIDTH = 1000;
const HEIGHT = 160;
const MAX_POINTS = 500;

/**
 * The route's elevation profile with the rider's position. Drawn as SVG in a fixed coordinate
 * space and stretched to the available width.
 */
export function ElevationProfile(props: {
  profile: readonly { distanceM: number; elevationM: number }[];
  distanceM: number;
}) {
  const { t, f } = useI18n();
  const { profile, distanceM } = props;

  const shape = useMemo(() => {
    const step = Math.max(1, Math.floor(profile.length / MAX_POINTS));
    const points = profile.filter((_, i) => i % step === 0 || i === profile.length - 1);
    const lengthM = profile.at(-1)!.distanceM;
    const elevations = points.map((p) => p.elevationM);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    // At least 50 m of height so a flat route does not look like the Alps.
    const range = Math.max(50, max - min);
    const x = (d: number) => (d / lengthM) * WIDTH;
    const y = (e: number) => HEIGHT - 8 - ((e - min) / range) * (HEIGHT - 24);
    const line = points.map((p) => `${x(p.distanceM).toFixed(1)},${y(p.elevationM).toFixed(1)}`);
    return {
      line: `M${line.join('L')}`,
      area: `M0,${HEIGHT}L${line.join('L')}L${WIDTH},${HEIGHT}Z`,
      min,
      max,
      lengthM,
      x,
      y,
      elevationAt: (d: number) => {
        let i = 1;
        while (i < profile.length - 1 && profile[i]!.distanceM < d) i++;
        const a = profile[i - 1]!;
        const b = profile[i]!;
        const t = Math.max(0, Math.min(1, (d - a.distanceM) / (b.distanceM - a.distanceM || 1)));
        return a.elevationM + t * (b.elevationM - a.elevationM);
      },
    };
  }, [profile]);

  const riderX = shape.x(Math.min(distanceM, shape.lengthM));
  const riderY = shape.y(shape.elevationAt(distanceM));

  return (
    <figure className="profile">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t.ride.profile(f.heightText(shape.min), f.heightText(shape.max))}
      >
        <path d={shape.area} className="profile-area" />
        <path d={shape.line} className="profile-line" vectorEffect="non-scaling-stroke" />
        <clipPath id="done">
          <rect x={0} y={0} width={riderX} height={HEIGHT} />
        </clipPath>
        <path d={shape.area} className="profile-done" clipPath="url(#done)" />
        <line
          x1={riderX}
          x2={riderX}
          y1={0}
          y2={HEIGHT}
          className="profile-rider-line"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx={riderX}
          cy={riderY}
          r={5}
          className="profile-rider"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption>
        <span>{f.heightText(shape.min)}</span>
        <span>{f.heightText(shape.max)}</span>
      </figcaption>
    </figure>
  );
}

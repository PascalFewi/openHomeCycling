import { type PowerUnit, powerZone, toFtpFraction, type WorkoutSegment } from '@ohc/core';
import { useId, useMemo } from 'react';
import { clock } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';

const WIDTH = 1000;
const HEIGHT = 200;
/** Free-ride parts are drawn at this share of FTP, hatched. */
const FREE_HEIGHT = 0.5;

/**
 * A workout as blocks coloured by power zone, the usual way workouts are drawn. Optionally shows
 * the rider's position and the power they actually rode.
 */
export function WorkoutGraph(props: {
  segments: readonly WorkoutSegment[];
  powerUnit: PowerUnit;
  ftpW: number;
  /** Seconds into the workout, to draw a position line. */
  elapsedS?: number;
  /** Power actually ridden, one value per second. */
  actualW?: readonly number[];
  /** Highlight the segments of one step, for the builder. */
  selectedStep?: number | null;
  height?: 'small' | 'large';
  label: string;
}) {
  const { t } = useI18n();
  const { segments, powerUnit, ftpW, elapsedS, actualW, selectedStep } = props;
  // Several graphs can be on one page; each needs its own pattern id.
  const hatchId = `free-hatch-${useId().replace(/[^\w-]/g, '')}`;

  const shape = useMemo(() => {
    const totalS = segments.reduce((sum, s) => sum + s.durationS, 0) || 1;
    const fraction = (value: number) => toFtpFraction(value, powerUnit, ftpW);
    const peak = Math.max(
      1.3,
      ...segments.flatMap((s) =>
        s.from === null || s.to === null ? [] : [fraction(s.from), fraction(s.to)],
      ),
    );
    const top = peak * 1.08;
    const x = (t: number) => (t / totalS) * WIDTH;
    const y = (f: number) => HEIGHT - (Math.max(0, f) / top) * HEIGHT;
    const blocks = segments.map((s) => {
      const x0 = x(s.startS);
      const x1 = x(s.startS + s.durationS);
      const free = s.from === null || s.to === null;
      const from = free ? FREE_HEIGHT : fraction(s.from!);
      const to = free ? FREE_HEIGHT : fraction(s.to!);
      return {
        key: s.index,
        stepIndex: s.stepIndex,
        free,
        zone: free ? 0 : powerZone((from + to) / 2),
        d: `M${x0.toFixed(2)},${HEIGHT}L${x0.toFixed(2)},${y(from).toFixed(2)}L${x1.toFixed(2)},${y(to).toFixed(2)}L${x1.toFixed(2)},${HEIGHT}Z`,
      };
    });
    return { totalS, x, y, blocks, ftpY: y(1) };
  }, [segments, powerUnit, ftpW]);

  const actualPath = useMemo(() => {
    if (!actualW || actualW.length < 2 || !(ftpW > 0)) return null;
    // At most about one point per horizontal unit.
    const step = Math.max(1, Math.floor(actualW.length / WIDTH));
    const points: string[] = [];
    for (let i = 0; i < actualW.length; i += step) {
      points.push(`${shape.x(i + 0.5).toFixed(1)},${shape.y(actualW[i]! / ftpW).toFixed(1)}`);
    }
    return `M${points.join('L')}`;
  }, [actualW, ftpW, shape]);

  const positionX = elapsedS === undefined ? null : shape.x(Math.min(elapsedS, shape.totalS));

  return (
    <figure className={`workout-graph ${props.height ?? 'large'}`}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={props.label}
      >
        <defs>
          <pattern
            id={hatchId}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="8" height="8" className="zone-free-bg" />
            <line x1="0" y1="0" x2="0" y2="8" className="zone-free-line" />
          </pattern>
        </defs>
        {shape.blocks.map((b) => (
          <path
            key={b.key}
            d={b.d}
            fill={b.free ? `url(#${hatchId})` : undefined}
            className={[
              b.free ? 'zone-free' : `zone-${b.zone}`,
              selectedStep !== undefined && selectedStep !== null && b.stepIndex !== selectedStep
                ? 'dimmed'
                : '',
            ].join(' ')}
          />
        ))}
        <line
          x1={0}
          x2={WIDTH}
          y1={shape.ftpY}
          y2={shape.ftpY}
          className="ftp-line"
          vectorEffect="non-scaling-stroke"
        />
        {actualPath && (
          <path d={actualPath} className="actual-power" vectorEffect="non-scaling-stroke" />
        )}
        {positionX !== null && (
          <line
            x1={positionX}
            x2={positionX}
            y1={0}
            y2={HEIGHT}
            className="workout-position"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <figcaption>
        <span>0:00</span>
        <span>{t.workouts.ftpLine(String(Math.round(ftpW)))}</span>
        <span>{clock(shape.totalS)}</span>
      </figcaption>
    </figure>
  );
}

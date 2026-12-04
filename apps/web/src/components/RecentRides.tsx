import { useCallback, useEffect, useState } from 'react';
import { clock } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';
import { downloadFit, downloadGpx } from '../ride/export.ts';
import { type RideItem, useStores } from '../storage/stores.ts';

const SHOWN = 10;

/** The last rides, in this browser or in the account, with downloads. */
export function RecentRides() {
  const { t, f, errorText } = useI18n();
  const stores = useStores();
  const [rides, setRides] = useState<RideItem[] | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    stores.rides.list().then(setRides, () => setRides([]));
  }, [stores]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    window.addEventListener('ohc:data-changed', refresh);
    return () => window.removeEventListener('ohc:data-changed', refresh);
  }, [refresh]);

  const withRide = (
    id: string,
    use: (ride: Awaited<ReturnType<typeof stores.rides.get>>) => void,
  ) => {
    setError(null);
    stores.rides.get(id).then(use, (e: unknown) => setError(errorText(e)));
  };

  if (!rides || rides.length === 0) return null;
  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">{t.history.title}</h2>
      {error && <p className="notice">{error}</p>}
      <ul className="history" aria-label={t.history.title}>
        {(all ? rides : rides.slice(0, SHOWN)).map((ride) => (
          <li key={ride.id}>
            <span>
              <strong>{ride.routeName}</strong>
              <span className="route-stats">
                {' '}
                {f.dateTime(ride.startedAt)} · {f.distanceText(ride.summary.distanceM)} ·{' '}
                {clock(ride.summary.movingS)} ·{' '}
                {t.history.average(f.number(ride.summary.avgPowerW))}
              </span>
            </span>
            <span className="actions">
              <button type="button" onClick={() => withRide(ride.id, downloadFit)}>
                FIT
              </button>
              {ride.hasTrack && (
                <button
                  type="button"
                  onClick={() =>
                    withRide(ride.id, (full) => {
                      if (full.track) downloadGpx({ ...full, track: full.track });
                    })
                  }
                >
                  GPX
                </button>
              )}
              <button
                type="button"
                className="link"
                aria-label={t.history.deleteRide(ride.routeName, f.dateTime(ride.startedAt))}
                onClick={() => void stores.rides.delete(ride.id).then(refresh)}
              >
                {t.common.delete}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {!all && rides.length > SHOWN && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          {t.history.showAll(rides.length)}
        </button>
      )}
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { clock, km } from '../format.ts';
import { downloadFit, downloadGpx } from '../ride/export.ts';
import { type RideItem, useStores } from '../storage/stores.ts';

const SHOWN = 10;

/** The last rides, in this browser or in the account, with downloads. */
export function RecentRides() {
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
    stores.rides
      .get(id)
      .then(use, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  if (!rides || rides.length === 0) return null;
  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">Recent rides</h2>
      {error && <p className="notice">{error}</p>}
      <ul className="history" aria-label="Recent rides">
        {(all ? rides : rides.slice(0, SHOWN)).map((ride) => (
          <li key={ride.id}>
            <span>
              <strong>{ride.routeName}</strong>
              <span className="route-stats">
                {' '}
                {ride.startedAt.toLocaleString()} · {km(ride.summary.distanceM)} km ·{' '}
                {clock(ride.summary.movingS)} · {Math.round(ride.summary.avgPowerW)} W average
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
                aria-label={`Delete the ride ${ride.routeName} of ${ride.startedAt.toLocaleString()}`}
                onClick={() => void stores.rides.delete(ride.id).then(refresh)}
              >
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>
      {!all && rides.length > SHOWN && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          Show all {rides.length} rides
        </button>
      )}
    </section>
  );
}

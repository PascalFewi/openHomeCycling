import { useCallback, useEffect, useState } from 'react';
import { clock, km } from '../format.ts';
import { downloadFit, downloadGpx } from '../ride/export.ts';
import { rideStore, type StoredRide } from '../storage/db.ts';

const SHOWN = 10;

/** The last rides kept in this browser, with downloads. */
export function RecentRides() {
  const [rides, setRides] = useState<StoredRide[] | null>(null);
  const [all, setAll] = useState(false);

  const refresh = useCallback(() => {
    rideStore.list().then(setRides, () => setRides([]));
  }, []);
  useEffect(refresh, [refresh]);

  if (!rides || rides.length === 0) return null;
  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">Recent rides</h2>
      <ul className="history" aria-label="Recent rides">
        {(all ? rides : rides.slice(0, SHOWN)).map((ride) => {
          const { track } = ride;
          return (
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
                <button type="button" onClick={() => downloadFit(ride)}>
                  FIT
                </button>
                {track && (
                  <button type="button" onClick={() => downloadGpx({ ...ride, track })}>
                    GPX
                  </button>
                )}
                <button
                  type="button"
                  className="link"
                  aria-label={`Delete the ride ${ride.routeName} of ${ride.startedAt.toLocaleString()}`}
                  onClick={() => void rideStore.delete(ride.id).then(refresh)}
                >
                  Delete
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {!all && rides.length > SHOWN && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          Show all {rides.length} rides
        </button>
      )}
    </section>
  );
}

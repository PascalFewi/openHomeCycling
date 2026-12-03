import { useCallback, useState } from 'react';

/** How the ride is shown: the flat map, or the camera following the rider in 3D. */
export type RideViewKind = 'map' | '3d';

const KEY = 'ohc.ride-view';

function load(): RideViewKind {
  try {
    return localStorage.getItem(KEY) === '3d' ? '3d' : 'map';
  } catch {
    return 'map';
  }
}

/**
 * The chosen view, remembered in this browser. Not part of the account's settings: whether 3D
 * runs well depends on the device.
 */
export function useRideView(): [RideViewKind, (view: RideViewKind) => void] {
  const [view, setView] = useState(load);
  const choose = useCallback((next: RideViewKind) => {
    setView(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Private browsing can refuse storage; the choice still applies for this ride.
    }
  }, []);
  return [view, choose];
}

import { createPhysicsParams, DEFAULT_BIKE, steadyStateSpeed } from '@ohc/core';

// A first sign of life from the engine until there is a ride screen.
const params = createPhysicsParams({ riderMassKg: 75, ...DEFAULT_BIKE });
const flatKmh = steadyStateSpeed(params, 200, 0) * 3.6;
const climbKmh = steadyStateSpeed(params, 200, 0.08) * 3.6;

export function App() {
  return (
    <main>
      <h1>openHomeCycling</h1>
      <p>Open-source indoor cycling on real Swiss roads.</p>
      <p>
        Nothing to ride yet. The engine is running, though: a 75 kg rider holding 200 W does{' '}
        {flatKmh.toFixed(1)} km/h on the flat and {climbKmh.toFixed(1)} km/h up an 8 % climb.
      </p>
    </main>
  );
}

import { packageName } from '@ohc/core';

export function App() {
  return (
    <main>
      <h1>openHomeCycling</h1>
      <p>Open-source indoor cycling on real Swiss roads.</p>
      <p>
        Nothing to ride yet. This is the empty app shell from milestone 0; the engine arrives in
        milestone 1.
      </p>
      <p className="meta">Workspace link check: {packageName}</p>
    </main>
  );
}

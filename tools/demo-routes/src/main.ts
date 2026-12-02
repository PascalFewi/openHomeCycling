/**
 * Builds the demo routes bundled with the web app.
 *
 * For each route the road geometry comes from BRouter (routing over OpenStreetMap data); the
 * shared route builder then adds swisstopo heights and corrects bridges and tunnels. The result
 * is written to apps/web/public/routes. Run it only when routes are added or changed:
 *
 *   pnpm --filter @ohc/demo-routes start
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoute, prepareRoute } from '@ohc/geo';
import { DEMO_ROUTES } from './routes.ts';

const OUTPUT = join(dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/routes');
const USER_AGENT =
  'openHomeCycling demo route builder (https://github.com/PascalFewi/openHomeCycling)';

const fetchWithAgent: typeof fetch = (input, init) =>
  fetch(input, { ...init, headers: { ...init?.headers, 'User-Agent': USER_AGENT } });

async function route(
  lonLats: readonly [number, number][],
): Promise<{ lat: number; lon: number }[]> {
  const query = lonLats.map(([lon, lat]) => `${lon},${lat}`).join('|');
  const url = `https://brouter.de/brouter?lonlats=${query}&profile=fastbike&alternativeidx=0&format=geojson`;
  const response = await fetchWithAgent(url);
  if (!response.ok)
    throw new Error(`BRouter answered ${response.status}: ${await response.text()}`);
  const geojson = (await response.json()) as {
    features: { geometry: { coordinates: [number, number, number?][] } }[];
  };
  return geojson.features[0]!.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
}

async function main(): Promise<void> {
  mkdirSync(OUTPUT, { recursive: true });
  const index = [];
  for (const demo of DEMO_ROUTES) {
    process.stdout.write(`${demo.id}: `);
    const built = await buildRoute(
      {
        id: demo.id,
        name: demo.name,
        description: demo.description,
        attribution: ['Road geometry © OpenStreetMap contributors, ODbL; routed with BRouter'],
        coordinates: await route(demo.waypoints),
      },
      { fetch: fetchWithAgent },
    );
    if (built.structureWarning) throw new Error(built.structureWarning);
    writeFileSync(join(OUTPUT, `${demo.id}.json`), JSON.stringify(built.file));

    const prepared = prepareRoute(built.file);
    const elevations = prepared.profile.map((p) => p.elevationM);
    let steepest = 0;
    for (let i = 10; i < elevations.length; i++) {
      steepest = Math.max(steepest, Math.abs(elevations[i]! - elevations[i - 10]!) / 100);
    }
    index.push({
      id: demo.id,
      name: demo.name,
      description: demo.description,
      lengthM: Math.round(prepared.lengthM),
      ascentM: Math.round(prepared.ascentM),
    });
    console.log(
      `${(prepared.lengthM / 1000).toFixed(1)} km, ascent ${prepared.ascentM.toFixed(0)} m` +
        ` (${elevations[0]!.toFixed(0)} → ${elevations.at(-1)!.toFixed(0)} m),` +
        ` steepest 100 m ${(steepest * 100).toFixed(1)} %, ${built.correctedStructures} bridges/tunnels`,
    );
  }
  writeFileSync(
    join(OUTPUT, 'index.json'),
    JSON.stringify({ version: 1, routes: index }, null, 2) + '\n',
  );
}

await main();

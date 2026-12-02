import { buildRoute, type RouteFile } from '@ohc/geo';
import { parseGpx } from '@ohc/formats';
import { elevationCache, routeStore } from '../storage/db.ts';

export interface RouteSummary {
  id: string;
  name: string;
  description?: string;
  lengthM: number;
  ascentM: number;
  source: 'demo' | 'imported';
}

const base = import.meta.env.BASE_URL;

export async function loadDemoIndex(): Promise<RouteSummary[]> {
  const response = await fetch(`${base}routes/index.json`);
  if (!response.ok) throw new Error(`Could not load the route list (${response.status})`);
  const index = (await response.json()) as { routes: Omit<RouteSummary, 'source'>[] };
  return index.routes.map((route) => ({ ...route, source: 'demo' }));
}

export async function loadRouteFile(summary: RouteSummary): Promise<RouteFile> {
  if (summary.source === 'imported') {
    const route = (await routeStore.list()).find((r) => r.id === summary.id);
    if (!route) throw new Error('This route is no longer stored in the browser');
    return route;
  }
  const response = await fetch(`${base}routes/${encodeURIComponent(summary.id)}.json`);
  if (!response.ok) throw new Error(`Could not load the route (${response.status})`);
  return (await response.json()) as RouteFile;
}

export interface ImportProgress {
  step: 'heights' | 'structures';
  done: number;
}

export interface ImportResult {
  route: RouteFile;
  warning?: string;
}

/** Read a GPX file, fetch heights and bridges/tunnels, and store the route in the browser. */
export async function importGpx(
  file: File,
  onProgress: (progress: ImportProgress) => void,
  signal?: AbortSignal,
): Promise<ImportResult> {
  const gpx = parseGpx(await file.text());
  const built = await buildRoute(
    {
      id: `gpx-${crypto.randomUUID()}`,
      name: gpx.name ?? file.name.replace(/\.gpx$/i, ''),
      attribution: [`Route from ${file.name}`],
      coordinates: gpx.points,
    },
    {
      cache: elevationCache,
      signal,
      onProgress: (step, done) => onProgress({ step, done }),
    },
  );
  await routeStore.put(built.file);
  return { route: built.file, warning: built.structureWarning };
}

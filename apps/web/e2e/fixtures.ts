import type { Page } from '@playwright/test';

/**
 * Keep browser tests independent of the internet: map tiles are refused (the app must cope),
 * and swisstopo heights and OpenStreetMap structures are answered with made-up data.
 */
export async function isolateFromNetwork(page: Page): Promise<{ profileRequests: () => number }> {
  let profileRequests = 0;
  await page.route('https://vectortiles.geo.admin.ch/**', (route) => route.abort());
  await page.route('https://wmts.geo.admin.ch/**', (route) => route.abort());
  await page.route('https://tiles.mapterhorn.com/**', (route) => route.abort());
  await page.route('https://api3.geo.admin.ch/rest/services/profile.json**', async (route) => {
    profileRequests++;
    const { coordinates } = route.request().postDataJSON() as { coordinates: [number, number][] };
    await route.fulfill({
      json: coordinates.map(([e, n], i) => ({
        alts: { COMB: 500 + i * 0.5, DTM2: 500 + i * 0.5, DTM25: null },
        dist: i * 10,
        easting: e,
        northing: n,
      })),
    });
  });
  await page.route('https://overpass-api.de/**', (route) =>
    route.fulfill({ json: { elements: [] } }),
  );
  return { profileRequests: () => profileRequests };
}

/** A 1 km route in Bern, as a GPX file. */
export function sampleGpx(name = 'Bern test loop'): Buffer {
  const points = Array.from(
    { length: 11 },
    (_, i) => `<trkpt lat="${(46.948 + i * 0.0009).toFixed(5)}" lon="7.44"/>`,
  );
  return Buffer.from(
    `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><name>${name}</name><trkseg>${points.join('')}</trkseg></trk></gpx>`,
  );
}

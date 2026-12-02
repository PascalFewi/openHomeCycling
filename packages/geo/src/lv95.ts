/**
 * Conversion between WGS84 (GPS latitude and longitude) and the Swiss LV95 grid (EPSG:2056).
 *
 * Uses swisstopo's approximate formulas ("Approximate formulas for the transformation between
 * Swiss projection coordinates and WGS84", U. Marti, 1999). They are accurate to better than
 * 1 m everywhere in Switzerland, which is ample for riding, and much simpler than the rigorous
 * projection. They are not suitable for surveying, and degrade quickly outside Switzerland.
 */

export interface LatLon {
  /** Degrees north. */
  lat: number;
  /** Degrees east. */
  lon: number;
}

export interface Lv95 {
  /** Easting in metres, about 2 485 000 to 2 834 000 in Switzerland. */
  e: number;
  /** Northing in metres, about 1 075 000 to 1 296 000 in Switzerland. */
  n: number;
}

export function wgs84ToLv95(lat: number, lon: number): Lv95 {
  // Offsets from Bern in units of 10 000 arcseconds.
  const p = (lat * 3600 - 169_028.66) / 10_000;
  const l = (lon * 3600 - 26_782.5) / 10_000;
  const e = 2_600_072.37 + 211_455.93 * l - 10_938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3;
  const n =
    1_200_147.07 +
    308_807.95 * p +
    3_745.25 * l * l +
    76.63 * p * p -
    194.56 * l * l * p +
    119.79 * p ** 3;
  return { e, n };
}

/**
 * The inverse formulas alone are accurate to about 0.1 arcsecond, roughly 2.5 m. Two correction
 * steps against `wgs84ToLv95` bring the result within the forward formulas' 1 m and make a round
 * trip return to the same point.
 */
export function lv95ToWgs84(e: number, n: number): LatLon {
  let { lat, lon } = lv95ToWgs84Approximate(e, n);
  for (let i = 0; i < 2; i++) {
    const forward = wgs84ToLv95(lat, lon);
    lat += (n - forward.n) / METRES_PER_DEGREE_LAT;
    lon += (e - forward.e) / (METRES_PER_DEGREE_LAT * Math.cos((lat * Math.PI) / 180));
  }
  return { lat, lon };
}

const METRES_PER_DEGREE_LAT = 111_200;

function lv95ToWgs84Approximate(e: number, n: number): LatLon {
  // Offsets from Bern in units of 1000 km.
  const y = (e - 2_600_000) / 1_000_000;
  const x = (n - 1_200_000) / 1_000_000;
  const l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const p =
    16.9023892 +
    3.238272 * x -
    0.270978 * y * y -
    0.002528 * x * x -
    0.0447 * y * y * x -
    0.014 * x ** 3;
  // Units of 10 000 arcseconds to degrees.
  return { lat: (p * 100) / 36, lon: (l * 100) / 36 };
}

/** A generous box around Switzerland and Liechtenstein in LV95. */
const SWISS_BOUNDS = { minE: 2_480_000, maxE: 2_840_000, minN: 1_070_000, maxN: 1_300_000 };

/**
 * Whether a point lies in the box around Switzerland. True for some border areas of
 * neighbouring countries too; it guards against routes that are clearly elsewhere.
 */
export function isInSwitzerland(point: Lv95): boolean {
  return (
    point.e >= SWISS_BOUNDS.minE &&
    point.e <= SWISS_BOUNDS.maxE &&
    point.n >= SWISS_BOUNDS.minN &&
    point.n <= SWISS_BOUNDS.maxN
  );
}

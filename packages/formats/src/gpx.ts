/**
 * GPX 1.1 reading and writing.
 *
 * Reading is deliberately tolerant: route planners and devices write GPX in many slightly
 * different ways. Track points are used if there are any, otherwise route points. Waypoints
 * are ignored. No XML library is used; GPX coordinates are plain attributes.
 */

export interface GpxPoint {
  lat: number;
  lon: number;
  /** Elevation from the file, if present. The app uses swisstopo heights instead. */
  ele: number | null;
}

export interface GpxRoute {
  name: string | null;
  points: GpxPoint[];
}

export class GpxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GpxError';
  }
}

export function parseGpx(text: string): GpxRoute {
  if (!/<gpx[\s>]/i.test(text)) throw new GpxError('This is not a GPX file');

  const trackPoints = readPoints(text, 'trkpt');
  const points = trackPoints.length > 0 ? trackPoints : readPoints(text, 'rtept');
  if (points.length < 2) throw new GpxError('The GPX file contains no track or route');

  // The first name inside a track or route, else the file's metadata name.
  const container = /<(trk|rte)\b[\s\S]*?<name>([\s\S]*?)<\/name>/i.exec(text);
  const metadata = /<metadata\b[\s\S]*?<name>([\s\S]*?)<\/name>/i.exec(text);
  const rawName = container?.[2] ?? metadata?.[1] ?? null;
  const name = rawName === null ? null : decodeXml(stripCdata(rawName)).trim() || null;

  return { name, points };
}

function readPoints(text: string, tag: 'trkpt' | 'rtept'): GpxPoint[] {
  const points: GpxPoint[] = [];
  // Either <trkpt .../> or <trkpt ...>...</trkpt>.
  const pattern = new RegExp(`<${tag}\\b([^>]*?)(\\/>|>([\\s\\S]*?)<\\/${tag}>)`, 'gi');
  for (const match of text.matchAll(pattern)) {
    const attributes = match[1] ?? '';
    const lat = Number(attribute(attributes, 'lat'));
    const lon = Number(attribute(attributes, 'lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new GpxError(`A ${tag} has no valid lat and lon`);
    }
    const eleText = /<ele>([^<]*)<\/ele>/i.exec(match[3] ?? '')?.[1];
    const ele = eleText === undefined ? null : Number(eleText);
    points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null });
  }
  return points;
}

function attribute(attributes: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attributes)?.[1];
}

function stripCdata(value: string): string {
  return value.replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1');
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function encodeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface GpxActivityPoint {
  time: Date;
  lat: number;
  lon: number;
  eleM: number;
  powerW?: number | null;
  heartRateBpm?: number | null;
  cadenceRpm?: number | null;
}

/**
 * Write a recorded ride as a GPX track. Heart rate and cadence use Garmin's widely read
 * TrackPointExtension; power uses the `<power>` element that Strava and others read.
 */
export function writeGpxActivity(name: string, points: readonly GpxActivityPoint[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="openHomeCycling" xmlns="http://www.topografix.com/GPX/1/1"' +
      ' xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
    `  <metadata><name>${encodeXml(name)}</name>` +
      (points[0] ? `<time>${points[0].time.toISOString()}</time>` : '') +
      '</metadata>',
    `  <trk><name>${encodeXml(name)}</name><type>VirtualRide</type><trkseg>`,
  ];
  for (const p of points) {
    const extensions: string[] = [];
    if (p.powerW != null) extensions.push(`<power>${Math.round(p.powerW)}</power>`);
    const tpx: string[] = [];
    if (p.heartRateBpm != null) tpx.push(`<gpxtpx:hr>${Math.round(p.heartRateBpm)}</gpxtpx:hr>`);
    if (p.cadenceRpm != null) tpx.push(`<gpxtpx:cad>${Math.round(p.cadenceRpm)}</gpxtpx:cad>`);
    if (tpx.length)
      extensions.push(`<gpxtpx:TrackPointExtension>${tpx.join('')}</gpxtpx:TrackPointExtension>`);
    lines.push(
      `    <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">` +
        `<ele>${p.eleM.toFixed(1)}</ele><time>${p.time.toISOString()}</time>` +
        (extensions.length ? `<extensions>${extensions.join('')}</extensions>` : '') +
        '</trkpt>',
    );
  }
  lines.push('  </trkseg></trk>', '</gpx>', '');
  return lines.join('\n');
}

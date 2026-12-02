import { describe, expect, test } from 'vitest';
import { GpxError, parseGpx, writeGpxActivity } from './gpx.ts';

const TRACK = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Some planner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>File name</name></metadata>
  <wpt lat="1" lon="1"><name>Ignored waypoint</name></wpt>
  <trk>
    <name>Klausen &amp; back</name>
    <trkseg>
      <trkpt lat="46.9178" lon="9.0055"><ele>662.0</ele></trkpt>
      <trkpt lon='9.0001' lat='46.9170'/>
      <trkpt
        lat="46.9160" lon="8.9990"><ele>  675 </ele><time>2026-01-01T10:00:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('parseGpx', () => {
  test('reads track points in any attribute order and form', () => {
    const route = parseGpx(TRACK);
    expect(route.name).toBe('Klausen & back');
    expect(route.points).toEqual([
      { lat: 46.9178, lon: 9.0055, ele: 662 },
      { lat: 46.917, lon: 9.0001, ele: null },
      { lat: 46.916, lon: 8.999, ele: 675 },
    ]);
  });

  test('falls back to route points', () => {
    const route = parseGpx(`<gpx><rte><name><![CDATA[Über den Pass]]></name>
      <rtept lat="46.0" lon="8.0"/><rtept lat="46.1" lon="8.1"/></rte></gpx>`);
    expect(route.name).toBe('Über den Pass');
    expect(route.points).toHaveLength(2);
  });

  test('uses the metadata name when the track has none, or none at all', () => {
    const points = '<trkpt lat="46" lon="8"/><trkpt lat="46.1" lon="8"/>';
    expect(
      parseGpx(`<gpx><metadata><name>Meta</name></metadata><trk>${points}</trk></gpx>`).name,
    ).toBe('Meta');
    expect(parseGpx(`<gpx><trk>${points}</trk></gpx>`).name).toBeNull();
  });

  test.each([
    ['not GPX', '<kml></kml>', /not a GPX/],
    ['no points', '<gpx><trk><name>x</name></trk></gpx>', /no track or route/],
    ['one point', '<gpx><trk><trkpt lat="46" lon="8"/></trk></gpx>', /no track or route/],
    [
      'bad coordinate',
      '<gpx><trkpt lat="abc" lon="8"/><trkpt lat="1" lon="1"/></gpx>',
      /valid lat/,
    ],
  ])('rejects %s', (_label, text, message) => {
    expect(() => parseGpx(text)).toThrow(GpxError);
    expect(() => parseGpx(text)).toThrow(message);
  });
});

describe('writeGpxActivity', () => {
  const start = new Date('2026-12-02T18:00:00Z');
  const points = [
    {
      time: start,
      lat: 46.9178,
      lon: 9.0055,
      eleM: 662,
      powerW: 200,
      heartRateBpm: 130,
      cadenceRpm: 88,
    },
    { time: new Date(start.getTime() + 1000), lat: 46.9177, lon: 9.005, eleM: 662.4, powerW: null },
  ];

  test('writes a track with time, elevation and sensor extensions', () => {
    const gpx = writeGpxActivity('Ride <1>', points);
    expect(gpx).toContain('<name>Ride &lt;1&gt;</name>');
    expect(gpx).toContain(
      '<trkpt lat="46.9178000" lon="9.0055000"><ele>662.0</ele><time>2026-12-02T18:00:00.000Z</time>' +
        '<extensions><power>200</power><gpxtpx:TrackPointExtension><gpxtpx:hr>130</gpxtpx:hr>' +
        '<gpxtpx:cad>88</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>',
    );
    expect(gpx).toContain('<ele>662.4</ele><time>2026-12-02T18:00:01.000Z</time></trkpt>');
  });

  test('can be read back', () => {
    const route = parseGpx(writeGpxActivity('Round trip', points));
    expect(route.name).toBe('Round trip');
    expect(route.points.map((p) => [p.lat, p.lon, p.ele])).toEqual([
      [46.9178, 9.0055, 662],
      [46.9177, 9.005, 662.4],
    ]);
  });
});

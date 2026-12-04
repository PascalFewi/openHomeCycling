import { describe, expect, test } from 'vitest';
import { FreeRide, LOCK_BEFORE_M, straightOn, turnOptions } from './free-ride.ts';
import { RoadNetwork } from './road-network.ts';
import { endNode } from './road-path.ts';
import { gridEdges, MemoryRoadSource, type TestEdge } from './test-roads.ts';

const ORIGIN = { e: 2683000, n: 1248000 };
const SIZE = 12;
const SPACING = 1000;

async function gridNetwork(gradeNorth = 0) {
  const source = new MemoryRoadSource(gridEdges(ORIGIN, SIZE, SPACING, gradeNorth));
  const network = new RoadNetwork(source);
  await network.loadAround(ORIGIN, 10);
  return { source, network };
}

/** Plan to `toM`, loading tiles as the path needs them. */
async function planFully(ride: FreeRide, network: RoadNetwork, toM: number) {
  for (;;) {
    const result = ride.plan(toM);
    if (result.needsNode === null) return result;
    await network.loadNode(result.needsNode);
  }
}

describe('free riding', () => {
  test('goes straight on along the same street, then turns at the end of the grid', async () => {
    const { source, network } = await gridNetwork();
    const start = network.nearest({ e: ORIGIN.e + 300, n: ORIGIN.n }, 50)!;
    expect(start.edge.name).toBe('Row 0');
    const ride = new FreeRide(network, start, true);
    await planFully(ride, network, 14_000);
    const names = ride.legs.map((leg) => leg.edge.name);
    // 300 m into the first block, 10.7 km to the east edge, then north along the last column.
    expect(names.slice(0, 11)).toEqual(Array(11).fill('Row 0'));
    expect(names[11]).toBe(`Column ${SIZE - 1}`);
    expect(ride.plannedM).toBeGreaterThanOrEqual(14_000);
    expect(source.tileCount).toBeGreaterThan(1);
    expect(new Set(source.requested).size).toBeGreaterThan(1);
  });

  test('offers left, straight on and right at a crossroads', async () => {
    const { network } = await gridNetwork();
    const start = network.nearest({ e: ORIGIN.e + 1300, n: ORIGIN.n + 1000 }, 50)!;
    const ride = new FreeRide(network, start, true);
    await planFully(ride, network, 3000);
    const junction = ride.nextJunction(0)!;
    expect(junction.atM).toBeCloseTo(700, 0);
    expect(junction.options.map((o) => Math.round(o.turnDeg))).toEqual([-90, 0, 90]);
    expect(junction.options.map((o) => o.name)).toEqual(['Column 2', 'Row 1', 'Column 2']);
    expect(junction.selected.turnDeg).toBeCloseTo(0);
  });

  test('takes the rider’s pick, until the junction is close', async () => {
    const { network } = await gridNetwork();
    const start = network.nearest({ e: ORIGIN.e + 1300, n: ORIGIN.n + 1000 }, 50)!;
    const ride = new FreeRide(network, start, true);
    await planFully(ride, network, 3000);
    const left = ride.nextJunction(0)!.options[0]!;
    expect(ride.choose(0, left)).toBe(true);
    await planFully(ride, network, 3000);
    expect(ride.legs[1]!.edge.name).toBe('Column 2');
    expect(endNode(ride.legs[1]!)).toBe(2 * SIZE + 2); // went north

    const late = 700 - LOCK_BEFORE_M + 1;
    const right = ride.nextJunction(late - 2)!.options[2]!;
    expect(ride.nextJunction(late)!.atM).toBeCloseTo(1700, 0); // already the one after it
    expect(ride.choose(late, right)).toBe(false);
    expect(ride.legs[1]!.edge.name).toBe('Column 2');
  });

  test('of two junctions 20 m apart, the second can be decided after missing the first', async () => {
    // East along Main, with side roads north at 100 m and 120 m; Main changes surface at 60 m.
    const at = (e: number, n = 0) => ({ e: ORIGIN.e + e, n: ORIGIN.n + n });
    const edges: TestEdge[] = [
      { id: 0, u: 0, v: 1, points: [at(0), at(60)], name: 'Main' },
      { id: 1, u: 1, v: 2, points: [at(60), at(100)], name: 'Main', surface: 'gravel' },
      { id: 2, u: 2, v: 3, points: [at(100), at(120)], name: 'Main' },
      { id: 3, u: 3, v: 4, points: [at(120), at(600)], name: 'Main' },
      { id: 4, u: 2, v: 5, points: [at(100), at(100, 400)], name: 'First' },
      { id: 5, u: 3, v: 6, points: [at(120), at(120, 400)], name: 'Second' },
    ];
    const network = new RoadNetwork(new MemoryRoadSource(edges));
    await network.loadAround(ORIGIN, 1000);
    const ride = new FreeRide(network, network.nearest(ORIGIN, 10)!, true);
    await planFully(ride, network, 500);

    // The change of surface is not a junction.
    const first = ride.nextJunction(0)!;
    expect(first.atM).toBeCloseTo(100, 0);
    expect(first.options.map((o) => o.name)).toEqual(['First', 'Main']);

    // Too late for the first: the second is offered, and can be taken.
    const second = ride.nextJunction(97)!;
    expect(second.atM).toBeCloseTo(120, 0);
    expect(ride.choose(97, first.options[0]!)).toBe(false);
    expect(ride.choose(97, second.options[0]!)).toBe(true);
    await planFully(ride, network, 500);
    expect(ride.legs.map((l) => l.edge.name)).toEqual(['Main', 'Main', 'Main', 'Second']);
  });

  test('turns round at a dead end', async () => {
    const edges: TestEdge[] = [
      {
        id: 0,
        u: 0,
        v: 1,
        points: [ORIGIN, { e: ORIGIN.e + 500, n: ORIGIN.n }],
        backward: false, // even a one-way street
      },
    ];
    const network = new RoadNetwork(new MemoryRoadSource(edges));
    await network.loadAround(ORIGIN, 10);
    const ride = new FreeRide(network, network.nearest(ORIGIN, 10)!, true);
    await planFully(ride, network, 1200);
    expect(ride.legs.map((l) => l.forward)).toEqual([true, false, true]);
    expect(ride.nextJunction(0)!.options[0]!.uTurn).toBe(true);
  });

  test('the profile starts at 0 and climbs with the road', async () => {
    const { network } = await gridNetwork(0.05);
    const start = network.nearest({ e: ORIGIN.e, n: ORIGIN.n + 400 }, 50)!;
    expect(start.edge.name).toBe('Column 0');
    const ride = new FreeRide(network, start, true);
    await planFully(ride, network, 2500);
    const profile = ride.profile();
    expect(profile[0]).toEqual({ distanceM: 0, elevationM: expect.closeTo(520, 1) });
    for (let i = 1; i < profile.length; i++) {
      expect(profile[i]!.distanceM).toBeGreaterThan(profile[i - 1]!.distanceM);
    }
    const at2000 = profile.find((p) => p.distanceM >= 2000)!;
    expect(at2000.elevationM).toBeCloseTo(520 + 0.05 * at2000.distanceM, 1);
  });

  test('positions and the track follow path distances', async () => {
    const { network } = await gridNetwork();
    const start = network.nearest({ e: ORIGIN.e + 250, n: ORIGIN.n }, 50)!;
    const ride = new FreeRide(network, start, false); // westwards, towards node 0
    await planFully(ride, network, 1000);
    // 250 m west to the corner, then north.
    expect(ride.positionAt(100)).toMatchObject({
      e: expect.closeTo(ORIGIN.e + 150, 3),
      n: expect.closeTo(ORIGIN.n, 3),
      bearingDeg: expect.closeTo(270, 3),
    });
    expect(ride.positionAt(450)).toMatchObject({
      e: expect.closeTo(ORIGIN.e, 3),
      n: expect.closeTo(ORIGIN.n + 200, 3),
      bearingDeg: expect.closeTo(0, 3),
    });
    const track = ride.track(450);
    expect(track.points[0]!.distanceM).toBe(0);
    expect(track.lengthM).toBeCloseTo(450);
    expect(track.points.map((p) => Math.round(p.distanceM))).toEqual([0, 250, 450]);
  });

  test('straight on prefers the same name over a straighter side road', () => {
    const arriving = { edge: { name: 'Main' }, forward: true } as Parameters<typeof straightOn>[0];
    const option = (name: string, turnDeg: number) =>
      ({ name, turnDeg, roadClass: 'residential' }) as Parameters<typeof straightOn>[1][number];
    expect(straightOn(arriving, [option('Side', 5), option('Main', -40)]).name).toBe('Main');
    expect(straightOn(arriving, [option('Side', 5), option('Main', -80)]).name).toBe('Side');
  });

  test('options only include roads that may be ridden away from the junction', async () => {
    const edges: TestEdge[] = [
      { id: 0, u: 0, v: 1, points: [ORIGIN, { e: ORIGIN.e + 100, n: ORIGIN.n }] },
      // One-way towards node 1: may not be taken away from it.
      {
        id: 1,
        u: 2,
        v: 1,
        points: [
          { e: ORIGIN.e + 100, n: ORIGIN.n + 100 },
          { e: ORIGIN.e + 100, n: ORIGIN.n },
        ],
        backward: false,
      },
      {
        id: 2,
        u: 1,
        v: 3,
        points: [
          { e: ORIGIN.e + 100, n: ORIGIN.n },
          { e: ORIGIN.e + 200, n: ORIGIN.n },
        ],
      },
    ];
    const network = new RoadNetwork(new MemoryRoadSource(edges));
    await network.loadAround(ORIGIN, 300);
    const options = turnOptions(network, { edge: network.edge(0)!, forward: true });
    expect(options.map((o) => o.edge.id)).toEqual([2]);
  });
});

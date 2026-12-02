import { describe, expect, test } from 'vitest';
import { RoadNetwork } from './road-network.ts';
import { planRoute, RouteNotFoundError } from './route-planner.ts';
import { gridEdges, MemoryRoadSource, type TestEdge } from './test-roads.ts';

const O = { e: 2683000, n: 1248000 };

async function network(edges: TestEdge[]) {
  const net = new RoadNetwork(new MemoryRoadSource(edges));
  await net.loadAround(O, 20);
  return net;
}

function totalClimb(profile: { elevationM: number }[]): number {
  let climb = 0;
  for (let i = 1; i < profile.length; i++) {
    climb += Math.max(0, profile[i]!.elevationM - profile[i - 1]!.elevationM);
  }
  return climb;
}

describe('planRoute', () => {
  test('crosses a grid spanning several tiles by the shortest way', async () => {
    const net = new RoadNetwork(new MemoryRoadSource(gridEdges(O, 12, 1000)));
    await net.loadAround(O, 10);
    const from = net.nearest(O, 10)!;
    // The far corner is in a tile that is not loaded yet.
    const farCorner = { e: O.e + 11_000, n: O.n + 11_000 };
    await net.loadAround(farCorner, 10);
    const to = net.nearest(farCorner, 10)!;
    const route = await planRoute(net, from, to);
    expect(route.plannedM).toBeCloseTo(22_000, 0);
    const end = route.positionAt(route.plannedM);
    expect(end.e).toBeCloseTo(farCorner.e, 0);
    expect(end.n).toBeCloseTo(farCorner.n, 0);
  });

  test('goes round a hill when asked for the least climbing', async () => {
    const a = O;
    const b = { e: O.e + 2000, n: O.n };
    const c = { e: O.e + 1000, n: O.n + 1000 };
    const net = await network([
      { id: 0, u: 0, v: 1, points: [a, { e: O.e + 1000, n: O.n }, b], heights: [500, 600, 500] },
      { id: 1, u: 0, v: 2, points: [a, c], heights: [500, 500] },
      { id: 2, u: 2, v: 1, points: [c, b], heights: [500, 500] },
    ]);
    const from = net.nearest(a, 5)!;
    const to = net.nearest(b, 5)!;
    const shortest = await planRoute(net, from, to, { goal: 'shortest' });
    expect(shortest.plannedM).toBeCloseTo(2000, 0);
    expect(totalClimb(shortest.profile())).toBeCloseTo(100, 0);
    const flat = await planRoute(net, from, to, { goal: 'least-climbing' });
    expect(flat.plannedM).toBeCloseTo(2000 * Math.SQRT2, 0);
    expect(totalClimb(flat.profile())).toBeCloseTo(0, 5);
  });

  test('starts and ends partway along roads, respecting one-way streets', async () => {
    // A one-way loop: 0 -> 1 -> 2 -> 0, a 300 m triangle side each... a square to keep it simple.
    const p = [
      O,
      { e: O.e + 300, n: O.n },
      { e: O.e + 300, n: O.n + 300 },
      { e: O.e, n: O.n + 300 },
    ];
    const net = await network([
      { id: 0, u: 0, v: 1, points: [p[0]!, p[1]!], backward: false },
      { id: 1, u: 1, v: 2, points: [p[1]!, p[2]!], backward: false },
      { id: 2, u: 2, v: 3, points: [p[2]!, p[3]!], backward: false },
      { id: 3, u: 3, v: 0, points: [p[3]!, p[0]!], backward: false },
    ]);
    const from = net.nearest({ e: O.e + 200, n: O.n }, 5)!;
    const to = net.nearest({ e: O.e + 100, n: O.n }, 5)!;
    // Backwards along the same street is not allowed: all the way round instead.
    const route = await planRoute(net, from, to);
    expect(route.plannedM).toBeCloseTo(100 + 300 + 300 + 300 + 100, 0);
    const ahead = await planRoute(net, to, from);
    expect(ahead.plannedM).toBeCloseTo(100, 0);
    expect(ahead.legs).toHaveLength(1);
  });

  test('says so when two places are not connected', async () => {
    const net = await network([
      { id: 0, u: 0, v: 1, points: [O, { e: O.e + 100, n: O.n }] },
      {
        id: 1,
        u: 2,
        v: 3,
        points: [
          { e: O.e, n: O.n + 500 },
          { e: O.e + 100, n: O.n + 500 },
        ],
      },
    ]);
    const from = net.nearest(O, 5)!;
    const to = net.nearest({ e: O.e + 50, n: O.n + 500 }, 5)!;
    await expect(planRoute(net, from, to)).rejects.toThrow(RouteNotFoundError);
  });

  test('can be cancelled', async () => {
    const net = new RoadNetwork(new MemoryRoadSource(gridEdges(O, 12, 1000)));
    await net.loadAround(O, 10);
    const controller = new AbortController();
    controller.abort();
    await expect(
      planRoute(net, net.nearest(O, 10)!, net.nearest(O, 10)!, { signal: controller.signal }),
    ).rejects.toThrow();
  });
});

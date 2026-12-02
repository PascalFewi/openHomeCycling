export interface DemoRoute {
  id: string;
  name: string;
  description: string;
  /** Points the route must pass through, as [longitude, latitude]. */
  waypoints: [number, number][];
}

export const DEMO_ROUTES: DemoRoute[] = [
  {
    id: 'furkapass-gletsch',
    name: 'Furkapass from Gletsch',
    description: 'A short, steady alpine climb past the Rhône Glacier to the 2429 m summit.',
    waypoints: [
      [8.3614, 46.5626],
      [8.4152, 46.5726],
    ],
  },
  {
    id: 'klausenpass-linthal',
    name: 'Klausenpass from Linthal',
    description: 'A classic long climb from the Linth valley over the Urnerboden to the pass.',
    waypoints: [
      [8.99689, 46.91944], // Linthal village centre, from swisstopo's place search
      [8.85544, 46.86819], // pass node in OpenStreetMap, 1948 m
    ],
  },
  {
    id: 'zurichsee-rapperswil-zurich',
    name: 'Lake Zurich: Rapperswil to Zürich',
    description:
      'Mostly flat along the eastern shore through Meilen and Küsnacht, good for a steady endurance ride.',
    waypoints: [
      [8.8167, 47.2267],
      [8.545, 47.3667],
    ],
  },
];

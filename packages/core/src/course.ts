/**
 * A course is an elevation profile: elevation as a function of distance travelled.
 *
 * It carries no coordinates. Where the road is on a map is a concern of the geo package; the
 * engine only needs to know how steep it is.
 */

export interface CoursePoint {
  distanceM: number;
  elevationM: number;
}

export interface Course {
  readonly name: string;
  readonly points: readonly CoursePoint[];
  readonly lengthM: number;
}

/**
 * Validate and freeze a course. Points must start at distance 0 and strictly increase in
 * distance.
 */
export function createCourse(points: readonly CoursePoint[], name = 'Untitled course'): Course {
  if (points.length < 2) {
    throw new RangeError('A course needs at least two points');
  }
  let previous = -Infinity;
  for (const [index, point] of points.entries()) {
    if (!Number.isFinite(point.distanceM) || !Number.isFinite(point.elevationM)) {
      throw new RangeError(`Course point ${index} has a non-finite value`);
    }
    if (index === 0 && point.distanceM !== 0) {
      throw new RangeError('A course must start at distance 0');
    }
    if (point.distanceM <= previous) {
      throw new RangeError(`Course point ${index} does not increase in distance`);
    }
    previous = point.distanceM;
  }
  const frozen = Object.freeze(points.map((p) => Object.freeze({ ...p })));
  return Object.freeze({ name, points: frozen, lengthM: previous });
}

/** The two points bounding the segment that contains `distanceM`, clamped to the course. */
function segmentAt(course: Course, distanceM: number): [CoursePoint, CoursePoint] {
  const { points } = course;
  // Binary search for the last point at or before distanceM, limited to a valid segment start.
  let low = 0;
  let high = points.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (points[mid]!.distanceM <= distanceM) low = mid;
    else high = mid - 1;
  }
  return [points[low]!, points[low + 1]!];
}

/** Elevation in metres, linearly interpolated. Clamped to the first and last point. */
export function elevationAt(course: Course, distanceM: number): number {
  const d = Math.max(0, Math.min(course.lengthM, distanceM));
  const [a, b] = segmentAt(course, d);
  const t = (d - a.distanceM) / (b.distanceM - a.distanceM);
  return a.elevationM + t * (b.elevationM - a.elevationM);
}

/**
 * Grade as a fraction (0.08 = 8 %) of the segment containing `distanceM`. At a vertex this is
 * the segment ahead.
 */
export function gradeAt(course: Course, distanceM: number): number {
  const [a, b] = segmentAt(course, distanceM);
  return (b.elevationM - a.elevationM) / (b.distanceM - a.distanceM);
}

/**
 * Metres climbed between two distances, counting only the uphill parts. Walks the course
 * vertices, so a summit between the two distances is counted in full.
 */
export function ascentBetween(course: Course, fromM: number, toM: number): number {
  const end = Math.min(course.lengthM, toM);
  let d = Math.max(0, fromM);
  let ascent = 0;
  while (d < end) {
    const [a, b] = segmentAt(course, d);
    const next = Math.min(end, b.distanceM);
    const rise = ((next - d) * (b.elevationM - a.elevationM)) / (b.distanceM - a.distanceM);
    if (rise > 0) ascent += rise;
    d = next;
  }
  return ascent;
}

/** Evenly spaced points between two distances, for drawing the profile ahead of the rider. */
export function sampleProfile(
  course: Course,
  fromM: number,
  toM: number,
  stepM: number,
): CoursePoint[] {
  if (!(stepM > 0)) throw new RangeError('stepM must be positive');
  const start = Math.max(0, fromM);
  const end = Math.min(course.lengthM, toM);
  const samples: CoursePoint[] = [];
  for (let d = start; d < end; d += stepM) {
    samples.push({ distanceM: d, elevationM: elevationAt(course, d) });
  }
  if (end >= start) samples.push({ distanceM: end, elevationM: elevationAt(course, end) });
  return samples;
}

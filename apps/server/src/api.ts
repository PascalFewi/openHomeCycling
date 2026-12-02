/**
 * The shapes the API sends and receives, shared with the web app. Nothing here uses Node, so
 * the web app can import it without pulling in server code.
 */
import type { RiderSettings, Workout, WorkoutFocus } from '@ohc/core';

export type Role = 'admin' | 'member';

export interface User {
  id: string;
  username: string;
  role: Role;
  createdAt: number;
}

/** Who may create an account once the first one (the admin) exists. */
export type SignupMode = 'open' | 'invite';

/** `GET /instance`: whether a server is there, and how to join it. */
export interface InstanceInfo {
  version: string;
  signup: SignupMode | 'first-user';
}

/** `GET /me` */
export interface Me {
  user: User;
  settings: RiderSettings;
  /** False until the rider stores settings, so a first sign-in can keep the browser's. */
  hasSettings: boolean;
}

export const VISIBILITIES = ['private', 'unlisted', 'public'] as const;
/**
 * Private: only the owner. Unlisted: anyone signed in to this instance who has the link.
 * Public: also listed and searchable in the library.
 */
export type Visibility = (typeof VISIBILITIES)[number];

/** A workout as the API returns it: the workout itself and what the library knows about it. */
export interface WorkoutEntry {
  workout: Workout;
  visibility: Visibility;
  /** Username of the owner. */
  owner: string;
  mine: boolean;
  durationS: number;
  load: number;
  focus: WorkoutFocus;
  saves: number;
  /** Whether the asking user has saved it with ❤. */
  saved: boolean;
}

/** `PUT /workouts/:id` */
export interface PutWorkout {
  workout: Workout;
  visibility: Visibility;
}

export const LIBRARY_SORTS = ['saves', 'new'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

/** `GET /library` */
export interface LibraryPage {
  total: number;
  entries: WorkoutEntry[];
}

export interface RideSummaryFields {
  elapsedS: number;
  movingS: number;
  distanceM: number;
  ascentM: number;
  avgSpeedMps: number;
  avgPowerW: number;
  maxPowerW: number;
  workKJ: number;
}

/** What a ride list shows, without the recording. */
export interface RideListItem {
  id: string;
  routeName: string;
  /** ISO 8601. */
  startedAt: string;
  summary: RideSummaryFields;
  hasTrack: boolean;
  test?: 'ramp';
}

/** `GET /admin/users` */
export interface UserList {
  users: User[];
  signup: SignupMode;
}

/** `POST /admin/invites` */
export interface Invite {
  token: string;
  expiresAt: string;
}

export interface ApiErrorBody {
  error: string;
}

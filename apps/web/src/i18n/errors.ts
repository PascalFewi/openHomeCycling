/**
 * Messages that come from the server and from the packages that read files and fetch heights.
 * Those speak English only; the app recognises their text and shows the translation, as gettext
 * does. `{0}` and `{1}` stand for the parts that vary. A message not listed here is shown in
 * English. errors.test.ts checks that each text still exists in the source.
 *
 * Where one pattern could match another's message, the more specific one comes first.
 */
export const ERRORS = {
  // Accounts
  signInFirst: 'Sign in first.',
  adminOnly: 'Only an admin can do this.',
  passwordTooShort: 'Use a password of at least {0} characters.',
  passwordTooLong: 'Use a password of at most {0} characters.',
  tooManyAttempts: 'Too many attempts. Try again in {0} minute{1}.',
  usernameRules:
    'Use 3 to 32 letters, digits, dots, dashes or underscores for the username, starting and ending with a letter or digit.',
  usernameTaken: 'That username is taken.',
  wrongLogin: 'Wrong username or password.',
  wrongCurrentPassword: 'The current password is wrong.',
  inviteNeeded: 'You need an invite link to create an account here.',
  inviteUsed: 'This invite link has been used or has expired. Ask for a new one.',
  lastAdmin: 'The last admin cannot be deleted.',
  // Server
  tooLarge: 'The request is too large.',
  serverFailed: 'Something went wrong on the server.',
  serverUnreachable: 'The server cannot be reached. Check your connection.',
  serverAnswered: 'The server answered {0}.',
  workoutNotVisible: 'This workout does not exist or is private.',
  // Browser storage and routes
  rideGone: 'This ride is no longer in this browser.',
  storageClosed: 'Could not open browser storage',
  storageFailed: 'Browser storage failed',
  routeGone: 'This route is no longer stored in the browser',
  routeListFailed: 'Could not load the route list ({0})',
  routeFailed: 'Could not load the route ({0})',
  roadsMissing: 'The road map of Switzerland is not available',
  // GPX import
  notGpx: 'This is not a GPX file',
  gpxEmpty: 'The GPX file contains no track or route',
  gpxBadPoint: 'A {0} has no valid lat and lon',
  outsideSwitzerland: 'This route is outside Switzerland. Only Swiss routes are supported.',
  structuresMissing:
    'Bridges and tunnels could not be looked up, so the gradient may jump where the route crosses one.',
  heightsUnreachable: 'Could not reach the swisstopo elevation service',
  heightsAnswered: 'The swisstopo elevation service answered {0}',
  heightsUnexpected: 'Unexpected response from swisstopo',
  heightsIncomplete: 'swisstopo returned no height for point {0}',
  // Route planning
  notConnected: 'These two places are not connected by roads in the dataset',
  // ZWO import
  zwoInvalid: 'Not a valid workout file: {0}',
  zwoOther: 'Not a Zwift workout file: the outer element is not <workout_file>.',
  zwoSport: 'This is a {0} workout. Only cycling workouts can be imported.',
  zwoByDistance: 'Workouts measured by {0} are not supported, only by time.',
  zwoNoWorkout: 'The file has no <workout> section.',
  zwoNoSteps: 'The workout has no steps that can be ridden.',
  zwoOutOfRange: 'The workout has a value out of range ({0}).',
  zwoReplaced: '<{0}> is not supported and was replaced by free riding',
  zwoIgnoredTextAttribute: 'Ignored attribute {0} on text events',
  zwoIgnoredAttribute: 'Ignored attribute {0} on <{1}>',
  zwoIgnoredInside: 'Ignored <{0}> inside <{1}>',
  zwoIgnoredCadence: 'Ignored a cadence of {0}',
  zwoIgnored: 'Ignored <{0}>',
  zwoSkipped: 'Skipped a <{0}> without {1}',
  zwoMiddleOfRange: 'A <{0}> with a power range uses the middle of the range',
  zwoTextByDistance: 'Skipped text events placed by distance',
} as const;

export type ErrorKey = keyof typeof ERRORS;
export type ErrorTexts = Record<ErrorKey, string>;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PATTERNS = (Object.entries(ERRORS) as [ErrorKey, string][]).map(
  ([key, text]) =>
    [
      key,
      new RegExp(
        `^${text
          .split(/\{\d\}/)
          .map(escape)
          .join('(.*?)')}$`,
        's',
      ),
    ] as const,
);

/** The translation of an English message, or the message itself if it is not known. */
export function translateError(message: string, texts: ErrorTexts): string {
  // Import warnings that occurred several times end in a count.
  const counted = /^(.*) \((\d+) times\)$/s.exec(message);
  if (counted) return `${translateError(counted[1]!, texts)} (${counted[2]} ×)`;
  for (const [key, pattern] of PATTERNS) {
    const match = pattern.exec(message);
    if (match) {
      return texts[key].replace(/\{(\d)\}/g, (_, i: string) => match[Number(i) + 1] ?? '');
    }
  }
  return message;
}

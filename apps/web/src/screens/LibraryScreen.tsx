import { type Workout, WORKOUT_FOCUSES, type WorkoutFocus, workoutSegments } from '@ohc/core';
import type { LibraryPage, LibrarySort, WorkoutEntry } from '@ohc/server/api';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { WorkoutGraph } from '../components/WorkoutGraph.tsx';
import { clock } from '../format.ts';

export const FOCUS_LABELS: Record<WorkoutFocus, string> = {
  recovery: 'Recovery',
  endurance: 'Endurance',
  tempo: 'Tempo',
  'sweet-spot': 'Sweet spot',
  threshold: 'Threshold',
  vo2max: 'VO2 max',
  anaerobic: 'Anaerobic and sprints',
  test: 'Fitness test',
};

const LENGTHS: Record<string, { label: string; min?: number; max?: number }> = {
  any: { label: 'Any length' },
  short: { label: 'Up to 30 minutes', max: 1800 },
  hour: { label: '30 to 60 minutes', min: 1800, max: 3600 },
  long: { label: '60 to 90 minutes', min: 3600, max: 5400 },
  longer: { label: 'Over 90 minutes', min: 5400 },
};

const PAGE = 20;

interface Filters {
  text: string;
  focus: WorkoutFocus | '';
  length: string;
  sort: LibrarySort;
}

function query(filters: Filters, offset: number): string {
  const params = new URLSearchParams({ sort: filters.sort, limit: String(PAGE) });
  if (filters.text.trim()) params.set('q', filters.text.trim());
  if (filters.focus) params.set('focus', filters.focus);
  const { min, max } = LENGTHS[filters.length] ?? {};
  if (min !== undefined) params.set('minDurationS', String(min));
  if (max !== undefined) params.set('maxDurationS', String(max));
  if (offset > 0) params.set('offset', String(offset));
  return params.toString();
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Public workouts on this server, and a workout someone shared by link. */
export function LibraryScreen(props: {
  sharedId: string | null;
  ftpW: number;
  onRide: (entry: WorkoutEntry) => void;
  onCopy: (workout: Workout) => void;
  onBack: () => void;
  /** Called after a ❤ changes, so the home screen's list of saved workouts is read again. */
  onSavedChanged: () => void;
}) {
  const [filters, setFilters] = useState<Filters>({
    text: '',
    focus: '',
    length: 'any',
    sort: 'saves',
  });
  const [draft, setDraft] = useState('');
  const [page, setPage] = useState<LibraryPage | null>(null);
  const [shared, setShared] = useState<WorkoutEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api<LibraryPage>('GET', `/library?${query(filters, 0)}`).then(
      (result) => !cancelled && setPage(result),
      (e: unknown) => !cancelled && setError(message(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [filters]);

  useEffect(() => {
    if (!props.sharedId) {
      setShared(null);
      return;
    }
    api<WorkoutEntry>('GET', `/workouts/${encodeURIComponent(props.sharedId)}`).then(
      setShared,
      (e: unknown) => setError(message(e)),
    );
  }, [props.sharedId]);

  const more = () => {
    if (!page) return;
    api<LibraryPage>('GET', `/library?${query(filters, page.entries.length)}`).then(
      (next) => setPage({ total: next.total, entries: [...page.entries, ...next.entries] }),
      (e: unknown) => setError(message(e)),
    );
  };

  /** Replace an entry everywhere it is shown after its ❤ changed. */
  const replace = useCallback((entry: WorkoutEntry) => {
    setPage(
      (p) =>
        p && {
          ...p,
          entries: p.entries.map((e) => (e.workout.id === entry.workout.id ? entry : e)),
        },
    );
    setShared((s) => (s && s.workout.id === entry.workout.id ? entry : s));
  }, []);

  const toggleSave = (entry: WorkoutEntry) => {
    const id = encodeURIComponent(entry.workout.id);
    api(entry.saved ? 'DELETE' : 'PUT', `/workouts/${id}/save`).then(
      () => {
        replace({
          ...entry,
          saved: !entry.saved,
          saves: entry.saves + (entry.saved ? -1 : 1),
        });
        props.onSavedChanged();
      },
      (e: unknown) => setError(message(e)),
    );
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    setFilters((f) => ({ ...f, text: draft }));
  };

  const card = (entry: WorkoutEntry) => (
    <LibraryCard
      key={entry.workout.id}
      entry={entry}
      ftpW={props.ftpW}
      onSave={() => toggleSave(entry)}
      onRide={() => props.onRide(entry)}
      onCopy={() => props.onCopy(entry.workout)}
    />
  );

  return (
    <main>
      <header>
        <h1>Workout library</h1>
        <p>
          Workouts others on this server made public.{' '}
          <button type="button" className="link" onClick={props.onBack}>
            Back to riding
          </button>
        </p>
      </header>

      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}

      {shared && (
        <section aria-labelledby="shared-heading">
          <h2 id="shared-heading">Shared with you</h2>
          <ul className="library">{card(shared)}</ul>
        </section>
      )}

      <section>
        <form
          className="library-search"
          role="search"
          aria-label="Search the library"
          onSubmit={search}
        >
          <label>
            Search
            <input
              type="search"
              value={draft}
              placeholder="Name, tag or author"
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <button type="submit">Search</button>
          <label>
            Focus
            <select
              value={filters.focus}
              onChange={(event) =>
                setFilters((f) => ({ ...f, focus: event.target.value as WorkoutFocus | '' }))
              }
            >
              <option value="">Any focus</option>
              {WORKOUT_FOCUSES.map((focus) => (
                <option key={focus} value={focus}>
                  {FOCUS_LABELS[focus]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Length
            <select
              value={filters.length}
              onChange={(event) => setFilters((f) => ({ ...f, length: event.target.value }))}
            >
              {Object.entries(LENGTHS).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select
              value={filters.sort}
              onChange={(event) =>
                setFilters((f) => ({ ...f, sort: event.target.value as LibrarySort }))
              }
            >
              <option value="saves">Most saved</option>
              <option value="new">Newest</option>
            </select>
          </label>
        </form>
      </section>

      {page && (
        <section aria-labelledby="results-heading">
          <h2 id="results-heading" data-testid="library-count">
            {page.total === 0
              ? 'No workouts found'
              : `${page.total} workout${page.total === 1 ? '' : 's'}`}
          </h2>
          {page.total === 0 && (
            <p className="meta">
              Make one of your workouts public in the builder to share it here.
            </p>
          )}
          <ul className="library" aria-label="Library">
            {page.entries.map(card)}
          </ul>
          {page.entries.length < page.total && (
            <button type="button" onClick={more}>
              Show more
            </button>
          )}
        </section>
      )}
    </main>
  );
}

function LibraryCard(props: {
  entry: WorkoutEntry;
  ftpW: number;
  onSave: () => void;
  onRide: () => void;
  onCopy: () => void;
}) {
  const { entry } = props;
  const { workout } = entry;
  return (
    <li className="library-card">
      <h3>{workout.name}</h3>
      <p className="route-stats">
        by {entry.owner} · {clock(entry.durationS)} · load {Math.round(entry.load)} ·{' '}
        {FOCUS_LABELS[entry.focus]}
        {workout.tags.length > 0 && ` · ${workout.tags.join(', ')}`}
      </p>
      <WorkoutGraph
        segments={workoutSegments(workout)}
        powerUnit={workout.powerUnit}
        ftpW={props.ftpW}
        height="small"
        label={`Graph of ${workout.name}`}
      />
      {workout.description && <p>{workout.description}</p>}
      <div className="actions">
        <button type="button" className="primary" onClick={props.onRide}>
          Ride this
        </button>
        {!entry.mine && (
          <button
            type="button"
            aria-pressed={entry.saved}
            aria-label={`${entry.saved ? 'Saved' : 'Save'} ${workout.name}, ${entry.saves} ${entry.saves === 1 ? 'save' : 'saves'}`}
            onClick={props.onSave}
          >
            {entry.saved ? '❤' : '♡'} {entry.saves}
          </button>
        )}
        {entry.mine && <span className="meta">Yours · ❤ {entry.saves}</span>}
        <button type="button" onClick={props.onCopy}>
          Copy and edit
        </button>
      </div>
    </li>
  );
}

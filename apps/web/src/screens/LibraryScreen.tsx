import { type Workout, WORKOUT_FOCUSES, type WorkoutFocus, workoutSegments } from '@ohc/core';
import type { LibraryPage, LibrarySort, WorkoutEntry } from '@ohc/server/api';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { WorkoutGraph } from '../components/WorkoutGraph.tsx';
import { clock } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';

const LENGTHS = {
  any: {},
  short: { max: 1800 },
  hour: { min: 1800, max: 3600 },
  long: { min: 3600, max: 5400 },
  longer: { min: 5400 },
} satisfies Record<string, { min?: number; max?: number }>;
type Length = keyof typeof LENGTHS;

const PAGE = 20;

interface Filters {
  text: string;
  focus: WorkoutFocus | '';
  length: Length;
  sort: LibrarySort;
}

function query(filters: Filters, offset: number): string {
  const params = new URLSearchParams({ sort: filters.sort, limit: String(PAGE) });
  if (filters.text.trim()) params.set('q', filters.text.trim());
  if (filters.focus) params.set('focus', filters.focus);
  const { min, max }: { min?: number; max?: number } = LENGTHS[filters.length];
  if (min !== undefined) params.set('minDurationS', String(min));
  if (max !== undefined) params.set('maxDurationS', String(max));
  if (offset > 0) params.set('offset', String(offset));
  return params.toString();
}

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
  const { t, errorText } = useI18n();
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
      (e: unknown) => !cancelled && setError(errorText(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [filters, errorText]);

  useEffect(() => {
    if (!props.sharedId) {
      setShared(null);
      return;
    }
    api<WorkoutEntry>('GET', `/workouts/${encodeURIComponent(props.sharedId)}`).then(
      setShared,
      (e: unknown) => setError(errorText(e)),
    );
  }, [props.sharedId, errorText]);

  const more = () => {
    if (!page) return;
    api<LibraryPage>('GET', `/library?${query(filters, page.entries.length)}`).then(
      (next) => setPage({ total: next.total, entries: [...page.entries, ...next.entries] }),
      (e: unknown) => setError(errorText(e)),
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
      (e: unknown) => setError(errorText(e)),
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
        <h1>{t.library.title}</h1>
        <p>
          {t.library.intro}{' '}
          <button type="button" className="link" onClick={props.onBack}>
            {t.common.backToRiding}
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
          <h2 id="shared-heading">{t.library.sharedWithYou}</h2>
          <ul className="library">{card(shared)}</ul>
        </section>
      )}

      <section>
        <form
          className="library-search"
          role="search"
          aria-label={t.library.searchLabel}
          onSubmit={search}
        >
          <label>
            {t.library.search}
            <input
              type="search"
              value={draft}
              placeholder={t.library.searchHint}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <button type="submit">{t.library.search}</button>
          <label>
            {t.library.focus}
            <select
              value={filters.focus}
              onChange={(event) =>
                setFilters((f) => ({ ...f, focus: event.target.value as WorkoutFocus | '' }))
              }
            >
              <option value="">{t.library.anyFocus}</option>
              {WORKOUT_FOCUSES.map((focus) => (
                <option key={focus} value={focus}>
                  {t.library.focuses[focus]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.library.length}
            <select
              value={filters.length}
              onChange={(event) =>
                setFilters((f) => ({ ...f, length: event.target.value as Length }))
              }
            >
              {(Object.keys(LENGTHS) as Length[]).map((key) => (
                <option key={key} value={key}>
                  {t.library.lengths[key]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.library.sort}
            <select
              value={filters.sort}
              onChange={(event) =>
                setFilters((f) => ({ ...f, sort: event.target.value as LibrarySort }))
              }
            >
              <option value="saves">{t.library.mostSaved}</option>
              <option value="new">{t.library.newest}</option>
            </select>
          </label>
        </form>
      </section>

      {page && (
        <section aria-labelledby="results-heading">
          <h2 id="results-heading" data-testid="library-count">
            {page.total === 0 ? t.library.noneFound : t.library.found(page.total)}
          </h2>
          {page.total === 0 && <p className="meta">{t.library.shareHint}</p>}
          <ul className="library" aria-label={t.library.results}>
            {page.entries.map(card)}
          </ul>
          {page.entries.length < page.total && (
            <button type="button" onClick={more}>
              {t.library.more}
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
  const { t, f } = useI18n();
  const { entry } = props;
  const { workout } = entry;
  return (
    <li className="library-card">
      <h3>{workout.name}</h3>
      <p className="route-stats">
        {t.library.by(entry.owner)} · {clock(entry.durationS)} ·{' '}
        {t.common.load(f.number(entry.load))} · {t.library.focuses[entry.focus]}
        {workout.tags.length > 0 && ` · ${workout.tags.join(', ')}`}
      </p>
      <WorkoutGraph
        segments={workoutSegments(workout)}
        powerUnit={workout.powerUnit}
        ftpW={props.ftpW}
        height="small"
        label={t.common.graphOf(workout.name)}
      />
      {workout.description && <p>{workout.description}</p>}
      <div className="actions">
        <button type="button" className="primary" onClick={props.onRide}>
          {t.library.rideThis}
        </button>
        {!entry.mine && (
          <button
            type="button"
            aria-pressed={entry.saved}
            aria-label={
              entry.saved
                ? t.library.savedLabel(workout.name, entry.saves)
                : t.library.saveLabel(workout.name, entry.saves)
            }
            onClick={props.onSave}
          >
            {entry.saved ? '❤' : '♡'} {entry.saves}
          </button>
        )}
        {entry.mine && (
          <span className="meta">
            {t.library.yours} · ❤ {entry.saves}
          </span>
        )}
        <button type="button" onClick={props.onCopy}>
          {t.common.copyAndEdit}
        </button>
      </div>
    </li>
  );
}

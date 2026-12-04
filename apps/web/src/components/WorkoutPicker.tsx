import { type Workout, workoutSegments, workoutStats } from '@ohc/core';
import { useRef, useState } from 'react';
import { clock } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';
import { useStores } from '../storage/stores.ts';
import { downloadZwo, importZwoFile, type WorkoutEntry, workoutLink } from '../workouts/library.ts';
import { WorkoutGraph } from './WorkoutGraph.tsx';

/** Choose a workout, or none, and manage the rider's own workouts. */
export function WorkoutPicker(props: {
  entries: WorkoutEntry[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  ftpW: number;
  onNew: () => void;
  onEdit: (entry: WorkoutEntry) => void;
  onCopy: (workout: Workout) => void;
  /** Called after an import or delete, so the list is read again. */
  onChanged: (selectId?: string | null) => void;
}) {
  const { t, f } = useI18n();
  const { entries, selectedId, onSelect, ftpW } = props;
  const stores = useStores();
  const selected = entries.find((e) => e.workout.id === selectedId) ?? null;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <>
      <ul className="route-list" aria-label={t.workouts.title}>
        <li>
          <label className={selectedId === null ? 'route selected' : 'route'}>
            <input
              type="radio"
              name="workout"
              checked={selectedId === null}
              onChange={() => onSelect(null)}
            />
            <span className="route-name">{t.workouts.none}</span>
            <span className="route-stats">{t.workouts.noneHint}</span>
          </label>
        </li>
        {entries.map(({ workout, source, visibility, owner }) => {
          const stats = workoutStats(workout, ftpW);
          return (
            <li key={workout.id}>
              <label className={workout.id === selectedId ? 'route selected' : 'route'}>
                <input
                  type="radio"
                  name="workout"
                  value={workout.id}
                  checked={workout.id === selectedId}
                  onChange={() => {
                    setConfirmDelete(false);
                    setCopied(false);
                    onSelect(workout.id);
                  }}
                />
                <span className="route-name">{workout.name}</span>
                <span className="route-stats">
                  {workout.test
                    ? t.workouts.test(clock(stats.durationS))
                    : `${clock(stats.durationS)} · ${t.common.load(f.number(stats.load))}`}
                  {source === 'mine' && ` · ${t.workouts.mine}`}
                  {visibility &&
                    visibility !== 'private' &&
                    ` · ${t.workouts.visibility[visibility]}`}
                  {source === 'saved' && ` · ${t.workouts.savedBy(owner ?? '')}`}
                  {workout.tags.length > 0 && ` · ${workout.tags.join(', ')}`}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      {selected && (
        <div className="workout-detail">
          <WorkoutGraph
            segments={workoutSegments(selected.workout)}
            powerUnit={selected.workout.powerUnit}
            ftpW={ftpW}
            height="small"
            label={t.common.graphOf(selected.workout.name)}
          />
          {selected.workout.description && <p>{selected.workout.description}</p>}
          <div className="actions">
            {selected.source === 'mine' ? (
              <button type="button" onClick={() => props.onEdit(selected)}>
                {t.workouts.edit}
              </button>
            ) : (
              <button type="button" onClick={() => props.onCopy(selected.workout)}>
                {t.common.copyAndEdit}
              </button>
            )}
            <button type="button" onClick={() => downloadZwo(selected.workout)}>
              {t.workouts.exportZwo}
            </button>
            {selected.source === 'mine' &&
              selected.visibility &&
              selected.visibility !== 'private' && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(workoutLink(selected.workout.id))
                      .then(() => setCopied(true));
                  }}
                >
                  {copied ? t.workouts.linkCopied : t.workouts.copyLink}
                </button>
              )}
            {selected.source === 'saved' && stores.saved && (
              <button
                type="button"
                onClick={() => {
                  void stores.saved?.unsave(selected.workout.id).then(() => props.onChanged(null));
                }}
              >
                {t.workouts.removeSaved}
              </button>
            )}
            {selected.source === 'mine' &&
              (confirmDelete ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      void stores.workouts
                        .delete(selected.workout.id)
                        .then(() => props.onChanged(null));
                    }}
                  >
                    {t.workouts.confirmDelete(selected.workout.name)}
                  </button>
                  <button type="button" onClick={() => setConfirmDelete(false)}>
                    {t.workouts.keep}
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(true)}>
                  {t.common.delete}
                </button>
              ))}
          </div>
        </div>
      )}

      <div className="import">
        <button type="button" onClick={props.onNew}>
          {t.workouts.new}
        </button>
        {stores.kind === 'server' && (
          <a className="button" href="#/library">
            {t.workouts.find}
          </a>
        )}
        <ZwoImport onImported={(id) => props.onChanged(id)} />
      </div>
    </>
  );
}

function ZwoImport({ onImported }: { onImported: (id: string) => void }) {
  const { t, errorText } = useI18n();
  const stores = useStores();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; warnings: string[] } | null>(null);

  const handle = async (file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      const { workout, warnings } = await importZwoFile(stores, file);
      setMessage({ text: t.common.imported(workout.name), warnings });
      onImported(workout.id);
    } catch (error) {
      setMessage({ text: errorText(error), warnings: [] });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <>
      <label className="button">
        {t.workouts.importZwo}
        <input
          ref={input}
          type="file"
          accept=".zwo,application/xml,text/xml"
          className="visually-hidden"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handle(file);
          }}
        />
      </label>
      {message && (
        <div role="status" data-testid="zwo-message">
          {message.text}
          {message.warnings.length > 0 && (
            <>
              {' '}
              {t.workouts.notUnderstood}
              <ul>
                {message.warnings.map((w) => (
                  <li key={w}>{errorText(w)}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}

import {
  type Cue,
  type PowerUnit,
  validateWorkout,
  type Workout,
  WorkoutError,
  workoutSegments,
  workoutStats,
  type WorkoutStep,
} from '@ohc/core';
import { VISIBILITIES, type Visibility } from '@ohc/server/api';
import { useMemo, useState } from 'react';
import { WorkoutGraph } from '../components/WorkoutGraph.tsx';
import { clock, parseDuration } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';

const NEW_STEPS: Record<WorkoutStep['type'], (unit: PowerUnit, ftpW: number) => WorkoutStep> = {
  steady: (unit, ftpW) => ({ type: 'steady', durationS: 300, power: power(0.75, unit, ftpW) }),
  ramp: (unit, ftpW) => ({
    type: 'ramp',
    durationS: 300,
    from: power(0.5, unit, ftpW),
    to: power(0.75, unit, ftpW),
  }),
  intervals: (unit, ftpW) => ({
    type: 'intervals',
    repeat: 4,
    onDurationS: 60,
    offDurationS: 60,
    onPower: power(1.1, unit, ftpW),
    offPower: power(0.5, unit, ftpW),
  }),
  free: () => ({ type: 'free', durationS: 300 }),
};

/** A fraction of FTP in the workout's unit. */
function power(fraction: number, unit: PowerUnit, ftpW: number): number {
  return unit === 'ftp' ? fraction : Math.round(fraction * ftpW);
}

function convert(value: number, from: PowerUnit, to: PowerUnit, ftpW: number): number {
  if (from === to) return value;
  return to === 'watts' ? Math.round(value * ftpW) : Math.round((value / ftpW) * 1000) / 1000;
}

function convertStep(step: WorkoutStep, from: PowerUnit, to: PowerUnit, ftpW: number): WorkoutStep {
  const c = (v: number) => convert(v, from, to, ftpW);
  switch (step.type) {
    case 'steady':
      return { ...step, power: c(step.power) };
    case 'ramp':
      return { ...step, from: c(step.from), to: c(step.to) };
    case 'intervals':
      return { ...step, onPower: c(step.onPower), offPower: c(step.offPower) };
    case 'free':
      return step;
  }
}

export function BuilderScreen(props: {
  initial: Workout;
  /** Who can see the workout on the server; null when it is kept in the browser. */
  visibility: Visibility | null;
  ftpW: number;
  onSave: (workout: Workout, visibility: Visibility | undefined) => Promise<void>;
  onCancel: () => void;
}) {
  const { t, f, errorText } = useI18n();
  const { ftpW } = props;
  const [draft, setDraft] = useState<Workout>(() => structuredClone(props.initial));
  const [visibility, setVisibility] = useState(props.visibility);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const segments = useMemo(() => workoutSegments(draft), [draft]);
  const stats = useMemo(() => workoutStats(draft, ftpW), [draft, ftpW]);

  const update = (change: Partial<Workout>) => setDraft((d) => ({ ...d, ...change }));
  const setStep = (index: number, step: WorkoutStep) =>
    setDraft((d) => ({ ...d, steps: d.steps.map((s, i) => (i === index ? step : s)) }));
  const moveStep = (index: number, by: number) =>
    setDraft((d) => {
      const target = index + by;
      if (target < 0 || target >= d.steps.length) return d;
      const steps = [...d.steps];
      [steps[index], steps[target]] = [steps[target]!, steps[index]!];
      setSelected(target);
      return { ...d, steps };
    });

  const save = async () => {
    setError(null);
    let valid: Workout;
    try {
      valid = validateWorkout(draft);
    } catch (e) {
      setError(e instanceof WorkoutError ? t.builder.check(e.message) : errorText(e));
      return;
    }
    if (valid.steps.length === 0) {
      setError(t.builder.needsStep);
      return;
    }
    if (!valid.name.trim()) {
      setError(t.builder.needsName);
      return;
    }
    setSaving(true);
    try {
      await props.onSave(valid, visibility ?? undefined);
    } catch (e) {
      setError(t.builder.notSaved(errorText(e)));
      setSaving(false);
    }
  };

  const unitLabel = draft.powerUnit === 'ftp' ? '% FTP' : 'W';

  return (
    <main className="builder">
      <header>
        <h1>{t.builder.title}</h1>
        <p>
          {clock(stats.durationS)} · {t.common.load(f.number(stats.load))} ·{' '}
          {t.builder.intensity(f.number(stats.intensityFactor, 2))}
        </p>
      </header>

      <WorkoutGraph
        segments={segments}
        powerUnit={draft.powerUnit}
        ftpW={ftpW}
        selectedStep={selected}
        label={t.common.graphOf(draft.name)}
      />

      <section aria-labelledby="details-heading">
        <h2 id="details-heading">{t.builder.details}</h2>
        <div className="settings">
          <label>
            {t.common.name}
            <input
              value={draft.name}
              maxLength={200}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label>
            {t.builder.description}
            <textarea
              value={draft.description}
              rows={3}
              maxLength={2000}
              onChange={(e) => update({ description: e.target.value })}
            />
          </label>
          <label>
            {t.builder.tags}
            <input
              value={draft.tags.join(', ')}
              onChange={(e) =>
                update({
                  tags: e.target.value
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
          </label>
          <fieldset className="inline">
            <legend>{t.builder.targetsIn}</legend>
            {(['ftp', 'watts'] as const).map((unit) => (
              <label key={unit}>
                <input
                  type="radio"
                  name="unit"
                  checked={draft.powerUnit === unit}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      powerUnit: unit,
                      steps: d.steps.map((s) => convertStep(s, d.powerUnit, unit, ftpW)),
                    }))
                  }
                />
                {unit === 'ftp' ? t.builder.percentOfFtp : t.builder.watts}
              </label>
            ))}
          </fieldset>
          {visibility !== null && (
            <fieldset className="inline">
              <legend>{t.builder.whoCanSee}</legend>
              {VISIBILITIES.map((option) => (
                <label key={option}>
                  <input
                    type="radio"
                    name="visibility"
                    checked={visibility === option}
                    onChange={() => setVisibility(option)}
                  />
                  {t.builder.visibility[option]}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      </section>

      <section aria-labelledby="steps-heading">
        <h2 id="steps-heading">{t.builder.steps}</h2>
        <ol className="steps">
          {draft.steps.map((step, index) => (
            <li
              // Steps have no identity of their own; the index is stable while editing in place.
              key={index}
              className={selected === index ? 'step selected' : 'step'}
              onFocus={() => setSelected(index)}
              onClick={() => setSelected(index)}
            >
              <div className="step-head">
                <strong>
                  {index + 1}. {t.builder.stepNames[step.type]}
                </strong>
                <span className="step-tools">
                  <button
                    type="button"
                    onClick={() => moveStep(index, -1)}
                    disabled={index === 0}
                    aria-label={t.builder.moveUp(index + 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveStep(index, 1)}
                    disabled={index === draft.steps.length - 1}
                    aria-label={t.builder.moveDown(index + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        steps: [
                          ...d.steps.slice(0, index + 1),
                          structuredClone(step),
                          ...d.steps.slice(index + 1),
                        ],
                      }))
                    }
                    aria-label={t.builder.duplicateStep(index + 1)}
                  >
                    {t.builder.duplicate}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft((d) => ({ ...d, steps: d.steps.filter((_, i) => i !== index) }));
                      setSelected(null);
                    }}
                    aria-label={t.builder.removeStep(index + 1)}
                  >
                    {t.common.remove}
                  </button>
                </span>
              </div>
              <StepEditor
                step={step}
                index={index}
                unit={draft.powerUnit}
                unitLabel={unitLabel}
                onChange={(next) => setStep(index, next)}
              />
            </li>
          ))}
        </ol>
        <div className="actions">
          {(Object.keys(NEW_STEPS) as WorkoutStep['type'][]).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                setDraft((d) => ({
                  ...d,
                  steps: [...d.steps, NEW_STEPS[type](d.powerUnit, ftpW)],
                }));
                setSelected(draft.steps.length);
              }}
            >
              {t.builder.add[type]}
            </button>
          ))}
        </div>
      </section>

      <section aria-label={t.builder.saveSection}>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="primary" onClick={() => void save()} disabled={saving}>
            {t.builder.save}
          </button>
          <button type="button" onClick={props.onCancel}>
            {t.common.cancel}
          </button>
        </div>
      </section>
    </main>
  );
}

function StepEditor(props: {
  step: WorkoutStep;
  index: number;
  unit: PowerUnit;
  unitLabel: string;
  onChange: (step: WorkoutStep) => void;
}) {
  const { t } = useI18n();
  const { step, unit, unitLabel, onChange } = props;
  const n = props.index + 1;
  const powerField = (label: string, value: number, set: (v: number) => void) => (
    <PowerField
      step={n}
      label={label}
      unit={unit}
      unitLabel={unitLabel}
      value={value}
      onChange={set}
    />
  );
  const cadence = (
    label: string,
    value: number | undefined,
    set: (v: number | undefined) => void,
  ) => (
    <OptionalNumberField
      step={n}
      label={label}
      unit={t.units.rpm}
      value={value}
      min={20}
      max={200}
      onChange={set}
    />
  );

  let fields;
  switch (step.type) {
    case 'steady':
      fields = (
        <>
          <DurationField
            step={n}
            label={t.builder.duration}
            value={step.durationS}
            onChange={(durationS) => onChange({ ...step, durationS })}
          />
          {powerField(t.builder.power, step.power, (power) => onChange({ ...step, power }))}
          {cadence(t.builder.cadence, step.cadenceRpm, (cadenceRpm) =>
            onChange(withOptional(step, 'cadenceRpm', cadenceRpm)),
          )}
        </>
      );
      break;
    case 'ramp':
      fields = (
        <>
          <label>
            {t.builder.kind}
            <select
              value={step.role ?? 'ramp'}
              onChange={(e) =>
                onChange(
                  withOptional(
                    step,
                    'role',
                    e.target.value === 'ramp'
                      ? undefined
                      : (e.target.value as 'warmup' | 'cooldown'),
                  ),
                )
              }
            >
              <option value="ramp">{t.builder.ramp}</option>
              <option value="warmup">{t.builder.warmup}</option>
              <option value="cooldown">{t.builder.cooldown}</option>
            </select>
          </label>
          <DurationField
            step={n}
            label={t.builder.duration}
            value={step.durationS}
            onChange={(durationS) => onChange({ ...step, durationS })}
          />
          {powerField(t.builder.startPower, step.from, (from) => onChange({ ...step, from }))}
          {powerField(t.builder.endPower, step.to, (to) => onChange({ ...step, to }))}
          {cadence(t.builder.cadence, step.cadenceRpm, (cadenceRpm) =>
            onChange(withOptional(step, 'cadenceRpm', cadenceRpm)),
          )}
        </>
      );
      break;
    case 'intervals':
      fields = (
        <>
          <OptionalNumberField
            step={n}
            label={t.builder.repeats}
            unit="×"
            value={step.repeat}
            min={1}
            max={100}
            onChange={(repeat) =>
              repeat !== undefined && onChange({ ...step, repeat: Math.round(repeat) })
            }
          />
          <DurationField
            step={n}
            label={t.builder.onDuration}
            value={step.onDurationS}
            onChange={(onDurationS) => onChange({ ...step, onDurationS })}
          />
          {powerField(t.builder.onPower, step.onPower, (onPower) => onChange({ ...step, onPower }))}
          {cadence(t.builder.onCadence, step.onCadenceRpm, (v) =>
            onChange(withOptional(step, 'onCadenceRpm', v)),
          )}
          <DurationField
            step={n}
            label={t.builder.offDuration}
            value={step.offDurationS}
            min={0}
            onChange={(offDurationS) => onChange({ ...step, offDurationS })}
          />
          {powerField(t.builder.offPower, step.offPower, (offPower) =>
            onChange({ ...step, offPower }),
          )}
          {cadence(t.builder.offCadence, step.offCadenceRpm, (v) =>
            onChange(withOptional(step, 'offCadenceRpm', v)),
          )}
        </>
      );
      break;
    case 'free':
      fields = (
        <>
          <DurationField
            step={n}
            label={t.builder.duration}
            value={step.durationS}
            onChange={(durationS) => onChange({ ...step, durationS })}
          />
          <label className="checkbox">
            <input
              type="checkbox"
              checked={step.maxEffort === true}
              onChange={(e) =>
                onChange(withOptional(step, 'maxEffort', e.target.checked ? true : undefined))
              }
            />
            {t.builder.allOut}
          </label>
          {cadence(t.builder.cadence, step.cadenceRpm, (cadenceRpm) =>
            onChange(withOptional(step, 'cadenceRpm', cadenceRpm)),
          )}
        </>
      );
      break;
  }

  return (
    <>
      <div className="step-fields">{fields}</div>
      <CueEditor
        cues={step.cues ?? []}
        stepNumber={n}
        onChange={(cues) => onChange(withOptional(step, 'cues', cues.length ? cues : undefined))}
      />
    </>
  );
}

/** Set or remove an optional field, so the step never holds `undefined` values. */
function withOptional<T extends WorkoutStep, K extends string>(step: T, key: K, value: unknown): T {
  const copy = { ...step } as Record<string, unknown>;
  if (value === undefined) delete copy[key];
  else copy[key] = value;
  return copy as T;
}

function CueEditor(props: { cues: Cue[]; stepNumber: number; onChange: (cues: Cue[]) => void }) {
  const { t } = useI18n();
  const { cues, onChange } = props;
  return (
    <div className="cues">
      {cues.map((cue, i) => (
        <div className="cue-row" key={i}>
          <DurationField
            label={t.builder.messageAt(i + 1)}
            value={cue.offsetS}
            min={0}
            onChange={(offsetS) => onChange(cues.map((c, j) => (j === i ? { ...c, offsetS } : c)))}
          />
          <label className="cue-text">
            {t.builder.messageText}
            <input
              value={cue.text}
              maxLength={500}
              onChange={(e) =>
                onChange(cues.map((c, j) => (j === i ? { ...c, text: e.target.value } : c)))
              }
            />
          </label>
          <button
            type="button"
            className="link"
            onClick={() => onChange(cues.filter((_, j) => j !== i))}
          >
            {t.builder.removeMessage}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="link"
        onClick={() => onChange([...cues, { offsetS: 0, text: '' }])}
      >
        {t.builder.addMessage(props.stepNumber)}
      </button>
    </div>
  );
}

/**
 * Text for a field that keeps what the rider is typing, even when it is not yet a valid value,
 * and follows the value only when it changes from outside, for example after a unit switch.
 */
function useDraftText<T>(value: T, format: (value: T) => string) {
  const [text, setText] = useState(() => format(value));
  const [known, setKnown] = useState(value);
  if (!Object.is(value, known)) {
    setKnown(value);
    setText(format(value));
  }
  /** Show `next`; `parsed` is the value it stands for, if it is valid and was reported. */
  const edit = (next: string, parsed?: T) => {
    setText(next);
    if (parsed !== undefined) setKnown(parsed);
  };
  return { text, edit, reset: () => setText(format(value)) };
}

function DurationField(props: {
  step?: number;
  label: string;
  value: number;
  min?: number;
  onChange: (seconds: number) => void;
}) {
  const { t } = useI18n();
  const min = props.min ?? 1;
  const { text, edit, reset } = useDraftText(props.value, clock);
  return (
    <label>
      <FieldLabel step={props.step} text={props.label} />
      <input
        className="duration"
        inputMode="numeric"
        placeholder={t.builder.durationFormat}
        value={text}
        onChange={(e) => {
          const seconds = parseDuration(e.target.value);
          if (seconds !== null && seconds >= min && seconds <= 6 * 3600) {
            edit(e.target.value, seconds);
            props.onChange(seconds);
          } else {
            edit(e.target.value);
          }
        }}
        onBlur={reset}
      />
    </label>
  );
}

function PowerField(props: {
  step: number;
  label: string;
  unit: PowerUnit;
  unitLabel: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const { unit } = props;
  const { text, edit, reset } = useDraftText(props.value, (v) =>
    String(unit === 'ftp' ? Math.round(v * 1000) / 10 : v),
  );
  return (
    <label>
      <FieldLabel step={props.step} text={props.label} />
      <span className="number-field">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step={unit === 'ftp' ? 1 : 5}
          value={text}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            const valid = Number.isFinite(v) && v >= 0 && v <= (unit === 'ftp' ? 500 : 3000);
            if (!valid) return edit(e.target.value);
            const value = unit === 'ftp' ? Math.round(v * 10) / 1000 : Math.round(v);
            edit(e.target.value, value);
            props.onChange(value);
          }}
          onBlur={reset}
        />
        <span>{props.unitLabel}</span>
      </span>
    </label>
  );
}

function OptionalNumberField(props: {
  step: number;
  label: string;
  unit: string;
  value: number | undefined;
  min: number;
  max: number;
  onChange: (value: number | undefined) => void;
}) {
  const { text, edit, reset } = useDraftText(props.value, (v) =>
    v === undefined ? '' : String(v),
  );
  return (
    <label>
      <FieldLabel step={props.step} text={props.label} />
      <span className="number-field">
        <input
          type="number"
          inputMode="numeric"
          min={props.min}
          max={props.max}
          value={text}
          placeholder="–"
          onChange={(e) => {
            if (e.target.value === '') {
              edit('');
              return props.onChange(undefined);
            }
            const v = e.target.valueAsNumber;
            if (Number.isFinite(v) && v >= props.min && v <= props.max) {
              edit(e.target.value, v);
              props.onChange(v);
            } else {
              edit(e.target.value);
            }
          }}
          onBlur={reset}
        />
        <span>{props.unit}</span>
      </span>
    </label>
  );
}

/**
 * Field labels inside a step start with "Step 3" so that each field has a unique name for screen
 * readers. On screen the step number is already in the box heading, so it is hidden.
 */
function FieldLabel({ step, text }: { step?: number; text: string }) {
  const { t } = useI18n();
  return (
    <>
      {step !== undefined && <span className="visually-hidden">{t.builder.step(step)} </span>}
      {text}
    </>
  );
}

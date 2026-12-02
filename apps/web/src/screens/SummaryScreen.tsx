import { Reading } from '../components/devices.tsx';
import { clock, km, kmh } from '../format.ts';
import { downloadFit, downloadGpx, type FinishedRide } from '../ride/export.ts';

export function SummaryScreen(props: { ride: FinishedRide; onDone: () => void }) {
  const { ride } = props;
  const { summary } = ride;
  const hasData = ride.recording.samples.length > 0;
  return (
    <main>
      <header>
        <h1>Ride complete</h1>
        <p>{ride.routeName}</p>
      </header>

      <section aria-labelledby="summary-heading">
        <h2 id="summary-heading">Summary</h2>
        <dl className="readings">
          <Reading
            label="Distance"
            unit="km"
            testId="summary-distance"
            value={km(summary.distanceM, 2)}
          />
          <Reading label="Moving time" unit="" value={clock(summary.movingS)} />
          <Reading label="Average speed" unit="km/h" value={kmh(summary.avgSpeedMps)} />
          <Reading label="Average power" unit="W" value={summary.avgPowerW} />
          <Reading label="Max power" unit="W" value={summary.maxPowerW} />
          <Reading label="Climbed" unit="m" value={Math.round(summary.ascentM)} />
          <Reading label="Work" unit="kJ" value={summary.workKJ} />
        </dl>
      </section>

      <section aria-labelledby="export-heading">
        <h2 id="export-heading">Save your ride</h2>
        <p>
          Upload the FIT file to Strava, intervals.icu, TrainingPeaks or Garmin Connect. The ride is
          not stored in the browser yet, so download it before you leave this page.
        </p>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!hasData}
            onClick={() => downloadFit(ride)}
          >
            Download FIT
          </button>
          <button type="button" disabled={!hasData} onClick={() => downloadGpx(ride)}>
            Download GPX
          </button>
        </div>
        {!hasData && <p>Nothing was recorded.</p>}
      </section>

      <button type="button" onClick={props.onDone}>
        Done
      </button>
    </main>
  );
}

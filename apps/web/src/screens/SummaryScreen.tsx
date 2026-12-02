import { rampTestFtpW } from '@ohc/core';
import { useState } from 'react';
import { Reading } from '../components/devices.tsx';
import { clock, km, kmh } from '../format.ts';
import { downloadFit, downloadGpx, type FinishedRide } from '../ride/export.ts';

export type RideSaved =
  { where: 'browser' | 'account' | 'nowhere' } | { where: 'browser-instead'; reason: string };

export function SummaryScreen(props: {
  ride: FinishedRide;
  /** Where the ride was kept for Recent rides; null while saving. */
  saved: RideSaved | null;
  ftpW: number;
  onSetFtp: (ftpW: number) => void;
  onDone: () => void;
}) {
  const { ride } = props;
  const { summary, track } = ride;
  const hasData = ride.recording.samples.length > 0;
  const testFtpW = ride.test === 'ramp' ? rampTestFtpW(ride.recording.samples) : null;
  const [ftpSet, setFtpSet] = useState(false);

  return (
    <main>
      <header>
        <h1>Ride complete</h1>
        <p>{ride.routeName}</p>
      </header>

      {ride.test === 'ramp' && (
        <section aria-labelledby="test-heading">
          <h2 id="test-heading">Ramp test result</h2>
          {testFtpW === null ? (
            <p>The test needs at least one minute of riding to estimate your FTP.</p>
          ) : (
            <>
              <p>
                Estimated FTP: <strong data-testid="test-ftp">{testFtpW}</strong> W (75 % of your
                best minute). Your current setting is {props.ftpW} W.
              </p>
              {ftpSet ? (
                <p role="status">Your FTP is now {testFtpW} W.</p>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    props.onSetFtp(testFtpW);
                    setFtpSet(true);
                  }}
                >
                  Use {testFtpW} W as my FTP
                </button>
              )}
            </>
          )}
        </section>
      )}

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
          Upload the FIT file to Strava, intervals.icu, TrainingPeaks or Garmin Connect.{' '}
          {props.saved?.where === 'browser' &&
            'The ride is also kept in this browser under Recent rides on the home screen.'}
          {props.saved?.where === 'account' &&
            'The ride is also kept in your account under Recent rides on the home screen.'}
          {props.saved?.where === 'browser-instead' &&
            `The ride could not be saved to your account (${props.saved.reason}), so it is kept in this browser instead. Download the FIT file to be safe.`}
          {props.saved?.where === 'nowhere' &&
            'The ride could not be kept in this browser, so download it before you leave this page.'}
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
          {track && (
            <button
              type="button"
              disabled={!hasData}
              onClick={() => downloadGpx({ ...ride, track })}
            >
              Download GPX
            </button>
          )}
        </div>
        {!hasData && <p>Nothing was recorded.</p>}
        {!track && hasData && (
          <p className="meta">This ride had no map, so there is no GPX file; FIT has everything.</p>
        )}
      </section>

      <button type="button" onClick={props.onDone}>
        Done
      </button>
    </main>
  );
}

import { rampTestFtpW } from '@ohc/core';
import { useState } from 'react';
import { Reading } from '../components/devices.tsx';
import { clock } from '../format.ts';
import { useI18n } from '../i18n/index.tsx';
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
  const { t, f } = useI18n();
  const { ride } = props;
  const { summary, track } = ride;
  const hasData = ride.recording.samples.length > 0;
  const testFtpW = ride.test === 'ramp' ? rampTestFtpW(ride.recording.samples) : null;
  const [ftpSet, setFtpSet] = useState(false);

  return (
    <main>
      <header>
        <h1>{t.summary.title}</h1>
        <p>{ride.routeName}</p>
      </header>

      {ride.test === 'ramp' && (
        <section aria-labelledby="test-heading">
          <h2 id="test-heading">{t.summary.testResult}</h2>
          {testFtpW === null ? (
            <p>{t.summary.testTooShort}</p>
          ) : (
            <>
              <p>
                {t.summary.estimated} <strong data-testid="test-ftp">{testFtpW}</strong> W{' '}
                {t.summary.estimatedHow(String(props.ftpW))}
              </p>
              {ftpSet ? (
                <p role="status">{t.summary.ftpSet(String(testFtpW))}</p>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    props.onSetFtp(testFtpW);
                    setFtpSet(true);
                  }}
                >
                  {t.summary.useFtp(String(testFtpW))}
                </button>
              )}
            </>
          )}
        </section>
      )}

      <section aria-labelledby="summary-heading">
        <h2 id="summary-heading">{t.summary.summary}</h2>
        <dl className="readings">
          <Reading
            label={t.ride.distance}
            unit={f.distanceUnit}
            testId="summary-distance"
            value={f.distance(summary.distanceM, 2)}
          />
          <Reading label={t.summary.movingTime} unit="" value={clock(summary.movingS)} />
          <Reading
            label={t.summary.averageSpeed}
            unit={f.speedUnit}
            value={f.speed(summary.avgSpeedMps)}
          />
          <Reading label={t.summary.averagePower} unit="W" value={summary.avgPowerW} />
          <Reading label={t.summary.maxPower} unit="W" value={summary.maxPowerW} />
          <Reading label={t.ride.climbed} unit={f.heightUnit} value={f.height(summary.ascentM)} />
          <Reading label={t.summary.work} unit="kJ" value={summary.workKJ} />
        </dl>
      </section>

      <section aria-labelledby="export-heading">
        <h2 id="export-heading">{t.summary.save}</h2>
        <p>
          {t.summary.upload}
          {props.saved?.where === 'browser' && t.summary.keptInBrowser}
          {props.saved?.where === 'account' && t.summary.keptInAccount}
          {props.saved?.where === 'browser-instead' &&
            t.summary.keptInBrowserInstead(props.saved.reason)}
          {props.saved?.where === 'nowhere' && t.summary.keptNowhere}
        </p>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!hasData}
            onClick={() => downloadFit(ride)}
          >
            {t.summary.downloadFit}
          </button>
          {track && (
            <button
              type="button"
              disabled={!hasData}
              onClick={() => downloadGpx({ ...ride, track })}
            >
              {t.summary.downloadGpx}
            </button>
          )}
        </div>
        {!hasData && <p>{t.summary.nothing}</p>}
        {!track && hasData && <p className="meta">{t.summary.noGpx}</p>}
      </section>

      <button type="button" onClick={props.onDone}>
        {t.summary.done}
      </button>
    </main>
  );
}

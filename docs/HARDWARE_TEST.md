# Hardware test checklist

A ten-minute test of a smart trainer with openHomeCycling. Run it when you get a new trainer, after a trainer firmware update, or when something feels wrong. Please report the result, pass or fail, with the "Hardware report" issue template; that is how the compatibility table gets built.

## Before you start

- Chrome or Edge on Windows, macOS, Android or ChromeOS. Safari and Firefox cannot connect to Bluetooth devices. Linux desktop needs `chrome://flags/#enable-experimental-web-platform-features` turned on.
- Close every other cycling app, on this device and on phones or bike computers nearby. A trainer accepts one Bluetooth connection at a time, and an app in the background will hold it.
- Plug in the trainer and turn the pedals a few times to wake it.
- Run the app: `pnpm dev`, then open `http://localhost:5173`. Bluetooth needs `localhost` or HTTPS.

## Checklist

Pedal steadily at a comfortable cadence in one gear throughout, unless a step says otherwise.

| #   | Step                                                                         | Expected                                                                                                              |
| --- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Click **Connect trainer** and pick your trainer.                             | Name appears, badge reads `connected` within about 5 seconds.                                                         |
| 2   | Read **Resistance control**.                                                 | States whether gradient simulation and ERG mode are supported, and a power range if the trainer reports one.          |
| 3   | Pedal and watch **Live values**.                                             | Power and cadence update about once a second and look right against the trainer's own display or your head unit.      |
| 4   | Look at **Raw trainer data**.                                                | Fields are plausible. Note whether `resistanceLevel` is present.                                                      |
| 5   | Set **Gradient** to 0 %, then 5 %.                                           | Pedalling gets clearly harder within 2 to 3 seconds.                                                                  |
| 6   | Set **Gradient** to 10 %.                                                    | Harder again.                                                                                                         |
| 7   | Set **Gradient** to -5 %.                                                    | Clearly easier than 0 %.                                                                                              |
| 8   | Drag the gradient slider quickly back and forth for 10 seconds.              | No errors in the log. Resistance settles on the final value.                                                          |
| 9   | Set **Target power** to 100 W. Hold cadence steady.                          | Mode shows ERG. Power settles near 100 W within about 10 seconds.                                                     |
| 10  | Set **Target power** to 200 W.                                               | Power settles near 200 W. Changing cadence changes resistance, not power.                                             |
| 11  | Set **Gradient** to 3 %.                                                     | Mode shows gradient simulation. Power follows your effort again.                                                      |
| 12  | Stop pedalling for 10 seconds.                                               | Power and cadence drop to 0.                                                                                          |
| 13  | Unplug the trainer for 10 seconds, plug it back in, pedal.                   | Badge reads `reconnecting`, then `connected` without clicking anything. The gradient from step 11 is in effect again. |
| 14  | Click **Disconnect**.                                                        | Live values clear. The trainer can now be connected from another app.                                                 |
| 15  | Optional: connect a heart-rate strap under **Other sensors**.                | Heart rate appears in **Live values**.                                                                                |
| 16  | Optional: with a standalone power meter, connect it under **Other sensors**. | Power, and cadence if the meter reports it.                                                                           |

## Ride test

After the checklist, ride a bundled route end to end. This is the milestone 3 acceptance test.

1. On the home screen, connect the trainer, choose **Furkapass from Gletsch**, leave trainer difficulty at 50 %, and click **Ride**.
2. Click **Start** and ride for at least ten minutes. **Trainer gradient** should be about half of **Gradient**, and pedalling should get harder where the profile steepens.
3. Press Space to pause, wait, press Space again. The clock and distance stop while paused.
4. Click **Finish**, then **Yes, finish ride**, then **Download FIT**.
5. Upload the file to Strava, intervals.icu, TrainingPeaks or Garmin Connect. Check that it is accepted and that distance, time, power and the elevation profile look right.

Report the platform you uploaded to and anything that looked wrong.

## Workout test

This is the milestone 4 acceptance test: a workout from another platform, ridden in ERG mode.

1. Export a workout from Zwift (or download a `.zwo` file from a workout site) and import it on the home screen with **Import ZWO…**. Note any lines under "Some parts were not understood".
2. Set **Your FTP**, choose the imported workout and **Flat road**, and click **Ride**.
3. Click **Start**. **Trainer holds** shows the target in watts, and your power settles on it within about 10 seconds whatever your cadence.
4. Press **N** to skip to the next part. The new target is in effect within a few seconds.
5. Press **+** three times. The target rises by 3 %.
6. Press **E**. The button reads **ERG off**, **Trainer gradient** returns, and power follows your effort again. Press **E** again to go back to ERG.
7. If the workout has a free-ride part, check that the trainer leaves ERG for it and returns afterwards.
8. Finish, download the FIT file and upload it. Check that the power trace shows the intervals.

Report the source of the workout file, the import warnings, and how quickly the trainer reached each new target.

## What to report

- Trainer make, model and firmware version.
- Browser, version and operating system.
- Which steps failed and what happened instead.
- The contents of **Log** and **Raw trainer data** at the time.

## Known limits

- The Bluetooth trainer protocol carries no rider weight. The trainer applies the gradient with its own assumed weight, so the same gradient can feel different between trainer models.
- After reloading the page you must click **Connect trainer** again. Browsers do not allow a page to reconnect on its own.
- In ERG mode, a trainer cannot go below its own minimum resistance. At low cadence and a low target, power can sit above the target; that is the trainer, not the app.
- Trainers that only speak a vendor protocol (older Wahoo units, some older Tacx units) are not supported yet. If your trainer does not appear in the device chooser, that is the likely reason; please report it.

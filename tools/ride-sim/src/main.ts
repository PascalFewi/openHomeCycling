import { readFileSync } from 'node:fs';
import { summarizeRide } from '@ohc/core';
import { scriptedRider, SimulatedTrainer } from '@ohc/trainer';
import { parseScenario } from './scenario.ts';
import { simulateRide } from './simulate.ts';

const path = process.argv[2];
if (!path) {
  console.error('Usage: pnpm simulate <scenario.json>');
  process.exit(2);
}

try {
  const scenario = parseScenario(JSON.parse(readFileSync(path, 'utf8')));
  const scriptSeconds = scenario.power.reduce((sum, segment) => sum + segment.durationS, 0);
  const trainer = new SimulatedTrainer({ rider: scriptedRider(scenario.power) });
  const ride = simulateRide({
    course: scenario.course,
    rider: scenario.rider,
    trainer,
    // Allow time to coast to a stop after the script ends.
    maxSeconds: scriptSeconds + 300,
  });

  const summary = summarizeRide(ride);
  const courseKm = km(scenario.course.lengthM);
  const completed = summary.distanceM >= scenario.course.lengthM;
  const lines = [
    ['Scenario', scenario.name],
    ['Course', `${courseKm} km`],
    ['Result', completed ? 'finished the course' : `stopped at ${km(summary.distanceM)} km`],
    ['Moving time', clock(summary.movingS)],
    ['Distance', `${km(summary.distanceM)} km`],
    ['Avg speed', `${(summary.avgSpeedMps * 3.6).toFixed(1)} km/h`],
    ['Avg power', `${summary.avgPowerW.toFixed(0)} W (max ${summary.maxPowerW.toFixed(0)} W)`],
    ['Ascent', `${summary.ascentM.toFixed(0)} m`],
    ['Work', `${summary.workKJ.toFixed(0)} kJ`],
  ];
  for (const [label, value] of lines) console.log(`${label!.padEnd(12)} ${value}`);
} catch (error) {
  console.error(`Could not run ${path}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

function km(metres: number): string {
  return (metres / 1000).toFixed(2);
}

function clock(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

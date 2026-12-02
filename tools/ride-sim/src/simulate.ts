import { type Course, Ride, type RiderProfile } from '@ohc/core';
import type { SimulatedTrainer } from '@ohc/trainer';

export interface SimulationOptions {
  course: Course;
  rider: RiderProfile;
  trainer: SimulatedTrainer;
  /** Stop after this much simulated time if the course is not finished. */
  maxSeconds: number;
  tickHz?: number;
}

/**
 * Run a whole ride as fast as the CPU allows, wiring a simulated trainer to the engine the same
 * way the app wires a real one: grade goes to the trainer, measurements come back as input.
 */
export function simulateRide(options: SimulationOptions): Ride {
  const { course, rider, trainer, maxSeconds } = options;
  const ride = new Ride({ course, rider, tickHz: options.tickHz });
  const dt = 1 / ride.tickHz;
  const unsubscribe = trainer.onMeasurement((measurement) => ride.setInput(measurement));

  ride.start();
  for (let tick = 0; tick < maxSeconds * ride.tickHz; tick++) {
    void trainer.setGrade(ride.state.grade);
    trainer.step(dt);
    ride.tick();
    if (ride.state.status === 'finished') break;
  }
  ride.finish();
  unsubscribe();
  return ride;
}

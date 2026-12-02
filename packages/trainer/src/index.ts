/**
 * Device layer: trainer and sensor drivers, their byte-level codecs, and a simulated trainer.
 *
 * The Web Bluetooth transport is a separate entry point, `@ohc/trainer/web-bluetooth`, and the
 * fake devices used in tests are at `@ohc/trainer/testing`.
 */
export * from './device.ts';
export * from './ftms/codec.ts';
export * from './ftms/ftms-trainer.ts';
export * from './gatt.ts';
export * from './sensors/codec.ts';
export * from './sensors/sensors.ts';
export * from './simulated.ts';
export * from './trainer.ts';

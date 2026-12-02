import type { Workout } from '@ohc/core';
import { describe, expect, test } from 'vitest';
import { parseXml, XmlError } from './xml.ts';
import { parseZwo, writeZwo, ZwoError } from './zwo.ts';

/** In the style of files exported by Zwift's workout editor. */
const ZWIFT_FILE = `<workout_file>
    <author>Coach</author>
    <name>Over &amp; under</name>
    <description>Two blocks.&#10;Stay seated.</description>
    <sportType>bike</sportType>
    <tags>
        <tag name="INTERVALS"/>
        <tag name="sweetspot"/>
    </tags>
    <workout>
        <Warmup Duration="600" PowerLow="0.25" PowerHigh="0.75" pace="0" units="1"/>
        <SteadyState Duration="300" Power="0.88000001" Cadence="90" pace="0">
            <textevent timeoffset="0" message="Settle in"/>
            <TextEvent TimeOffset="120" message="Halfway" duration="5"/>
        </SteadyState>
        <IntervalsT Repeat="5" OnDuration="60" OffDuration="60" OnPower="1.2" OffPower=".5" Cadence="100" CadenceResting="85"/>
        <SolidState Duration="120" Power="0.6"/>
        <Freeride Duration="300" FlatRoad="1"/>
        <MaxEffort Duration="20"/>
        <Ramp Duration="120" PowerLow="0.6" PowerHigh="0.8"/>
        <Cooldown Duration="600" PowerLow="0.7" PowerHigh="0.3"/>
    </workout>
</workout_file>`;

describe('XML reader', () => {
  test('reads elements, attributes, text and entities', () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- c --><a x='1' y="&lt;2&gt;"><b>t &amp; u</b><c/><![CDATA[<raw>]]></a>`,
    );
    expect(root.name).toBe('a');
    expect(root.attributes).toEqual({ x: '1', y: '<2>' });
    expect(root.children.map((c) => c.name)).toEqual(['b', 'c']);
    expect(root.children[0]!.text).toBe('t & u');
    expect(root.text).toBe('<raw>');
  });

  test.each([
    ['an unclosed element', '<a><b></a>'],
    ['two roots', '<a/><b/>'],
    ['no root', '   '],
    ['an unclosed comment', '<a><!-- x</a>'],
  ])('rejects %s', (_, source) => {
    expect(() => parseXml(source)).toThrow(XmlError);
  });
});

describe('import', () => {
  const { workout, warnings } = parseZwo(ZWIFT_FILE, { id: 'id-1' });

  test('reads the header', () => {
    expect(workout).toMatchObject({
      id: 'id-1',
      name: 'Over & under',
      description: 'Two blocks.\nStay seated.',
      author: 'Coach',
      tags: ['INTERVALS', 'sweetspot'],
      powerUnit: 'ftp',
    });
  });

  test('reads every supported step', () => {
    expect(workout.steps).toEqual([
      { type: 'ramp', role: 'warmup', durationS: 600, from: 0.25, to: 0.75 },
      {
        type: 'steady',
        durationS: 300,
        power: 0.88,
        cadenceRpm: 90,
        cues: [
          { offsetS: 0, text: 'Settle in' },
          { offsetS: 120, text: 'Halfway', durationS: 5 },
        ],
      },
      {
        type: 'intervals',
        repeat: 5,
        onDurationS: 60,
        offDurationS: 60,
        onPower: 1.2,
        offPower: 0.5,
        onCadenceRpm: 100,
        offCadenceRpm: 85,
      },
      { type: 'steady', durationS: 120, power: 0.6 },
      { type: 'free', durationS: 300 },
      { type: 'free', durationS: 20, maxEffort: true },
      { type: 'ramp', durationS: 120, from: 0.6, to: 0.8 },
      { type: 'ramp', role: 'cooldown', durationS: 600, from: 0.7, to: 0.3 },
    ]);
  });

  test('display-only attributes cause no warnings', () => {
    expect(warnings).toEqual([]);
  });

  test('reports what it does not understand', () => {
    const result = parseZwo(
      `<workout_file><name>x</name><ShowCP20>1</ShowCP20><workout>
        <SteadyState Duration="60" Power="1" CadenceLow="80" CadenceHigh="100"/>
        <SteadyState Duration="60" Power="1" CadenceLow="80"/>
        <IntervalsT Repeat="2" OnDuration="30" OffDuration="30" OnPower="1.1" OffPower="0.5" PowerOnLow="1" PowerOnHigh="1.2"/>
        <Freeride Duration="60"><gameplayevent type="GPE_CAMERA"/></Freeride>
        <Mystery Duration="90"/>
        <RestDay/>
      </workout></workout_file>`,
      { id: 'x' },
    );
    expect(result.warnings).toEqual([
      'Ignored <ShowCP20>',
      'Ignored attribute CadenceLow on <SteadyState> (2 times)',
      'Ignored attribute CadenceHigh on <SteadyState>',
      'Ignored attribute PowerOnLow on <IntervalsT>',
      'Ignored attribute PowerOnHigh on <IntervalsT>',
      'Ignored <gameplayevent> inside <Freeride>',
      '<Mystery> is not supported and was replaced by free riding',
      'Ignored <RestDay>',
    ]);
    // The unknown element keeps the timeline intact.
    expect(result.workout.steps.at(-1)).toEqual({ type: 'free', durationS: 90 });
  });

  test('a power range on a steady step uses the middle', () => {
    const { workout: w, warnings: list } = parseZwo(
      `<workout_file><workout><SteadyState Duration="60" PowerLow="0.8" PowerHigh="0.9"/></workout></workout_file>`,
      { id: 'x', fileName: 'Tempo.zwo' },
    );
    expect(w.name).toBe('Tempo');
    expect(w.steps[0]).toEqual({ type: 'steady', durationS: 60, power: 0.85 });
    expect(list).toHaveLength(1);
  });

  test('ftpOverride turns targets into watts', () => {
    const { workout: w } = parseZwo(
      `<workout_file><ftpOverride>100</ftpOverride><workout>
        <Warmup Duration="30" PowerLow="0.5" PowerHigh="1.5"/>
        <Cooldown Duration="30" PowerLow="1" PowerHigh="0.25"/>
      </workout></workout_file>`,
      { id: 'x' },
    );
    expect(w.powerUnit).toBe('watts');
    expect(w.steps).toMatchObject([
      { from: 50, to: 150 },
      { from: 100, to: 25 },
    ]);
  });

  test('text events in <workout> are moved onto their step', () => {
    const { workout: w } = parseZwo(
      `<workout_file><workout>
        <SteadyState Duration="100" Power="0.5"/>
        <SteadyState Duration="100" Power="0.6"/>
        <textevent timeoffset="150" message="Middle of the second"/>
        <textevent timeoffset="10" message="Early"/>
      </workout></workout_file>`,
      { id: 'x' },
    );
    expect(w.steps[0]!.cues).toEqual([{ offsetS: 10, text: 'Early' }]);
    expect(w.steps[1]!.cues).toEqual([{ offsetS: 50, text: 'Middle of the second' }]);
  });

  test('names are matched without regard to case', () => {
    const { workout: w } = parseZwo(
      `<WORKOUT_FILE><Workout><steadystate duration="60" power="0.7"/></Workout></WORKOUT_FILE>`,
      { id: 'x' },
    );
    expect(w.steps[0]).toEqual({ type: 'steady', durationS: 60, power: 0.7 });
  });

  test.each([
    ['not XML', 'hello', 'Not a valid workout file'],
    ['another XML file', '<gpx></gpx>', 'Not a Zwift workout file'],
    ['a run', '<workout_file><sportType>run</sportType><workout/></workout_file>', 'run workout'],
    ['no workout section', '<workout_file><name>x</name></workout_file>', 'no <workout>'],
    ['no steps', '<workout_file><workout></workout></workout_file>', 'no steps'],
    [
      'an absurd power',
      '<workout_file><workout><SteadyState Duration="60" Power="50"/></workout></workout_file>',
      'out of range',
    ],
  ])('rejects %s', (_, source, message) => {
    expect(() => parseZwo(source, { id: 'x' })).toThrow(ZwoError);
    expect(() => parseZwo(source, { id: 'x' })).toThrow(message);
  });
});

describe('export', () => {
  test('a Zwift file survives import, export, import unchanged', () => {
    const first = parseZwo(ZWIFT_FILE, { id: 'a' }).workout;
    const second = parseZwo(writeZwo(first), { id: 'a' });
    expect(second.workout).toEqual(first);
    expect(second.warnings).toEqual([]);
  });

  test('a workout in watts survives the round trip', () => {
    const watts: Workout = {
      version: 1,
      id: 'w',
      name: 'Ramp <test>',
      description: 'Quotes " and ampersands &',
      author: '',
      tags: [],
      powerUnit: 'watts',
      steps: [
        { type: 'ramp', role: 'warmup', durationS: 300, from: 80, to: 125 },
        { type: 'steady', durationS: 60, power: 145 },
        { type: 'free', durationS: 10, maxEffort: true },
      ],
    };
    const text = writeZwo(watts);
    expect(text).toContain('<ftpOverride>100</ftpOverride>');
    expect(text).toContain('Power="1.45"');
    expect(parseZwo(text, { id: 'w' }).workout).toEqual(watts);
  });

  test('writes the element names Zwift uses', () => {
    const text = writeZwo(parseZwo(ZWIFT_FILE, { id: 'a' }).workout);
    for (const name of [
      'Warmup',
      'SteadyState',
      'IntervalsT',
      'FreeRide',
      'MaxEffort',
      'Ramp',
      'Cooldown',
      'textevent',
    ]) {
      expect(text).toContain(`<${name} `);
    }
    expect(text.startsWith('<workout_file>')).toBe(true);
  });
});

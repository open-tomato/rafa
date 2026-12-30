/**
 * Tests for how a report writes a device (`report-devices.ts`): every row
 * of the label table in its module note, the cases where two of them
 * meet, and the json fields. Pure over planted names, so no store and no
 * device record is opened; `report-devices-read.test.ts` reads those.
 */
import type { DeviceNames, OwnDevice } from './report-devices.js';

import { describe, expect, it } from 'bun:test';

import { deviceLabels, reportDevice, UNKNOWN_DEVICE } from './report-devices.js';

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';
const THIRD = '9c0d1e2f-0000-4000-8000-000000000003';

/** Recorded names by device id, newest first, and this machine's own device, none unless given. */
function names(recorded: Readonly<Record<string, readonly string[]>>, own: OwnDevice | null = null): DeviceNames {
  return { own, recorded: new Map(Object.entries(recorded)) };
}

/** The labels of `deviceIds`, in the answer's order. */
function labels(deviceIds: readonly (string | null)[], given: DeviceNames): string[] {
  return [...deviceLabels(deviceIds, given).values()];
}

describe('deviceLabels', () => {
  it('writes a device with one name, unique in the report, by that name', () => {
    expect(labels([LAPTOP, STUDIO], names({ [LAPTOP]: ['laptop'], [STUDIO]: ['studio'] }))).toEqual(['laptop', 'studio']);
  });

  it('writes a device with more than one name by the latest, with a *', () => {
    expect(labels([STUDIO], names({ [STUDIO]: ['studio', 'attic', 'desk'] }))).toEqual(['studio*']);
  });

  it('writes this machine\'s own device by the name in effect, with a * when another is recorded', () => {
    const recorded = { [LAPTOP]: ['desk', 'laptop'], [STUDIO]: ['attic', 'studio'] };

    // The laptop took its first name up again, which records no row; the studio is another machine.
    expect(labels([LAPTOP, STUDIO], names(recorded, { deviceId: LAPTOP, name: 'laptop' }))).toEqual(['laptop*', 'attic*']);
    expect(labels([LAPTOP, STUDIO], names(recorded))).toEqual(['desk*', 'attic*']);
  });

  it.each([
    ['the only recorded one', ['laptop'], 'laptop'],
    ['not recorded yet, beside no other', [], 'laptop'],
    ['not recorded yet, beside another', ['desk'], 'laptop*'],
  ])('writes the own device by a name in effect that is %s', (_what, recorded, label) => {
    expect(labels([LAPTOP], names({ [LAPTOP]: recorded }, { deviceId: LAPTOP, name: 'laptop' }))).toEqual([label]);
  });

  it('writes the own device as any other when no name is in effect', () => {
    const own = { deviceId: LAPTOP, name: null };

    expect(labels([LAPTOP], names({ [LAPTOP]: ['desk', 'laptop'] }, own))).toEqual(['desk*']);
    expect(labels([LAPTOP], names({}, own))).toEqual(['1a2b3c4d']);
  });

  it('puts the start of the id after a name two devices share, and leaves a third as it is', () => {
    const shared = names({ [LAPTOP]: ['laptop'], [STUDIO]: ['laptop'], [THIRD]: ['studio'] });

    expect(labels([LAPTOP, STUDIO, THIRD], shared)).toEqual(['laptop·1a2b3c4d', 'laptop·5e6f7a8b', 'studio']);
  });

  it('puts the * last on the one of two sharing devices that has several names', () => {
    const shared = names({ [LAPTOP]: ['laptop'], [STUDIO]: ['laptop', 'studio'] });

    expect(labels([LAPTOP, STUDIO], shared)).toEqual(['laptop·1a2b3c4d', 'laptop·5e6f7a8b*']);
  });

  it('counts the name in effect as shared, and an older name as not', () => {
    const recorded = { [LAPTOP]: ['desk'], [STUDIO]: ['studio', 'desk'] };

    expect(labels([LAPTOP, STUDIO], names(recorded, { deviceId: LAPTOP, name: 'studio' }))).toEqual(['studio·1a2b3c4d*', 'studio·5e6f7a8b*']);
    expect(labels([LAPTOP, STUDIO], names(recorded))).toEqual(['desk', 'studio*']);
  });

  it('judges a shared name over the devices handed in alone, each once', () => {
    const shared = names({ [LAPTOP]: ['laptop'], [STUDIO]: ['laptop'] });

    expect(labels([LAPTOP, LAPTOP], shared)).toEqual(['laptop']);
    expect(labels([LAPTOP, STUDIO, LAPTOP], shared)).toHaveLength(2);
  });

  it('writes a device with no name by the first 8 characters of its id', () => {
    expect(labels([LAPTOP, STUDIO], names({}))).toEqual(['1a2b3c4d', '5e6f7a8b']);
    expect(labels([LAPTOP], names({ [LAPTOP]: ['\u200b', '\u001b[0m'] }))).toEqual(['1a2b3c4d']);
  });

  it('writes a device that is not known as unknown, counted once', () => {
    const answer = deviceLabels([null, LAPTOP, null], names({ [LAPTOP]: ['laptop'] }));

    expect([...answer]).toEqual([[null, UNKNOWN_DEVICE], [LAPTOP, 'laptop']]);
    expect(UNKNOWN_DEVICE).toBe('unknown');
  });

  it('cleans a recorded name before it is written and before it is compared', () => {
    const planted = names({ [LAPTOP]: ['\u001b[31mlaptop\u001b[0m\n'], [STUDIO]: ['lap\u202etop'], [THIRD]: ['\u001b[2Jstudio'] });

    expect(labels([LAPTOP, STUDIO, THIRD], planted)).toEqual(['laptop·1a2b3c4d', 'laptop·5e6f7a8b', 'studio']);
  });

  it('gives no * for two recorded names that clean to one', () => {
    expect(labels([LAPTOP], names({ [LAPTOP]: ['\u001b[31mlaptop\u001b[0m', 'laptop'] }))).toEqual(['laptop']);
  });

  it('answers nothing for no devices', () => {
    expect(labels([], names({ [LAPTOP]: ['laptop'] }))).toEqual([]);
  });
});

describe('reportDevice', () => {
  it('answers the plain latest name and every recorded one, newest first', () => {
    expect(reportDevice(STUDIO, names({ [STUDIO]: ['studio', 'attic'] })))
      .toEqual({ deviceId: STUDIO, deviceName: 'studio', deviceNames: ['studio', 'attic'] });
  });

  it('answers the name in effect for the own device, and the recorded names as they are', () => {
    const own = { deviceId: LAPTOP, name: 'laptop' };

    expect(reportDevice(LAPTOP, names({ [LAPTOP]: ['desk', 'laptop'] }, own)))
      .toEqual({ deviceId: LAPTOP, deviceName: 'laptop', deviceNames: ['desk', 'laptop'] });
    expect(reportDevice(LAPTOP, names({}, own))).toEqual({ deviceId: LAPTOP, deviceName: 'laptop', deviceNames: [] });
  });

  it('answers no name for a device that has none, and no id for one that is not known', () => {
    const given = names({}, { deviceId: LAPTOP, name: 'laptop' });

    expect(reportDevice(STUDIO, given)).toEqual({ deviceId: STUDIO, deviceName: null, deviceNames: [] });
    expect(reportDevice(null, given)).toEqual({ deviceId: null, deviceName: null, deviceNames: [] });
  });

  it('cleans the names, dates two that clean to one by the earlier, and drops one with nothing left', () => {
    const stored = ['\u001b[31mlaptop\u001b[0m', 'desk', '\u200b', 'laptop'];

    expect(reportDevice(LAPTOP, names({ [LAPTOP]: stored })))
      .toEqual({ deviceId: LAPTOP, deviceName: 'desk', deviceNames: ['desk', 'laptop'] });
  });
});

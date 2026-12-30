/**
 * Tests for the notice of a minted device record (`messages.ts`), read as
 * the text output prints it.
 */
import { describe, expect, it } from 'bun:test';

import { messageLines, plainLine } from '../core/output/index.js';

import { deviceMinted } from './messages.js';

const ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';

describe('deviceMinted', () => {
  it('names the device and the key that renames it, on one line', () => {
    const message = deviceMinted({ deviceId: ID, name: 'laptop' });

    expect(message.name).toBe('device.minted');
    expect(message.data).toEqual({ deviceId: ID, deviceName: 'laptop' });
    expect(message.summary)
      .toBe('device name: laptop (used for effort synchronization; change it by setting device.name in your user config)');
    expect(messageLines(message).map(plainLine)).toEqual([message.summary]);
  });

  it('shows the start of the id for a device with no name, and says in its data that there is none', () => {
    const message = deviceMinted({ deviceId: ID, name: null });

    expect(message.data).toEqual({ deviceId: ID, deviceName: null });
    expect(message.summary).toStartWith('device name: 3f0c1f5e (used for effort synchronization;');
  });

  it('cleans a name handed in as it came', () => {
    const message = deviceMinted({ deviceId: ID, name: '\u001b[31mstudio\u001b[0m\n' });

    expect(message.data.deviceName).toBe('studio');
    expect(message.summary).toStartWith('device name: studio (');
  });
});

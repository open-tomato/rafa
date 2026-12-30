/**
 * What rafa says about this device, as typed messages. The words are in
 * `messages.en.ts` beside this file.
 */
import type { DeviceRecord } from './record.js';
import type { Message } from '../ports/index.js';

import { createTranslator, line, plainLine } from '../core/output/index.js';

import { MESSAGES_EN } from './messages.en.js';
import { cleanDeviceName, shortDeviceId } from './name.js';

const words = createTranslator(MESSAGES_EN);

/** The device {@link deviceMinted} names. `deviceName` is null for one with no name. */
export type DeviceMintedMessage = Message<'device.minted', { readonly deviceId: string; readonly deviceName: string | null }>;

/**
 * The notice that this machine has a device record now, for the command
 * that minted it and no other: it names the device and the setting that
 * renames it. A device with no name is shown by the start of its id.
 *
 * @param device - The device's id, and its name as it stands, cleaned here.
 */
export function deviceMinted(device: Pick<DeviceRecord, 'deviceId' | 'name'>): DeviceMintedMessage {
  const { deviceId, name } = device;
  const deviceName = name === null
    ? null
    : cleanDeviceName(name);
  const notice = line(words('device.minted', { name: deviceName ?? shortDeviceId(deviceId) }));
  return { name: 'device.minted', data: { deviceId, deviceName }, summary: plainLine(notice) };
}

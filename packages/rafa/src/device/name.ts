/**
 * A device's name: how one is cleaned, the one a hostname gives, and what
 * stands in for a device that has none.
 *
 * ## The cleaning
 *
 * A name can come from another machine, through a merged store or a hub,
 * and it is printed to a terminal. {@link cleanDeviceName} is the one
 * function that makes such text safe to print. It is used when a name is
 * recorded and again when a report draws it, so a name an older or another
 * tool recorded is cleaned too. Cleaning a clean name changes nothing. In
 * order:
 *
 *  1. An escape code is taken out whole, a colour's `[31m` with it.
 *  2. Every other character that prints nothing is dropped, leaving no
 *     gap: control, zero-width and direction-changing ones, tag
 *     characters, fillers, variation selectors, half a surrogate pair, and
 *     code points Unicode has not assigned.
 *  3. A run of white space, line breaks included, becomes one space, and
 *     none is left at either end.
 *  4. The name is cut at {@link DEVICE_NAME_LIMIT} characters, counted as
 *     code points, so no emoji is cut in half.
 *
 * Text with nothing left is no name, and the answer is null. A name is for
 * a person to read: two devices may share one, so nothing matches devices
 * by it.
 */
import { stripVTControlCharacters } from 'node:util';

/** The most characters a name holds. */
export const DEVICE_NAME_LIMIT = 64;

/** How many characters of a device's id stand for it where it has no name. */
const SHORT_ID_LENGTH = 8;

/** Each character that prints nothing, the ones that move to another line or column left out. */
const UNPRINTED = /(?![\t-\r\u0085])[\p{C}\p{DI}]/gu;

/** A run of white space, the next-line control with it. */
const WHITE_SPACE = /[\s\u0085]+/gu;

/**
 * `text` as a device's name, or null when nothing in it prints; see the
 * module note.
 *
 * @example
 * cleanDeviceName('\u001b[31mmy\nlaptop\u001b[0m'); // 'my laptop'
 */
export function cleanDeviceName(text: string): string | null {
  const printed = stripVTControlCharacters(text)
    .replace(UNPRINTED, '')
    .replace(WHITE_SPACE, ' ')
    .trim();
  // Trimmed again, since the cut can fall just after a space.
  const name = [...printed].slice(0, DEVICE_NAME_LIMIT).join('')
    .trimEnd();
  return name === ''
    ? null
    : name;
}

/**
 * The name a machine gets from its hostname: what stands before the first
 * dot, cleaned. Null when that is empty.
 *
 * @example
 * defaultDeviceName('laptop.local'); // 'laptop'
 */
export function defaultDeviceName(hostname: string): string | null {
  const [label = ''] = hostname.split('.');
  return cleanDeviceName(label);
}

/** The first characters of `deviceId`, shown for a device with no name. */
export function shortDeviceId(deviceId: string): string {
  return deviceId.slice(0, SHORT_ID_LENGTH);
}

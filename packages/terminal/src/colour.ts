/**
 * Whether output may be coloured.
 *
 * The decision follows the two environment variables terminals agree on,
 * in this order:
 *
 *   1. `FORCE_COLOR` set to anything but `0`, `false` or nothing: colour
 *      is on, whatever the stream is. Set to `0` or `false`, it is off.
 *   2. Else `NO_COLOR` set to anything but nothing: colour is off.
 *   3. Else colour is on when the stream is a terminal.
 */

/** The values of `FORCE_COLOR` that turn colour off. */
const FORCE_OFF: readonly string[] = ['0', 'false'];

/**
 * Says whether output may be coloured.
 *
 * @param env - The environment, read for `FORCE_COLOR` and `NO_COLOR`.
 * @param isTerminal - Whether the output goes to a terminal that shows colour.
 * @returns Whether colour is on.
 */
export function colourEnabled(env: Readonly<Record<string, string | undefined>>, isTerminal: boolean): boolean {
  const force = env.FORCE_COLOR ?? '';
  if (force !== '') return !FORCE_OFF.includes(force.toLowerCase());
  if ((env.NO_COLOR ?? '') !== '') return false;
  return isTerminal;
}

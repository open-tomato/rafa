/**
 * How the return cell writes a length of time.
 */

const SECOND_MS = 1_000;
const MINUTE_SECONDS = 60;
const HOUR_MINUTES = 60;

/** Two units side by side: the small one with two digits, left out when it is zero. */
function joinUnits(large: string, small: number, unit: string): string {
  return small === 0
    ? large
    : `${large} ${String(small).padStart(2, '0')}${unit}`;
}

/**
 * Writes a length of time in its two largest units, such as `3m 20s` or
 * `1h 05m`. The rest is cut off, never rounded up, and hours are the
 * largest unit.
 *
 * @param ms - The length in milliseconds. A negative one, from a clock that was set back, reads as zero.
 * @returns The text, with a smaller unit of zero left out: `18m`, `1h`.
 */
export function formatSpan(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / SECOND_MS);
  if (seconds < MINUTE_SECONDS) return `${seconds}s`;
  const minutes = Math.floor(seconds / MINUTE_SECONDS);
  if (minutes < HOUR_MINUTES) return joinUnits(`${minutes}m`, seconds % MINUTE_SECONDS, 's');
  return joinUnits(`${Math.floor(minutes / HOUR_MINUTES)}h`, minutes % HOUR_MINUTES, 'm');
}

/** The digits of an hour and of a minute. */
const CLOCK_DIGITS = 2;

/**
 * Writes a time of day as `14:02`, in the time zone of the machine.
 *
 * @param at - The time, in milliseconds since 1970.
 * @returns The hour and the minute, each with two digits.
 */
export function formatClock(at: number): string {
  const time = new Date(at);
  return [time.getHours(), time.getMinutes()]
    .map((part) => String(part).padStart(CLOCK_DIGITS, '0'))
    .join(':');
}

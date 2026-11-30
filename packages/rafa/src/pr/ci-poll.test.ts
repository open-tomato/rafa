/**
 * Tests for `ci-poll.ts`: the interval both waits poll a pull request's
 * checks at is twenty seconds, a positive whole number of milliseconds;
 * and `pollCi` reads until a reading settles or the bound is reached,
 * on the clock and sleep it is handed, so no case sleeps.
 *
 * Controls: the bound case is read beside the same readings with a
 * bound one interval longer, which settles, so the cut is the bound's
 * and not the readings'.
 */
import { describe, expect, it } from 'bun:test';

import { CI_POLL_INTERVAL_MS, pollCi } from './ci-poll.js';

describe('CI_POLL_INTERVAL_MS', () => {
  it('is twenty seconds', () => {
    expect(CI_POLL_INTERVAL_MS).toBe(20_000);
  });

  it('is a positive integer of milliseconds', () => {
    expect(Number.isInteger(CI_POLL_INTERVAL_MS)).toBe(true);
    expect(CI_POLL_INTERVAL_MS).toBeGreaterThan(0);
  });
});

/** A fake clock the sleep moves, the readings handed out in order, and the sleeps asked for. */
function fakeRun(readings: readonly string[]): {
  read: () => Promise<string>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  sleeps: () => readonly number[];
} {
  let at = 1_000;
  let next = 0;
  const sleeps: number[] = [];
  return {
    read: () => {
      const reading = readings[Math.min(next, readings.length - 1)] ?? 'none';
      next += 1;
      return Promise.resolve(reading);
    },
    now: () => at,
    sleep: (ms) => {
      sleeps.push(ms);
      at += ms;
      return Promise.resolve();
    },
    sleeps: () => [...sleeps],
  };
}

describe('pollCi', () => {
  it('reads again at CI_POLL_INTERVAL_MS until a reading settles, and answers it', async () => {
    const run = fakeRun(['running', 'running', 'done']);
    const seen: (readonly [string, number])[] = [];

    const result = await pollCi({
      read: run.read,
      settled: (reading) => reading === 'done',
      timeoutMs: 600_000,
      now: run.now,
      sleep: run.sleep,
      onPoll: (reading, elapsedMs) => seen.push([reading, elapsedMs]),
    });

    expect(result).toEqual({ reading: 'done', settled: true, polls: 3, elapsedMs: 2 * CI_POLL_INTERVAL_MS });
    expect(run.sleeps()).toEqual([CI_POLL_INTERVAL_MS, CI_POLL_INTERVAL_MS]);
    expect(seen).toEqual([['running', 0], ['running', CI_POLL_INTERVAL_MS], ['done', 2 * CI_POLL_INTERVAL_MS]]);
  });

  it('answers a first reading that settles without sleeping', async () => {
    const run = fakeRun(['done']);

    const result = await pollCi({ read: run.read, settled: () => true, timeoutMs: 1, now: run.now, sleep: run.sleep });

    expect(result).toEqual({ reading: 'done', settled: true, polls: 1, elapsedMs: 0 });
    expect(run.sleeps()).toEqual([]);
  });

  it('stops unsettled once the next read would reach the bound, beside a bound one interval longer that settles', async () => {
    const readings = ['running', 'running', 'running', 'done'];
    const cut = fakeRun(readings);
    const longer = fakeRun(readings);
    const settled = (reading: string): boolean => reading === 'done';

    const short = await pollCi({ read: cut.read, settled, timeoutMs: 60_000, intervalMs: 20_000, now: cut.now, sleep: cut.sleep });
    const long = await pollCi({ read: longer.read, settled, timeoutMs: 80_000, intervalMs: 20_000, now: longer.now, sleep: longer.sleep });

    expect(short).toEqual({ reading: 'running', settled: false, polls: 3, elapsedMs: 40_000 });
    expect(long).toEqual({ reading: 'done', settled: true, polls: 4, elapsedMs: 60_000 });
  });

  it('ends with the error a read throws', async () => {
    const read = (): Promise<string> => Promise.reject(new Error('gh run list failed'));

    const polled = pollCi({ read, settled: () => true, timeoutMs: 1, sleep: () => Promise.resolve() });

    await expect(polled).rejects.toThrow('gh run list failed');
  });
});

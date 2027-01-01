import { describe, expect, test } from 'bun:test';

import { createSystemClock } from './clock.js';

describe('createSystemClock', () => {
  test('tells the time of day', () => {
    const before = Date.now();
    const now = createSystemClock().now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  test('runs a timer, and not one that was called off', async () => {
    const clock = createSystemClock();
    const ran: string[] = [];
    const callOff = clock.setTimeout(() => { ran.push('called off'); }, 0);
    callOff();
    await new Promise<void>((resolve) => {
      clock.setTimeout(() => {
        ran.push('ran');
        resolve();
      }, 1);
    });
    expect(ran).toEqual(['ran']);
  });
});

import type { Drag } from './drag.js';

import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';

import { followDrag, REST_MS } from './drag.js';

describe('followDrag', () => {
  let rests = 0;
  let drag: Drag;

  beforeEach(() => {
    jest.useFakeTimers();
    rests = 0;
    drag = followDrag({
      columns: 80,
      onRest: () => {
        rests += 1;
      },
    });
  });

  afterEach(() => {
    drag.stop();
    jest.useRealTimers();
  });

  it('begins when the window gets too narrow for a row, and ends once it rests', () => {
    expect(drag.active()).toBe(false);
    drag.resized(60, 62);
    expect(drag.active()).toBe(true);

    jest.advanceTimersByTime(REST_MS - 1);
    expect([drag.active(), rests]).toEqual([true, 0]);
    jest.advanceTimersByTime(1);
    expect([drag.active(), rests]).toEqual([false, 1]);
  });

  it('is one drag for steps that follow each other, those that widen the window included', () => {
    for (const columns of [60, 50, 40, 70]) {
      drag.resized(columns, 62);
      jest.advanceTimersByTime(REST_MS - 1);
      expect([drag.active(), rests]).toEqual([true, 0]);
    }
    jest.advanceTimersByTime(1);
    expect([drag.active(), rests]).toEqual([false, 1]);
  });

  it('does not begin while every row fits, nor when the window only gets wider or lower', () => {
    drag.resized(62, 62);
    expect(drag.active()).toBe(false);
    drag.resized(62, 90);
    expect(drag.active()).toBe(false);
    drag.resized(70, 90);
    expect(drag.active()).toBe(false);
  });

  it('is told of no rest once it was stopped', () => {
    drag.resized(40, 62);
    drag.stop();
    jest.advanceTimersByTime(REST_MS * 2);
    expect([drag.active(), rests]).toEqual([false, 0]);
  });
});

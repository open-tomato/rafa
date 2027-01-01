/**
 * Tests for the signal behind a key. The function that sends it is always
 * one of the test's own: the real one would reach the test runner. What the
 * real one does is in `test/keyboard.integration.test.ts`, whose programs
 * have a process group to themselves.
 */
import type { KeySignal } from './interrupt.js';

import { describe, expect, it } from 'bun:test';

import { raiseSignal, signalIn } from './interrupt.js';

describe('signalIn', () => {
  const cases: readonly (readonly [string, string, KeySignal | null])[] = [
    ['Ctrl+C', '\u0003', 'SIGINT'],
    ['Ctrl+Z', '\u001a', 'SIGTSTP'],
    ['Ctrl+C among other keys', 'ab\u0003c', 'SIGINT'],
    ['the first of two', '\u001a\u0003', 'SIGTSTP'],
    ['the letter c', 'c', null],
    ['Enter', '\r', null],
    ['an arrow', '\u001b[A', null],
    ['nothing', '', null],
  ];

  it.each(cases)('reads %s', (_name, typed, signal) => {
    expect(signalIn(typed)).toBe(signal);
  });
});

describe('raiseSignal', () => {
  /** What {@link raiseSignal} calls, in order, each call by its name and what it was given. */
  function raised(signal: KeySignal): string[] {
    const calls: string[] = [];
    raiseSignal(signal, {
      giveBack: () => calls.push('give back'),
      kill: (pid, sent) => calls.push(`kill ${pid} ${sent}`),
      takeBack: () => calls.push('take back'),
    });
    return calls;
  }

  it.each(['SIGINT', 'SIGTSTP'] as const)('gives the terminal back, and then sends %s to the whole group', (signal) => {
    expect(raised(signal)).toEqual(['give back', `kill 0 ${signal}`]);
  });

  it('takes the terminal again a turn later, once and not before', async () => {
    const calls = raised('SIGTSTP');
    await Promise.resolve();
    expect(calls).not.toContain('take back');

    await Bun.sleep(1);
    expect(calls).toEqual(['give back', 'kill 0 SIGTSTP', 'take back']);
  });

  it('sends nothing when the terminal cannot be given back', async () => {
    const calls: string[] = [];
    const raise = (): void => raiseSignal('SIGINT', {
      giveBack: () => {
        throw new Error('still drawn');
      },
      kill: () => calls.push('kill'),
      takeBack: () => calls.push('take back'),
    });

    expect(raise).toThrow('still drawn');
    await Bun.sleep(1);
    expect(calls).toEqual([]);
  });
});

/**
 * Tests for the stand-in a view's Ink reads its keys from. What Ink makes of
 * it in a terminal is in `test/view.integration.test.ts`.
 */
import { describe, expect, it } from 'bun:test';

import { createStandIn } from './stand-in.js';

/** Reads `input` as Ink does. Answers what it has read, and what stops it. */
function readAsInk(input: NodeJS.ReadStream): { readonly read: string[]; readonly stop: () => void } {
  const read: string[] = [];
  const take = (): void => {
    for (let chunk: unknown = input.read(); chunk !== null; chunk = input.read()) read.push(String(chunk));
  };
  input.setEncoding('utf8');
  input.on('readable', take);
  return { read, stop: () => void input.off('readable', take) };
}

/** Lets the stream hand on what was pushed. */
async function handedOn(): Promise<void> {
  await Bun.sleep(1);
}

describe('createStandIn', () => {
  it('is a terminal, whose raw mode and hold on the program nobody can change', () => {
    const { input } = createStandIn();

    expect(input.isTTY).toBe(true);
    expect(input.setRawMode(false)).toBe(input);
    expect(input.isRaw).toBe(true);
    expect(input.ref()).toBe(input);
    expect(input.unref()).toBe(input);
  });

  it('hands on what is pushed as it came, in order', async () => {
    const { input, push } = createStandIn();
    const { read } = readAsInk(input);
    for (const typed of ['a', '\u001b[A', '\u001b', '\u00e9']) {
      push(typed);
      await handedOn();
    }

    expect(read).toEqual(['a', '\u001b[A', '\u001b', '\u00e9']);
  });

  it('drops what is pushed while nobody reads, and goes on for the next reader', async () => {
    const { input, push } = createStandIn();
    push('before');
    const first = readAsInk(input);
    push('a');
    await handedOn();
    first.stop();
    push('between');
    await handedOn();
    const second = readAsInk(input);
    push('b');
    await handedOn();

    expect(first.read).toEqual(['a']);
    expect(second.read).toEqual(['b']);
  });

  it('hands on nothing once it is stopped', async () => {
    const { input, push, stop } = createStandIn();
    const { read } = readAsInk(input);
    stop();
    push('late');
    await handedOn();

    expect(read).toEqual([]);
  });
});

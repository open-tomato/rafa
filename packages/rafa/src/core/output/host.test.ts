/**
 * Tests for `host.ts`: which terminal host is read inside a scope, beside
 * another one, and once it has ended, and how `lendTerminal` runs a body
 * with it and without one.
 */
import type { TerminalHost } from './host.js';

import { describe, expect, it } from 'bun:test';

import { lendTerminal, runWithTerminalHost, terminalHost } from './host.js';

/** A host that draws nothing, a new object on each call so two are told apart. */
function fakeHost(): TerminalHost {
  return { echo: () => {}, lend: (body) => body() };
}

describe('the terminal host', () => {
  it('is null outside every scope', () => {
    expect(terminalHost()).toBeNull();
  });

  it('is the one set inside its scope, across an await, and the scope answers what its body answers', async () => {
    const host = fakeHost();

    const read = await runWithTerminalHost(host, async () => {
      const before = terminalHost();
      await Promise.resolve();
      return [before, terminalHost()];
    });

    expect(read[0]).toBe(host);
    expect(read[1]).toBe(host);
  });

  it('is each scope\'s own when two overlap', async () => {
    const hostA = fakeHost();
    const hostB = fakeHost();
    const bothOpen = Promise.withResolvers<void>();
    const firstEnded = Promise.withResolvers<void>();

    // The first reads while the second is open, and the second again once the first has ended.
    const first = runWithTerminalHost(hostA, async () => {
      await bothOpen.promise;
      return terminalHost();
    });
    const second = runWithTerminalHost(hostB, async () => {
      const whileBothOpen = terminalHost();
      bothOpen.resolve();
      await firstEnded.promise;
      return [whileBothOpen, terminalHost()];
    });
    const readByFirst = await first;
    firstEnded.resolve();
    const readBySecond = await second;

    expect(readByFirst).toBe(hostA);
    expect(readBySecond[0]).toBe(hostB);
    expect(readBySecond[1]).toBe(hostB);
  });

  it('is the outer one again after a scope inside it', () => {
    const outer = fakeHost();
    const inner = fakeHost();

    const read = runWithTerminalHost(outer, () => [runWithTerminalHost(inner, terminalHost), terminalHost()]);

    expect(read[0]).toBe(inner);
    expect(read[1]).toBe(outer);
  });

  it('is gone once the scope ends', async () => {
    const read = await runWithTerminalHost(fakeHost(), async () => terminalHost());

    expect(read).not.toBeNull();
    expect(terminalHost()).toBeNull();
  });

  it('is gone once the scope ends by a throw or a rejection', async () => {
    const fail = (): never => {
      throw new Error('stopped');
    };

    expect(() => runWithTerminalHost(fakeHost(), fail)).toThrow('stopped');
    expect(terminalHost()).toBeNull();

    const rejected = runWithTerminalHost(fakeHost(), async () => {
      await Promise.resolve();
      fail();
    });
    await expect(rejected).rejects.toThrow('stopped');
    expect(terminalHost()).toBeNull();
  });
});

/** A host that keeps what `read` answers as each lent body begins, and once it has ended. */
function recordingHost<T>(read: () => T): { readonly host: TerminalHost; readonly lent: { readonly before: T; readonly after: T }[] } {
  const lent: { readonly before: T; readonly after: T }[] = [];
  const host: TerminalHost = {
    echo: () => {},
    lend: async (body) => {
      const before = read();
      try {
        return await body();
      } finally {
        lent.push({ before, after: read() });
      }
    },
  };
  return { host, lent };
}

describe('lendTerminal', () => {
  it('runs its body inside lend when there is a host, and answers what the body answers', async () => {
    const seen: string[] = [];
    const { host, lent } = recordingHost(() => seen.join());

    const answer = await runWithTerminalHost(host, () => lendTerminal(async () => {
      await Promise.resolve();
      seen.push('ran');
      return 7;
    }));

    expect(answer).toBe(7);
    expect(lent).toEqual([{ before: '', after: 'ran' }]);
  });

  it('lets a rejection through once the host has the terminal back', async () => {
    const { host, lent } = recordingHost(() => null);

    await expect(runWithTerminalHost(host, () => lendTerminal(() => Promise.reject(new Error('child failed')))))
      .rejects.toThrow('child failed');

    expect(lent).toHaveLength(1);
  });

  it('runs its body on its own when nothing is drawn', async () => {
    expect(await lendTerminal(async () => 7)).toBe(7);
    await expect(lendTerminal(() => Promise.reject(new Error('child failed')))).rejects.toThrow('child failed');
  });
});

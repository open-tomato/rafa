/**
 * Tests for reading the process groups, over tables and programs that say
 * something else than expected. What a real foreground and background say is
 * in `test/keyboard.integration.test.ts`, in a pseudo-terminal.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { groupsFromPs, groupsFromStatus } from './foreground.js';

let folder = '';

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'terminal-foreground-'));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** The groups read off a table that says `status`. */
function read(status: string): ReturnType<typeof groupsFromStatus> {
  const file = join(folder, 'stat');
  writeFileSync(file, status);
  return groupsFromStatus(file);
}

describe('groupsFromStatus', () => {
  it('reads the program\'s group and the one that has the terminal', () => {
    expect(read('40 (bun) S 39 38 37 34817 36 4194304 1 0\n')).toEqual({ own: 38, foreground: 36 });
  });

  it('is not misled by a name with blanks and brackets', () => {
    expect(read('40 (a) 1 2 (b c) S 39 38 37 34817 36 4194304\n')).toEqual({ own: 38, foreground: 36 });
  });

  it('reads a program with no terminal as one that no group has the terminal of', () => {
    expect(read('40 (bun) S 39 38 37 0 -1 4194304\n')).toEqual({ own: 38, foreground: -1 });
  });

  it.each([
    ['nothing', ''],
    ['a table cut short', '40 (bun) S 39 38'],
    ['words where numbers belong', 'a table of some other system, with more than six words'],
  ])('answers null for %s', (_name, status) => {
    expect(read(status)).toBeNull();
  });

  it('answers null where there is no table', () => {
    expect(groupsFromStatus(join(folder, 'missing'))).toBeNull();
  });
});

describe('groupsFromPs', () => {
  it('reads both groups of this very process', () => {
    expect(groupsFromPs()).toEqual({ own: expect.any(Number), foreground: expect.any(Number) });
  });

  it.each([
    ['is not installed', 'no-such-program-as-this'],
    ['says nothing', 'true'],
    ['says something else', 'echo'],
  ])('answers null when the program %s', (_name, command) => {
    expect(groupsFromPs(command)).toBeNull();
  });
});

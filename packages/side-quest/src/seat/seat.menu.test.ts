/** The menu on the fakes: the list, the note, and what each key does to the quest that is open. */
import { writeFileSync } from 'node:fs';

import { afterEach, describe, expect, test } from 'bun:test';

import { openContractQuest, openQuest, removeStateFolders, setup, shell, wait } from '../testdata/seat-context.js';

const STOP = { event: 'stop', graceMs: 5_000 } as const;
const RESUME = { event: 'resume', run: 'pr-1812' } as const;
const QUESTION = 'Check stale packages is open: s stop and save · c close · Esc back';

afterEach(removeStateFolders);

describe('the menu', () => {
  test('offers what can be done as things stand', async () => {
    const context = await setup();
    const { surface } = context;
    context.seat.begin(wait);
    await context.clock.advance(0);
    await surface.press('\x1d\x1b');
    expect(surface.printed.at(-1)).toBe('^] menu: q quests · Esc back');
    await openQuest(context);
    await surface.press('\x1d');
    expect(surface.printed.at(-1)).toBe('^] menu: q quests · p park · m main thread now · x stop Check stale packages · Esc back');
    await surface.press('p\x1d');
    expect(surface.printed.at(-1)).toBe('^] menu: q quests · r resume Check stale packages · x stop Check stale packages · Esc back');
  });

  test('names the chord the host picked', async () => {
    const { seat, surface } = await setup({ options: { escapeKey: 'ctrl+g' } });
    seat.begin(wait);
    await surface.press('\x1d');
    expect(surface.printed).toEqual(['side quests (3) · ^G q']);
    await surface.press('\x07');
    expect(surface.printed.at(-1)).toBe('^G menu: q quests · Esc back');
  });

  test.each([['Escape', '\x1b'], ['the chord again', '\x1d']])('%s shows the quest again and tells it', async (_name, key) => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1d');
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    await context.surface.press(key);
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.at(-1)).toEqual(RESUME);
    await context.surface.press('z');
    expect(quest.keys).toEqual(['z']);
  });

  test('a plain program that is shown again is made to paint by a change of size', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await context.clock.advance(1_500);
    await context.surface.press('\x1d\x1b');
    expect(quest.resizes).toEqual([{ cols: 80, rows: 22 }, { cols: 80, rows: 23 }]);
  });

  test('a key it does not offer changes nothing', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await context.surface.press('\x1dr\x1b[Az');
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    await context.surface.press('\x1b');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.keys).toEqual([]);
  });

  test('a window under three rows opens none', async () => {
    const { seat, surface } = await setup({ size: { cols: 80, rows: 2 } });
    seat.begin(wait);
    await surface.press('\x1dq');
    expect(surface.printed).toEqual(['this window is too small for a side quest']);
    surface.resizeTo(80, 3);
    await surface.press('\x1d');
    expect(surface.printed.at(-1)).toBe('^] menu: q quests · Esc back');
  });
});

describe('the list', () => {
  test('a changing chore is listed after the wait and cannot be picked', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq');
    expect(context.surface.printed.join('\n')).toContain('now:\n  1 Check stale packages\n  2 Sudoku\n  3 Shell\nafter this wait:\n  Update packages');
    await context.surface.press('4\r');
    expect(context.launcher.quests).toEqual([]);
  });

  test('is ordered by the time that is left when it is opened', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.clock.advance(1_000_000);
    await context.surface.press('\x1dq');
    expect(context.surface.printed.join('\n')).toContain('now:\n  1 Check stale packages\n  2 Shell\n  3 Sudoku');
  });

  test('goes on with letters after nine quests, and picks by them', async () => {
    const records = Array.from({ length: 11 }, (_none, index) => ({ ...shell, id: `q${index + 1}`, name: `Quest ${index + 1}` }));
    const context = await setup({ records });
    context.seat.begin(wait);
    await context.surface.press('\x1dq');
    expect(context.surface.printed.join('\n')).toContain('  9 Quest 9\n  a Quest 10\n  b Quest 11');
    await context.surface.press('b\r');
    expect(await context.store.readParked()).toEqual({ questId: 'q11' });
  });

  test('with no quests says so', async () => {
    const { seat, surface } = await setup({ records: [] });
    seat.begin(wait);
    await surface.press('\x1dq');
    expect(surface.printed.slice(-2)).toEqual(['no side quests to offer', 'Esc back']);
  });

  test('an escape sequence in a quest\'s name does not reach the terminal', async () => {
    const { seat, surface } = await setup({ records: [{ ...shell, name: '\x1b[2JShell\x07' }] });
    seat.begin(wait);
    await surface.press('\x1dq');
    expect(surface.printed).toContain('  1 Shell ');
  });
});

describe('the note', () => {
  test('typed before the quest is kept with the parked quest', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq1then start the hub task\r');
    expect(await context.store.readParked()).toEqual({ questId: 'outdated', note: 'then start the hub task' });
  });

  test('is shown while it is typed, and takes corrections', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq1');
    expect(context.surface.printed.at(-1)).toBe('note for when you come back (Enter to skip):');
    expect(context.surface.input).toBe('> ');
    await context.surface.press('call 👩‍💻x\x7f\x7f\x1b[DBén');
    expect(context.surface.input).toBe('> call Bén');
    await context.surface.press('\r');
    expect((await context.store.readParked())?.note).toBe('call Bén');
  });

  test('Escape starts no quest', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq1abc\x1b');
    await context.surface.press('\r');
    expect(context.launcher.quests).toEqual([]);
    expect(context.surface.calls).not.toContain('enterQuest');
  });

  test('is on the return cell', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq1then lunch\r');
    await context.surface.press('\x1dm');
    expect(context.surface.printed).toContain('    your note:             "then lunch"');
  });
});

describe('leaving a quest', () => {
  test.each(['p', 'm'])('"%s" hides it, prints the return cell, and lists it as resume', async (key) => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    context.seat.status({ name: 'a', data: {}, summary: 'lint passed', mark: 'ok' });
    await context.surface.press(`\x1d${key}`);
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    expect(quest.hungUp).toBe(false);
    expect(context.surface.printed.slice(-6)).toEqual([
      '▾ back to: pr wait 1812',
      '    pending (from rafa):   if green, rafa pr merge 1812',
      '    while you were away:   0s · 1 change',
      '      ✓ lint passed',
      '    nothing is waiting',
      'resume Check stale packages · ^] r',
    ]);
    await context.surface.press('\x1dq');
    expect(context.surface.printed.join('\n')).toContain('resume:\n  1 Check stale packages');
  });

  test('"r" goes back to it, with no question and its note kept', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await context.surface.press('\x1dq1then lunch\r');
    const quest = context.launcher.quests[0];
    await quest?.emit({ event: 'ready', protocol: 1 });
    await context.surface.press('\x1dp\x1dr');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest?.sent.at(-1)).toEqual(RESUME);
    expect((await context.store.readParked())?.note).toBe('then lunch');
  });

  test('"r" starts the quest an earlier seat left parked', async () => {
    const context = await setup();
    await context.store.writeParked({ questId: 'shell' });
    context.seat.begin(wait);
    await context.clock.advance(0);
    expect(context.surface.printed).toEqual(['resume Shell · ^] r · side quests (3) · ^] q']);
    await context.surface.press('\x1dr\r');
    expect(context.launcher.quests[0]?.request.command).toEqual(['zsh']);
  });

  test('"x" stops it with its state kept', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dx');
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(0);
    expect(context.surface.printed.at(-1)).toBe('side quest closed · state kept');
    expect(await context.store.readParked()).toEqual({ questId: 'outdated' });
  });

  test('a quest that ignores the stop is hung up after the grace time', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dx');
    await context.clock.advance(4_999);
    expect(quest.hungUp).toBe(false);
    await context.clock.advance(1);
    expect(quest.hungUp).toBe(true);
  });

  test('a plain program is hung up at once, and leaves nothing to resume', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await context.clock.advance(1_500);
    await context.surface.press('\x1dx');
    expect(quest.hungUp).toBe(true);
    await quest.exit(129);
    expect(context.surface.printed.at(-1)).toBe('side quest closed');
    expect(await context.store.readParked()).toBeUndefined();
  });

  test('a quest that ends under the open menu leaves the menu to its key', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1d');
    await quest.exit(1);
    expect(context.surface.printed.at(-1)).toBe('side quest closed · state kept');
    await context.surface.press('\x1b');
    expect(context.surface.printed).toContain('▾ back to: pr wait 1812');
    expect(context.surface.calls.filter((call) => call === 'enterQuest')).toHaveLength(1);
  });
});

describe('picking another quest while one is open', () => {
  test('first asks to stop and save or close it', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dq2');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    expect(context.launcher.quests.length).toBe(1);
    await context.surface.press('s');
    expect(quest.sent.at(-1)).toEqual(STOP);
  });

  test('opens the other one once the first is gone', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dq2s\r');
    expect(context.launcher.quests).toHaveLength(1);
    expect(context.surface.printed.at(-1)).toBe('Sudoku opens once Check stale packages has ended');
    await quest.exit(0);
    expect(context.launcher.quests[1]?.request.command).toEqual(['bun', 'sudoku.ts']);
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(await context.store.readParked()).toEqual({ questId: 'sudoku' });
    // Nobody came back to the main thread in between.
    expect(context.surface.printed).not.toContain('▾ back to: pr wait 1812');
  });

  test('"c" closes the first and drops its state', async () => {
    const context = await setup();
    writeFileSync(context.store.stateFile('outdated'), 'state');
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dq2c');
    expect(quest.sent.at(-1)).toEqual({ event: 'close', graceMs: 5_000 });
    expect(await context.store.hasState('outdated')).toBe(true);
    await quest.exit(0);
    expect(await context.store.hasState('outdated')).toBe(false);
    expect(context.surface.printed.at(-1)).toBe('side quest closed');
  });

  test('Escape goes back to the first, and picking the first again does too', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dq2\x1b');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    await context.surface.press('\x1dq1');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.map(({ event }) => event)).toEqual(['start', 'resume', 'resume']);
  });

  test('going back to the main thread calls off the quest that waits to open', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    await context.surface.press('\x1dq2s\r');
    await context.surface.press('\x1d\x1b');
    await quest.exit(0);
    expect(context.launcher.quests).toHaveLength(1);
    expect(context.surface.printed).toContain('▾ back to: pr wait 1812');
  });
});

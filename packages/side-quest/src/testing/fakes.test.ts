import type { LaunchListeners, LaunchRequest } from '../launcher/launcher.js';

import { describe, expect, test } from 'bun:test';

import { createFakeClock, createFakeLauncher, createFakeSurface } from './fakes.js';

const REQUEST: LaunchRequest = { command: ['bun', 'outdated'], cols: 80, rows: 23, env: {} };
/** More steps than any chain of the seat's has. */
const LONG_CHAIN = 200;
const SECONDS_A_DAY = 86_400;

const nothing = (): void => undefined;
const DEAF: LaunchListeners = { onOutput: nothing, onEvent: nothing, onPipesClosed: nothing };

/** Goes through one promise after another. */
async function longChain(): Promise<void> {
  for (let step = 0; step < LONG_CHAIN; step += 1) await Promise.resolve();
}

describe('createFakeClock', () => {
  test('starts at 0, or at the time given, and moves only when told', async () => {
    const clock = createFakeClock();
    expect(clock.now()).toBe(0);
    expect(createFakeClock(1_000).now()).toBe(1_000);
    await clock.advance(250);
    await clock.advance(250);
    expect(clock.now()).toBe(500);
  });

  test('runs due timers by their time, and those of one moment in the order they were set', async () => {
    const clock = createFakeClock(100);
    const ran: string[] = [];
    const note = (name: string) => (): void => { ran.push(`${name} at ${clock.now()}`); };
    clock.setTimeout(note('late'), 30);
    clock.setTimeout(note('first of two'), 20);
    clock.setTimeout(note('early'), 10);
    clock.setTimeout(note('second of two'), 20);
    await clock.advance(30);
    expect(ran).toEqual(['early at 110', 'first of two at 120', 'second of two at 120', 'late at 130']);
  });

  test('runs a timer at its time and not a millisecond before, once', async () => {
    const clock = createFakeClock();
    let runs = 0;
    clock.setTimeout(() => { runs += 1; }, 10_000);
    await clock.advance(9_999);
    expect(runs).toBe(0);
    await clock.advance(1);
    expect(runs).toBe(1);
    await clock.advance(10_000);
    expect(runs).toBe(1);
  });

  test('a timer called off does not run, not even by one of the same moment', async () => {
    const clock = createFakeClock();
    const ran: string[] = [];
    clock.setTimeout(() => {
      ran.push('first');
      callOff();
    }, 10);
    const callOff = clock.setTimeout(() => { ran.push('second'); }, 10);
    clock.setTimeout(() => { ran.push('third'); }, 10);
    await clock.advance(10);
    expect(ran).toEqual(['first', 'third']);
  });

  test('a timer set by a timer runs in the same advance when it comes due in it', async () => {
    const clock = createFakeClock();
    const ran: number[] = [];
    const tick = (): void => {
      ran.push(clock.now());
      clock.setTimeout(tick, 1_000);
    };
    clock.setTimeout(tick, 1_000);
    await clock.advance(3_500);
    expect(ran).toEqual([1_000, 2_000, 3_000]);
    expect(clock.now()).toBe(3_500);
  });

  test('promises settle after each timer, before the next one', async () => {
    const clock = createFakeClock();
    const order: string[] = [];
    clock.setTimeout(() => { void longChain().then(() => { order.push(`settled at ${clock.now()}`); }); }, 10);
    clock.setTimeout(() => { order.push('second timer'); }, 10);
    await clock.advance(10);
    expect(order).toEqual(['settled at 10', 'second timer']);
  });

  test('a timer set behind a promise counts from the timer that resolved it', async () => {
    const clock = createFakeClock();
    const after = (ms: number): Promise<void> => new Promise((resolve) => { clock.setTimeout(resolve, ms); });
    let doneAt: number | undefined;
    const steps = async (): Promise<void> => {
      // The first timer too is set only once a promise has settled.
      await longChain();
      await after(10_000);
      await longChain();
      await after(300_000);
      doneAt = clock.now();
    };
    void steps();
    await clock.advance(309_999);
    expect(doneAt).toBeUndefined();
    await clock.advance(1);
    expect(doneAt).toBe(310_000);
  });

  test('advancing by 0 settles promises and runs what is due now', async () => {
    const clock = createFakeClock();
    const seen: string[] = [];
    void longChain().then(() => { seen.push('settled'); });
    clock.setTimeout(() => { seen.push('due now'); }, 0);
    clock.setTimeout(() => { seen.push('due in the past'); }, -5);
    clock.setTimeout(() => { seen.push('due later'); }, 1);
    await clock.advance(0);
    expect(seen).toEqual(['settled', 'due now', 'due in the past']);
    expect(clock.now()).toBe(0);
  });

  test('refuses to go back', async () => {
    await expect(createFakeClock().advance(-1)).rejects.toThrow('a clock cannot be moved by -1 ms');
    await expect(createFakeClock().advance(Number.NaN)).rejects.toThrow('a clock cannot be moved by NaN ms');
  });
});

describe('createFakeSurface', () => {
  test('is a terminal of 80 by 24, or what it is given', () => {
    const surface = createFakeSurface();
    expect(surface.isTerminal).toBe(true);
    expect(surface.size()).toEqual({ cols: 80, rows: 24 });
    const plain = createFakeSurface({ cols: 40, rows: 2 }, false);
    expect(plain.isTerminal).toBe(false);
    expect(plain.size()).toEqual({ cols: 40, rows: 2 });
  });

  test('keeps the calls in order, with printed lines, the strip and the typed line apart', () => {
    const surface = createFakeSurface();
    expect([surface.calls, surface.printed, surface.strip, surface.input]).toEqual([[], [], '', '']);
    surface.size();
    surface.onResize(nothing);
    surface.holdKeyboard(nothing);
    surface.print(['one', 'two']);
    surface.drawInput('n');
    surface.drawInput('no');
    surface.enterQuest();
    surface.drawStrip('old');
    surface.drawStrip('new');
    surface.writeQuest(new TextEncoder().encode('héllo'));
    surface.leaveQuest();
    surface.print(['three']);
    surface.releaseKeyboard();
    surface.restore();
    expect(surface.calls).toEqual([
      'size',
      'onResize',
      'holdKeyboard',
      'enterQuest',
      'writeQuest:héllo',
      'leaveQuest',
      'releaseKeyboard',
      'restore',
    ]);
    expect(surface.printed).toEqual(['one', 'two', 'three']);
    expect(surface.strip).toBe('new');
    expect(surface.input).toBe('no');
  });

  test('calls that were read do not grow with the next call', () => {
    const surface = createFakeSurface();
    surface.enterQuest();
    const before = surface.calls;
    surface.leaveQuest();
    expect(before).toEqual(['enterQuest']);
  });

  test('a press reaches the listener as one chunk, and promises settle', async () => {
    const surface = createFakeSurface();
    const heard: string[] = [];
    surface.holdKeyboard((bytes) => {
      const keys = new TextDecoder().decode(bytes);
      void longChain().then(() => { heard.push(keys); });
    });
    await surface.press('\x1dq1');
    expect(heard).toEqual(['\x1dq1']);
  });

  test('nobody hears a press before the keyboard is held, after its release, or after a restore', async () => {
    const surface = createFakeSurface();
    let presses = 0;
    const count = (): void => { presses += 1; };
    await surface.press('a');
    surface.holdKeyboard(count);
    surface.releaseKeyboard();
    await surface.press('b');
    surface.holdKeyboard(count);
    surface.restore();
    await surface.press('c');
    expect(presses).toBe(0);
    surface.holdKeyboard(count);
    await surface.press('d');
    expect(presses).toBe(1);
  });

  test('a resize changes the size and reaches each listener until it stops listening', () => {
    const surface = createFakeSurface();
    const sizes: string[] = [];
    const stop = surface.onResize(({ cols, rows }) => { sizes.push(`one ${cols}x${rows}`); });
    surface.onResize(({ cols, rows }) => { sizes.push(`two ${cols}x${rows}`); });
    surface.resizeTo(100, 30);
    stop();
    surface.resizeTo(60, 20);
    expect(sizes).toEqual(['one 100x30', 'two 100x30', 'two 60x20']);
    expect(surface.size()).toEqual({ cols: 60, rows: 20 });
  });

  test('a day of redraws, one a second, is kept without real waiting', async () => {
    const clock = createFakeClock();
    const surface = createFakeSurface();
    const redraw = (): void => {
      surface.drawStrip(`${surface.size().cols} at ${clock.now()}`);
      clock.setTimeout(redraw, 1_000);
    };
    clock.setTimeout(redraw, 1_000);
    await clock.advance(SECONDS_A_DAY * 1_000);
    expect(surface.calls.length).toBe(SECONDS_A_DAY);
    expect(surface.strip).toBe('80 at 86400000');
  });
});

describe('createFakeLauncher', () => {
  test('keeps each quest with its request, in order', () => {
    const launcher = createFakeLauncher();
    expect(launcher.quests).toEqual([]);
    launcher.launch(REQUEST, DEAF);
    launcher.launch({ ...REQUEST, command: ['sudoku'] }, DEAF);
    expect(launcher.quests.map((quest) => quest.request.command)).toEqual([['bun', 'outdated'], ['sudoku']]);
  });

  test('keeps what the host does to a quest, apart from the other quests', () => {
    const launcher = createFakeLauncher();
    const host = launcher.launch(REQUEST, DEAF);
    launcher.launch(REQUEST, DEAF);
    host.write('a');
    host.write(new TextEncoder().encode('\x03'));
    host.send({ event: 'resume', run: 'pr-1812' });
    host.resize(100, 29);
    const [quest, other] = launcher.quests;
    expect(quest?.keys).toEqual(['a', '\x03']);
    expect(quest?.sent).toEqual([{ event: 'resume', run: 'pr-1812' }]);
    expect(quest?.resizes).toEqual([{ cols: 100, rows: 29 }]);
    expect(quest?.hungUp).toBe(false);
    expect([other?.keys, other?.sent, other?.resizes]).toEqual([[], [], []]);
  });

  test('output and events reach the host, and promises settle after an event', async () => {
    const launcher = createFakeLauncher();
    const heard: string[] = [];
    launcher.launch(REQUEST, {
      ...DEAF,
      onOutput: (bytes) => { heard.push(new TextDecoder().decode(bytes)); },
      onEvent: ({ event }) => { void longChain().then(() => { heard.push(event); }); },
    });
    launcher.quests[0]?.output('hello');
    expect(heard).toEqual(['hello']);
    await launcher.quests[0]?.emit({ event: 'ready', protocol: 1 });
    expect(heard).toEqual(['hello', 'ready']);
  });

  test('an exit closes the pipes, then resolves the code, and promises settle', async () => {
    const launcher = createFakeLauncher();
    const order: string[] = [];
    const host = launcher.launch(REQUEST, { ...DEAF, onPipesClosed: () => { order.push('pipes closed'); } });
    void host.exited.then(async (code) => {
      await longChain();
      order.push(`exited ${code}`);
    });
    await launcher.quests[0]?.exit(3);
    expect(order).toEqual(['pipes closed', 'exited 3']);
  });

  test('a quest that is hung up takes no key and no size, but runs until it exits', async () => {
    const launcher = createFakeLauncher();
    const host = launcher.launch(REQUEST, DEAF);
    host.hangUp();
    host.write('a');
    host.resize(1, 1);
    host.send({ event: 'stop', graceMs: 5_000 });
    const [quest] = launcher.quests;
    expect([quest?.hungUp, quest?.keys, quest?.resizes]).toEqual([true, [], []]);
    expect(quest?.sent).toEqual([{ event: 'stop', graceMs: 5_000 }]);
    await quest?.exit(1);
    expect(await host.exited).toBe(1);
  });

  test('once a quest is gone the host\'s calls are dropped, and the test can play it no more', async () => {
    const launcher = createFakeLauncher();
    const host = launcher.launch(REQUEST, DEAF);
    const quest = launcher.quests[0];
    if (quest === undefined) throw new Error('no quest was started');
    await quest.exit(0);
    host.write('a');
    host.resize(1, 1);
    host.send({ event: 'stop', graceMs: 5_000 });
    expect([quest.keys, quest.resizes, quest.sent]).toEqual([[], [], []]);
    const gone = 'the quest has exited: bun outdated';
    expect(() => quest.output('x')).toThrow(gone);
    await expect(quest.emit({ event: 'ready', protocol: 1 })).rejects.toThrow(gone);
    await expect(quest.exit(0)).rejects.toThrow(gone);
  });
});

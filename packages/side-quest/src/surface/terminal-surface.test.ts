/**
 * The terminal surface on fake streams that record what is written, and its
 * exit paths in a real process under a real pseudo-terminal, since only a
 * process that ends shows what it leaves behind.
 */
import type { Surface, WindowSize } from './surface.js';
import type { TerminalStreams } from './terminal-surface.js';

import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { createTerminalSurface } from './terminal-surface.js';

const ENTER = '\x1b[?1049h\x1b[2;24r\x1b[?6h\x1b[H';
const LEAVE = '\x1b[?6l\x1b[r\x1b[?1049l';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

interface FakeTerminal {
  readonly surface: Surface;
  /** Everything written since the last call of `clear`. */
  readonly written: () => string;
  readonly clear: () => void;
  readonly rawModes: () => readonly boolean[];
  /** `resume` and `pause`, in the order they were called. */
  readonly reading: () => readonly string[];
  readonly press: (keys: string) => void;
  readonly resizeTo: (columns: number, rows: number) => void;
}

function surfaceOn({ isTTY = true, ...size }: { readonly isTTY?: boolean; readonly columns?: number; readonly rows?: number }): FakeTerminal {
  let window = size;
  let written = '';
  let rawModes: readonly boolean[] = [];
  let reading: readonly string[] = [];
  let onData: readonly ((bytes: Uint8Array) => void)[] = [];
  let onResize: readonly (() => void)[] = [];
  const decoder = new TextDecoder();
  const streams: TerminalStreams = {
    input: {
      isTTY,
      setRawMode: (on) => { rawModes = [...rawModes, on]; },
      on: (_event, listener) => { onData = [...onData, listener]; },
      off: (_event, listener) => { onData = onData.filter((kept) => kept !== listener); },
      resume: () => { reading = [...reading, 'resume']; },
      pause: () => { reading = [...reading, 'pause']; },
    },
    output: {
      isTTY,
      get columns() { return window.columns; },
      get rows() { return window.rows; },
      // Each write is decoded alone, so a character cut in two shows as a broken one.
      write: (text) => {
        written += typeof text === 'string'
          ? text
          : decoder.decode(text);
      },
      on: (_event, listener) => { onResize = [...onResize, listener]; },
    },
  };
  return {
    surface: createTerminalSurface(streams),
    written: () => written,
    clear: () => { written = ''; },
    rawModes: () => rawModes,
    reading: () => reading,
    press: (keys) => onData.forEach((listener) => listener(bytes(keys))),
    resizeTo: (columns, rows) => {
      window = { columns, rows };
      onResize.forEach((listener) => listener());
    },
  };
}

/** A surface of 80 by 24 that shows a quest under the strip `strip`, with nothing recorded yet. */
function shownQuest(): FakeTerminal {
  const terminal = surfaceOn({ columns: 80, rows: 24 });
  terminal.surface.enterQuest();
  terminal.surface.drawStrip('strip');
  terminal.clear();
  return terminal;
}

describe('the screens', () => {
  test('entering reserves row 1 and leaving puts the normal screen back', () => {
    const { surface, written } = surfaceOn({ columns: 80, rows: 24 });
    surface.enterQuest();
    expect(written()).toBe(ENTER);
    surface.leaveQuest();
    expect(written().endsWith(LEAVE)).toBe(true);
  });

  test('leaving undoes the modes a quest left on', () => {
    const { surface, written, clear } = shownQuest();
    surface.writeQuest(bytes('\x1b[?25l\x1b[?1003h\x1b[31m'));
    clear();
    surface.leaveQuest();
    expect(written()).toBe(`\x1b[?1;1000;1002;1003;1004;1006;2004l\x1b[?7;25h\x1b>\x1b(B\x1b[0m${LEAVE}`);
  });

  test('entering twice and leaving twice write once each', () => {
    const { surface, written } = surfaceOn({ columns: 80, rows: 24 });
    surface.leaveQuest();
    expect(written()).toBe('');
    surface.enterQuest();
    surface.enterQuest();
    surface.leaveQuest();
    surface.leaveQuest();
    expect(written().split('\x1b[?1049h')).toHaveLength(2);
    expect(written().split('\x1b[?1049l')).toHaveLength(2);
  });

  test('nothing of a quest or a strip is written on the normal screen', () => {
    const { surface, written, clear } = shownQuest();
    surface.leaveQuest();
    clear();
    surface.writeQuest(bytes('late'));
    surface.drawStrip('late');
    expect(written()).toBe('');
  });

  test('lines are printed at once, or held until the quest is left', () => {
    const { surface, written, clear } = surfaceOn({ columns: 80, rows: 24 });
    surface.print(['one', 'two']);
    expect(written()).toBe('one\r\ntwo\r\n');
    surface.enterQuest();
    clear();
    surface.print(['three']);
    surface.print(['four']);
    expect(written()).toBe('');
    surface.leaveQuest();
    expect(written().endsWith(`${LEAVE}three\r\nfour\r\n`)).toBe(true);
    clear();
    surface.enterQuest();
    surface.leaveQuest();
    expect(written()).not.toContain('three');
  });
});

describe('the line being typed', () => {
  test('is written anew at each change, a column short of the window, and ended by what comes after it', () => {
    const { surface, written, clear } = surfaceOn({ columns: 8, rows: 24 });
    surface.drawInput('> a');
    surface.drawInput('> 12345\x1b[2J6789');
    expect(written()).toBe('\r> a\x1b[K\r> 12345\x1b[K');
    clear();
    surface.print(['next']);
    surface.print(['last']);
    expect(written()).toBe('\r\nnext\r\nlast\r\n');
  });

  test('is left behind by a restore, and is not drawn over a quest', () => {
    const { surface, written, clear } = surfaceOn({ columns: 80, rows: 24 });
    surface.drawInput('> a');
    clear();
    surface.restore();
    expect(written()).toBe('\r\n');
    const quest = shownQuest();
    quest.surface.drawInput('> a');
    expect(quest.written()).toBe('');
  });
});

describe('the strip', () => {
  test('the strip is drawn on row 1 and never wider than the window', () => {
    const { surface, written } = surfaceOn({ columns: 10, rows: 24 });
    surface.enterQuest();
    surface.drawStrip('0123456789ABCDEF');
    expect(written()).toContain('\x1b[1;1H0123456789\x1b[K');
    expect(written()).not.toContain('A');
  });

  test('it leaves the cursor, the origin mode and the style as they were', () => {
    const { surface, written } = shownQuest();
    surface.drawStrip('new');
    expect(written()).toBe('\x1b7\x1b[?6l\x1b[0m\x1b[1;1Hnew\x1b[K\x1b[?6h\x1b8');
  });

  test('a strip as wide as the window is written again, since the clear takes its last character', () => {
    const { surface, written } = surfaceOn({ columns: 5, rows: 24 });
    surface.enterQuest();
    surface.drawStrip('strip');
    expect(written().endsWith('\x1b[1;1Hstrip\x1b[K\x1b[1;1Hstrip\x1b[?6h\x1b8')).toBe(true);
  });

  test('a wide character that does not fit is left out whole', () => {
    const { surface, written } = surfaceOn({ columns: 5, rows: 24 });
    surface.enterQuest();
    surface.drawStrip('日本語');
    expect(written()).toContain('\x1b[1;1H日本\x1b[K');
    expect(written()).not.toContain('語');
  });

  test('a line break or a control sequence in the text cannot move it off its row', () => {
    const { surface, written } = shownQuest();
    surface.drawStrip('a\r\nb\x1b[5;5Hc');
    expect(written()).toContain('\x1b[1;1Ha  bc\x1b[K');
  });
});

describe('quest output', () => {
  test('quest output goes through the filter, and a dirty strip is redrawn', () => {
    const { surface, written } = shownQuest();
    surface.writeQuest(bytes('\x1bc'));
    expect(written().startsWith('\x1b[2J\x1b[H')).toBe(true);
    expect(written().endsWith('strip\x1b[K\x1b[?6h\x1b8')).toBe(true);
  });

  test('output that leaves row 1 alone does not redraw the strip', () => {
    const { surface, written } = shownQuest();
    surface.writeQuest(bytes('hello'));
    expect(written()).toBe('hello');
  });

  test('a clear before the first strip draws none', () => {
    const { surface, written, clear } = surfaceOn({ columns: 80, rows: 24 });
    surface.enterQuest();
    clear();
    surface.writeQuest(bytes('\x1b[2J'));
    expect(written()).toBe('\x1b[2J');
  });

  test('the strip is never drawn inside a character cut in two', () => {
    const { surface, written } = shownQuest();
    const box = bytes('│');
    surface.writeQuest(box.subarray(0, 1));
    surface.drawStrip('new');
    surface.writeQuest(box.subarray(1));
    expect(written().endsWith('new\x1b[K\x1b[?6h\x1b8│')).toBe(true);
  });

  test('a sequence one quest left unfinished does not reach the next', () => {
    const { surface, written, clear } = shownQuest();
    surface.writeQuest(bytes('\x1b[?10'));
    surface.leaveQuest();
    surface.enterQuest();
    clear();
    surface.writeQuest(bytes('49 left'));
    expect(written()).toBe('49 left');
  });
});

describe('the window', () => {
  test('a resize moves the region and the strip, then is reported', () => {
    const { surface, written, resizeTo } = shownQuest();
    let sizes: readonly WindowSize[] = [];
    surface.onResize((size) => { sizes = [...sizes, size]; });
    resizeTo(3, 40);
    expect(written().startsWith('\x1b7\x1b[2;40r\x1b8')).toBe(true);
    expect(written()).toContain('\x1b[1;1Hstr\x1b[K');
    expect(sizes).toEqual([{ cols: 3, rows: 40 }]);
    expect(surface.size()).toEqual({ cols: 3, rows: 40 });
    surface.writeQuest(bytes('\x1b[r'));
    expect(written().endsWith('\x1b[2;40r')).toBe(true);
  });

  test('a resize on the normal screen writes nothing', () => {
    const { written, resizeTo } = surfaceOn({ columns: 80, rows: 24 });
    resizeTo(100, 30);
    expect(written()).toBe('');
  });

  test('a listener that was taken off hears no more', () => {
    const { surface, resizeTo } = surfaceOn({ columns: 80, rows: 24 });
    let heard: readonly string[] = [];
    const stop = surface.onResize(() => { heard = [...heard, 'first']; });
    surface.onResize(() => { heard = [...heard, 'second']; });
    stop();
    resizeTo(100, 30);
    expect(heard).toEqual(['second']);
  });

  test('a terminal that does not tell its size counts as 80 by 24', () => {
    expect(surfaceOn({}).surface.size()).toEqual({ cols: 80, rows: 24 });
    expect(surfaceOn({ columns: 0, rows: 0 }).surface.size()).toEqual({ cols: 80, rows: 24 });
  });
});

describe('the keyboard', () => {
  test('held keys go to the last listener, and to none once released', () => {
    const { surface, press, rawModes, reading } = surfaceOn({ columns: 80, rows: 24 });
    let heard: readonly string[] = [];
    const listener = (name: string) => (keys: Uint8Array): void => {
      heard = [...heard, `${name}:${new TextDecoder().decode(keys)}`];
    };
    surface.holdKeyboard(listener('first'));
    press('a');
    surface.holdKeyboard(listener('second'));
    press('b');
    surface.releaseKeyboard();
    press('c');
    expect(heard).toEqual(['first:a', 'second:b']);
    expect(rawModes()).toEqual([true, false]);
    expect(reading()).toEqual(['resume', 'pause']);
  });

  test('restore undoes raw mode and the alternate screen, twice without harm', () => {
    const { surface, rawModes, written } = surfaceOn({ columns: 80, rows: 24 });
    surface.holdKeyboard(() => {});
    surface.enterQuest();
    surface.restore();
    surface.restore();
    expect(rawModes()).toEqual([true, false]);
    expect(written().split('\x1b[?1049l').length - 1).toBe(1);
  });

  test('restore on a terminal nothing was done to does nothing', () => {
    const { surface, rawModes, written } = surfaceOn({ columns: 80, rows: 24 });
    surface.restore();
    expect(rawModes()).toEqual([]);
    expect(written()).toBe('');
  });
});

describe('output that is not a terminal', () => {
  test('output that is not a terminal makes a surface that draws nothing', () => {
    const { surface, written, rawModes } = surfaceOn({ isTTY: false });
    expect(surface.isTerminal).toBe(false);
    surface.holdKeyboard(() => {});
    surface.enterQuest();
    surface.drawStrip('x');
    surface.writeQuest(bytes('x'));
    surface.restore();
    expect(written()).toBe('');
    expect(rawModes()).toEqual([]);
  });

  test('it still prints plain lines', () => {
    const { surface, written } = surfaceOn({ isTTY: false });
    surface.print([]);
    surface.print(['one', 'two']);
    expect(written()).toBe('one\ntwo\n');
  });
});

describe('the exit paths of a real process', () => {
  const HOST = join(import.meta.dir, '..', 'testdata', 'hold-terminal.ts');
  const PATIENCE_MS = 5_000;
  const POLL_MS = 10;
  /** The flag of a terminal that gives whole lines, which raw mode turns off. */
  const LINE_MODE = process.platform === 'darwin'
    ? 0x100
    : 0x2;

  let stop: () => void = () => undefined;
  afterEach(() => stop());

  /** Runs the fixture host under a pseudo-terminal, up to its strip being drawn. */
  async function startHost(ending: string): Promise<{
    readonly host: Bun.Subprocess;
    readonly terminal: Bun.Terminal;
    readonly output: () => string;
  }> {
    const decoder = new TextDecoder();
    let output = '';
    const terminal = new Bun.Terminal({
      cols: 80,
      rows: 24,
      data: (_terminal, chunk) => { output += decoder.decode(chunk, { stream: true }); },
    });
    const host = Bun.spawn([process.execPath, HOST, ending], { terminal });
    stop = () => {
      host.kill('SIGKILL');
      terminal.close();
    };
    await until(() => output.includes('held'));
    return { host, terminal, output: () => output };
  }

  /** Polls until the check holds, and fails when it does not in time. */
  async function until(check: () => boolean): Promise<void> {
    const deadline = performance.now() + PATIENCE_MS;
    while (!check()) {
      if (performance.now() > deadline) throw new Error(`not so after ${PATIENCE_MS} ms: ${check.toString()}`);
      await Bun.sleep(POLL_MS);
    }
  }

  test.each(['SIGTERM', 'SIGHUP'] as const)('%s puts the terminal back and still ends the process', async (signal) => {
    const { host, terminal, output } = await startHost('signal');
    expect(output()).not.toContain(LEAVE);
    expect(terminal.localFlags & LINE_MODE).toBe(0);
    host.kill(signal);
    await host.exited;
    expect(host.signalCode).toBe(signal);
    await until(() => output().endsWith(LEAVE));
    expect(terminal.localFlags & LINE_MODE).toBe(LINE_MODE);
  });

  test.each([['exit', 3], ['throw', 1], ['release', 0]] as const)('a host that ends by %s leaves the normal screen', async (ending, code) => {
    const { host, output } = await startHost(ending);
    expect(await host.exited).toBe(code);
    await until(() => output().split(LEAVE).length === 2);
  });
});

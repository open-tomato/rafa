/**
 * A quest that tries to take the strip's row, run through the real launcher
 * into the terminal surface. Only the two streams are stand-ins: they record
 * what the surface writes, and `screen-model.ts` reads it back as a screen.
 *
 * The quest is `screen-breaking-quest.sh`, which stops after each step, so
 * that what a step did can be told apart from the next.
 */
import type { TerminalStreams } from './terminal-surface.js';
import type { QuestProcess } from '../launcher/launcher.js';
import type { Reach, Screen } from '../testdata/screen-model.js';

import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { createBunLauncher } from '../launcher/launcher.js';
import { applyText, createScreen, firstRowText } from '../testdata/screen-model.js';

import { createTerminalSurface } from './terminal-surface.js';

const FIXTURE = join(import.meta.dir, '..', 'testdata', 'screen-breaking-quest.sh');
const WINDOW = { cols: 80, rows: 24 };
const STRIP = 'side quest · strip';
const PATIENCE_MS = 3_000;
const POLL_MS = 10;

type Harm = 'row 1 written' | 'host screen written' | 'strip gone';

/** The fixture's steps, in its order. */
const STEPS: readonly {
  readonly name: string;
  /** Whether the surface has to draw the strip again. */
  readonly clears: boolean;
  /** What the step's bytes do to a terminal they reach as the quest wrote them. */
  readonly unfiltered: readonly Harm[];
}[] = [
  { name: 'full-reset', clears: true, unfiltered: ['row 1 written', 'host screen written', 'strip gone'] },
  { name: 'clear-screen', clears: true, unfiltered: ['strip gone'] },
  // This one erases the scrollback alone on most terminals, and some take the screen with it.
  { name: 'clear-scrollback', clears: true, unfiltered: [] },
  { name: 'clear-to-cursor', clears: true, unfiltered: ['strip gone'] },
  { name: 'region-set', clears: false, unfiltered: ['row 1 written', 'strip gone'] },
  { name: 'region-reset', clears: false, unfiltered: ['row 1 written', 'strip gone'] },
  { name: 'leave-alternate-screen', clears: true, unfiltered: ['host screen written'] },
];

/** What the surface wrote for one chunk of the quest's output. */
interface ChunkWrites {
  /** The quest's output, as the surface passed it on. */
  readonly passed: string;
  /** What the surface drew after it. */
  readonly drawn: readonly string[];
}

interface StepRecord {
  /** The bytes the quest wrote, before any filter. */
  readonly raw: string;
  readonly chunks: readonly ChunkWrites[];
}

interface Recording {
  /** What the surface wrote to show the quest and its strip, before the quest ran. */
  readonly opening: string;
  readonly steps: readonly StepRecord[];
  readonly exitCode: number;
}

let running: QuestProcess | undefined;

afterEach(async () => {
  running?.hangUp();
  await running?.exited;
  running = undefined;
});

/** Polls until the check holds, and fails when it does not in time. */
async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + PATIENCE_MS;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`not so after ${PATIENCE_MS} ms: ${check.toString()}`);
    await Bun.sleep(POLL_MS);
  }
}

/** A terminal surface on streams that keep every write. */
function recordingSurface(): { readonly surface: ReturnType<typeof createTerminalSurface>; readonly writes: () => readonly string[] } {
  let writes: readonly string[] = [];
  const decoder = new TextDecoder();
  const streams: TerminalStreams = {
    input: { isTTY: true, on: () => undefined, off: () => undefined },
    output: {
      isTTY: true,
      columns: WINDOW.cols,
      rows: WINDOW.rows,
      write: (text) => {
        writes = [...writes, typeof text === 'string'
          ? text
          : decoder.decode(text)];
      },
      on: () => undefined,
    },
  };
  return { surface: createTerminalSurface(streams), writes: () => writes };
}

/** Runs the fixture to its end, one step at a time, and keeps what each step wrote. */
async function recordQuest(): Promise<Recording> {
  const { surface, writes } = recordingSurface();
  surface.enterQuest();
  surface.drawStrip(STRIP);
  const opening = writes().join('');

  const decoder = new TextDecoder();
  let raw = '';
  let chunks: readonly ChunkWrites[] = [];
  const quest = createBunLauncher().launch(
    { command: ['bash', FIXTURE], cols: WINDOW.cols, rows: WINDOW.rows - 1, env: { PATH: process.env.PATH ?? '' } },
    {
      onOutput: (bytes) => {
        const before = writes().length;
        surface.writeQuest(bytes);
        // The first write of a chunk is the quest's output; a redraw of the strip follows it.
        const [passed = '', ...drawn] = writes().slice(before);
        raw += decoder.decode(bytes, { stream: true });
        chunks = [...chunks, { passed, drawn }];
      },
      onEvent: () => undefined,
      onPipesClosed: () => undefined,
    },
  );
  running = quest;

  let steps: readonly StepRecord[] = [];
  for (const { name } of STEPS) {
    await until(() => raw.includes(`<${name}>`));
    steps = [...steps, { raw, chunks }];
    raw = '';
    chunks = [];
    quest.send({ event: 'resume', run: 'r' });
  }
  return { opening, steps, exitCode: await quest.exited };
}

/** The screen as the surface left it before the quest wrote anything. */
function openedScreen(opening: string): Screen {
  return applyText(createScreen(WINDOW.cols, WINDOW.rows), opening).screen;
}

/** What one chunk left: what the quest's output reached, and the screen after the redraws. */
interface ChunkSeen {
  readonly step: string;
  readonly reach: Reach;
  readonly firstRow: string;
}

/** Reads a recording back, write by write. */
function replay({ opening, steps }: Recording): { readonly chunks: readonly ChunkSeen[]; readonly ends: readonly Screen[] } {
  let screen = openedScreen(opening);
  let chunks: readonly ChunkSeen[] = [];
  let ends: readonly Screen[] = [];
  steps.forEach((record, index) => {
    record.chunks.forEach(({ passed, drawn }) => {
      const quest = applyText(screen, passed);
      screen = applyText(quest.screen, drawn.join('')).screen;
      chunks = [...chunks, { step: STEPS[index]?.name ?? '', reach: quest.reach, firstRow: firstRowText(screen) }];
    });
    ends = [...ends, screen];
  });
  return { chunks, ends };
}

/** What bytes written straight to the opened screen harm. */
function harmOf(opened: Screen, raw: string): readonly Harm[] {
  const { screen, reach } = applyText(opened, raw);
  const harms: readonly (readonly [Harm, boolean])[] = [
    ['row 1 written', reach.firstRow],
    ['host screen written', reach.hostScreen],
    ['strip gone', firstRowText(screen) !== STRIP],
  ];
  return harms.filter(([, done]) => done).map(([harm]) => harm);
}

describe('a quest that tries to take the strip\'s row, through the launcher into the surface', () => {
  test('no write of the quest reaches row 1, and its own row 1 is the window\'s row 2', async () => {
    const recording = await recordQuest();
    const { chunks, ends } = replay(recording);

    expect(recording.exitCode).toBe(0);
    expect(chunks.length).toBeGreaterThanOrEqual(STEPS.length);
    expect(chunks.filter(({ reach }) => reach.firstRow || reach.hostScreen)).toEqual([]);
    expect(ends.map((screen) => screen.lines[1]?.trimEnd())).toEqual(STEPS.map(({ name }) => `<${name}>`));
  });

  test('the strip is redrawn after each clear', async () => {
    const recording = await recordQuest();
    const { chunks } = replay(recording);

    expect(firstRowText(openedScreen(recording.opening))).toBe(STRIP);
    expect(chunks.filter(({ firstRow }) => firstRow !== STRIP)).toEqual([]);
    const redrawn = recording.steps.map((record) => record.chunks.some(({ drawn }) => drawn.join('').includes(STRIP)));
    expect(redrawn).toEqual(STEPS.map(({ clears }) => clears));
  });

  // The control for both claims above: without the surface between them, the same bytes break them.
  test('the same bytes written past the surface take row 1, erase the strip or leave its screen', async () => {
    const { opening, steps } = await recordQuest();
    const opened = openedScreen(opening);

    expect(steps.map((record) => harmOf(opened, record.raw))).toEqual(STEPS.map(({ unfiltered }) => unfiltered));
  });
});

/**
 * A seat on the fakes, for the tests that play a wait: the quests on offer,
 * the wait itself, and the steps those tests share.
 */
import type { ResponseHandlers } from '../handlers/dispatch.js';
import type { Launcher } from '../launcher/launcher.js';
import type { QuestRecord } from '../picker/records.js';
import type { SeatOptions } from '../seat/options.js';
import type { Seat } from '../seat/seat.js';
import type { WaitInfo } from '../seat/wait.js';
import type { SeatStore } from '../store/store.js';
import type { WindowSize } from '../surface/surface.js';
import type { FakeClock, FakeLauncher, FakeQuest, FakeSurface } from '../testing/fakes.js';

import { rmSync } from 'node:fs';
import { dirname } from 'node:path';

import { createSeat } from '../seat/seat.js';
import { createMemoryStore } from '../store/memory-store.js';
import { createFakeClock, createFakeLauncher, createFakeSurface } from '../testing/fakes.js';

export const sudoku: QuestRecord = { id: 'sudoku', name: 'Sudoku', command: ['bun', 'sudoku.ts'], kind: 'game', usualMs: 600_000, changes: false, source: 'built-in' };
export const outdated: QuestRecord = { id: 'outdated', name: 'Check stale packages', command: ['bun', 'outdated'], kind: 'chore', usualMs: 60_000, changes: false, source: 'team' };
export const update: QuestRecord = { id: 'update', name: 'Update packages', command: ['bun', 'update'], kind: 'chore', usualMs: 120_000, changes: true, source: 'team' };
export const shell: QuestRecord = { id: 'shell', name: 'Shell', command: ['zsh'], kind: 'chore', changes: false, source: 'personal' };

/** The wait the tests begin. Of the quests, `update` alone has to stay out of it. */
export const wait: WaitInfo = {
  run: 'pr-1812',
  label: 'pr wait 1812',
  expectedMs: 1_200_000,
  rhythmMs: 30_000,
  pending: 'if green, rafa pr merge 1812',
  changesSafe: false,
};

/** What a test changes about the seat it gets. */
export interface SeatOverrides {
  /** The window's size; 80 by 24 when left out. */
  readonly size?: WindowSize;
  readonly isTerminal?: boolean;
  readonly options?: Partial<SeatOptions>;
  readonly handlers?: ResponseHandlers;
  readonly onInterrupt?: () => void;
  /** Makes each launch throw. */
  readonly launcherThrows?: boolean;
  /** The quests on offer. */
  readonly records?: readonly QuestRecord[];
  /** Reads the quests in place of `records`. */
  readonly list?: () => Promise<readonly QuestRecord[]>;
  /** The store's methods that differ from an empty one in memory. */
  readonly store?: Partial<SeatStore>;
}

/** A seat, and the outside world it is on. */
export interface SeatContext {
  readonly seat: Seat;
  readonly surface: FakeSurface;
  readonly launcher: FakeLauncher;
  readonly clock: FakeClock;
  readonly store: SeatStore;
}

let stores: readonly SeatStore[] = [];

/** Deletes the folders the stores keep state files in. For an `afterEach`. */
export function removeStateFolders(): void {
  stores.forEach((store) => rmSync(dirname(dirname(store.stateFile('any'))), { recursive: true, force: true }));
  stores = [];
}

const BROKEN_LAUNCHER: Launcher = {
  launch(): never { throw new Error('no such program'); },
};

/** Builds a seat on the fakes, with the four quests on offer. */
export async function setup(overrides: SeatOverrides = {}): Promise<SeatContext> {
  const { size, isTerminal, records = [outdated, sudoku, update, shell], list = async () => records, launcherThrows = false, ...rest } = overrides;
  const store = { ...createMemoryStore(), ...overrides.store };
  stores = [...stores, store];
  const surface = createFakeSurface(size, isTerminal);
  const launcher = createFakeLauncher();
  const clock = createFakeClock();
  const seat = createSeat({
    ...rest,
    surface,
    store,
    clock,
    quests: { list },
    launcher: launcherThrows
      ? BROKEN_LAUNCHER
      : launcher,
  });
  return { seat, surface, launcher, clock, store };
}

/** Picks a quest from the list with no note, and answers the one the launcher started. */
export async function openQuest({ surface, launcher }: SeatContext, digit: string = '1'): Promise<FakeQuest> {
  await surface.press(`\x1dq${digit}\r`);
  const quest = launcher.quests.at(-1);
  if (quest === undefined) throw new Error(`no quest was started by the key ${digit}`);
  return quest;
}

/** Opens a quest that has said `ready`. */
export async function openContractQuest(context: SeatContext, digit?: string): Promise<FakeQuest> {
  const quest = await openQuest(context, digit);
  await quest.emit({ event: 'ready', protocol: 1 });
  return quest;
}

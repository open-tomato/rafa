/**
 * Tests for holding, converting and retracting hypotheses through the
 * `local` adapter (`packages/rafa-inventory/src/adapters/learning/hypothesis-push.ts`
 * and its calls in `local.ts`).
 *
 * Every library is a directory of its own under one temporary directory
 * this file makes and removes, and every home is one no case makes unless
 * it plants a user scope there. What a push did is read off the disk: the
 * `.md` files through `parseInstinct` and `toHeldRecords`, the push log
 * line by line, and the whole directory's bytes where a case says nothing
 * was written. No case opens an effort store: the elapsed counts come from
 * a function the case hands in, which keeps what it was asked.
 *
 * Each case saying a hypothesis did nothing sits beside a control that the
 * other answer was reachable: the same two records as live lessons are
 * flagged, the same push with a count at the limit retracts, the same
 * library with a live lesson is blessed.
 */
import type { HeldDescription } from './held.js';
import type { DescribedInstinctRecord, LocalLearningOptions, PushLogLine } from './local.js';
import type { Instinct } from '../../schema/instinct.js';
import type { InstinctRecord, Learning } from '@open-tomato/rafa/ports';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { actionHash } from '../../learning/index.js';
import { parseInstinct } from '../../schema/instinct.js';

import { toHeldRecords } from './held.js';
import { createLocalLearning, PUSH_LOG_FILE, userInstinctsDir } from './local.js';

/** The instant every adapter here is stamped from. */
const NOW = '2026-12-28T10:00:00.000Z';

/** When every hypothesis here was made up. */
const MADE_UP = '2026-12-01T10:00:00.000Z';

/** When every live lesson here was found, after {@link MADE_UP}. */
const FOUND = '2026-12-20T10:00:00.000Z';

/** The backfill run every hypothesis here comes from, unless a case says otherwise. */
const RUN = 'backfill-1';

/** The trigger every record here is on, unless a case says otherwise. */
const TRIGGER = 'when a hook refuses a commit';

/** A trigger no record is on unless a case says so. */
const ELSEWHERE = 'when a worktree has no node_modules';

/** The action every record here takes, unless a case says otherwise. */
const ACTION = 'read the hook output before trying again';

/** A second action on {@link TRIGGER}. */
const RIVAL = 'skip the hook and commit';

/** What a live finding's file says beside the merge fields. */
const LIVE: HeldDescription = {
  kind: 'gotcha',
  domain: 'git',
  scope: 'project',
  source: 'task-report',
  evidence: [{ plan: 'rafa-25', task: 2, session: 'session-live', outcome: 'done' }],
  cause: 'the hook names the file it refused',
  projectId: null,
};

/** What a made-up lesson's file says beside the merge fields. */
const MADE: HeldDescription = {
  kind: 'pattern',
  domain: 'workflow',
  scope: 'project',
  source: 'demoted',
  evidence: [{ run: RUN }],
  cause: 'read out of the history',
  projectId: null,
};

let tempDir = '';
let made = 0;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rafa-hypothesis-push-'));
});

afterAll(() => {
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

/** A directory of its own under this file's temporary directory, not yet on disk. */
function freshDir(name: string): string {
  made += 1;
  return join(tempDir, `${made}-${name}`);
}

/** A live finding's record with any field replaced, its hash that of its action. */
function lesson(overrides: Partial<DescribedInstinctRecord> = {}): DescribedInstinctRecord {
  const record: DescribedInstinctRecord = {
    id: 'live',
    trigger: TRIGGER,
    action: ACTION,
    action_hash: '',
    confidence: 0.5,
    usage_count: 1,
    signal: 'loud',
    status: 'active',
    created_at: FOUND,
    updated_at: FOUND,
    description: LIVE,
    ...overrides,
  };
  return { ...record, action_hash: actionHash(record.action) };
}

/** A made-up lesson's record with any field replaced. */
function hypothesis(overrides: Partial<DescribedInstinctRecord> = {}): DescribedInstinctRecord {
  return lesson({
    id: 'made-up',
    confidence: 0.3,
    hypothesis: { run: RUN },
    created_at: MADE_UP,
    updated_at: MADE_UP,
    description: MADE,
    ...overrides,
  });
}

/** A `local` adapter over `dir`, its home one no case makes and its floor the lowest there is. */
function adapterOver(dir: string, options: Partial<LocalLearningOptions> = {}): Learning {
  return createLocalLearning({
    instinctsDir: dir,
    home: join(tempDir, 'home-no-case-makes'),
    minConfidence: 0.3,
    now: () => NOW,
    warn: (message) => {
      throw new Error(`no file here is unreadable: ${message}`);
    },
    ...options,
  });
}

/** Pushes `instincts` from one source into `dir`. */
async function push(
  dir: string,
  instincts: InstinctRecord[],
  options: Partial<LocalLearningOptions> = {},
  sourceId = 'session-live',
): Promise<void> {
  await adapterOver(dir, options).push({ source_id: sourceId, instincts });
}

/** Settings whose reader answers `count` for every instant, keeping each question in `asked`. */
function counting(count: number, retractAfter: number | 'disabled' = 3): Partial<LocalLearningOptions> & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    retractAfter,
    elapsedSince: (instants) => {
      asked.push([...instants]);
      return instants.map(() => count);
    },
  };
}

/** The instinct `<id>.md` under `dir` holds. */
function heldFile(dir: string, id: string): Instinct {
  const parsed = parseInstinct(readFileSync(join(dir, `${id}.md`), 'utf8'));
  expect(parsed.issues).toEqual([]);
  return parsed.instinct!;
}

/** Each held record's id and status, as the adapter reads the files back. */
function statuses(dir: string): [id: string, status: string][] {
  const ids = readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -'.md'.length))
    .sort();
  return toHeldRecords(ids.map((id) => heldFile(dir, id))).map((record) => [record.id, record.status]);
}

/** Each line of the push log, parsed. */
function logOf(dir: string): PushLogLine[] {
  return readFileSync(join(dir, PUSH_LOG_FILE), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as PushLogLine);
}

/** Every file under `dir` and its bytes, in name order. */
function snapshot(dir: string): [name: string, bytes: string][] {
  return readdirSync(dir)
    .sort()
    .map((name) => [name, readFileSync(join(dir, name), 'utf8')]);
}

describe('a push that leaves a hypothesis held', () => {
  it('flags neither a live lesson nor the hypothesis beside it, whichever came first', async () => {
    const first = freshDir('hypothesis-first');
    await push(first, [hypothesis({ action: RIVAL })]);
    await push(first, [lesson({ confidence: 0.4 })]);
    const second = freshDir('live-first');
    await push(second, [lesson({ confidence: 0.4 })]);
    await push(second, [hypothesis({ action: RIVAL })]);

    for (const dir of [first, second]) {
      expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'active']]);
      expect(heldFile(dir, 'made-up').hypothesis).toEqual({ run: RUN });
      expect(logOf(dir).map((line) => line.rule)).toEqual(['new-trigger', 'new-trigger']);
    }
  });

  it('flags the same two records when neither is a hypothesis', async () => {
    const dir = freshDir('both-live');
    await push(dir, [lesson({ id: 'made-up', action: RIVAL, confidence: 0.3 })]);
    await push(dir, [lesson({ confidence: 0.4 })]);

    expect(statuses(dir)).toEqual([['live', 'flagged'], ['made-up', 'flagged']]);
  });

  it('keeps a live lesson\'s file described by its own finding, and the hypothesis by its run', async () => {
    const dir = freshDir('own-description');
    await push(dir, [hypothesis()]);
    await push(dir, [lesson({ description: { ...LIVE, source: 'demoted' } })]);

    // No task report, so nothing converts and both take one action.
    expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'active']]);
    expect(heldFile(dir, 'live').cause).toBe(LIVE.cause);
    expect(heldFile(dir, 'made-up').cause).toBe(MADE.cause);
  });

  it('describes each of the two by its own record when one push brings both', async () => {
    const dir = freshDir('one-push');
    await push(dir, [hypothesis(), lesson({ description: { ...LIVE, source: 'demoted' } })]);

    expect(heldFile(dir, 'live').cause).toBe(LIVE.cause);
    expect(heldFile(dir, 'made-up').cause).toBe(MADE.cause);
  });

  it('reads the hypothesis back off the disk, pinned to its run, and a repeat rewrites nothing', async () => {
    const dir = freshDir('round-trip');
    await push(dir, [hypothesis({ confidence: 0.8, usage_count: 4 })]);
    const held = heldFile(dir, 'made-up');
    const before = readFileSync(join(dir, 'made-up.md'), 'utf8');

    expect(held).toMatchObject({ hypothesis: { run: RUN }, sources: [RUN], usageCount: 1, confidence: 0.3 });
    expect(Object.keys(held)).not.toContain('status');
    expect(before).toContain(`hypothesis:\n  run: ${RUN}\n`);

    await push(dir, [hypothesis()]);

    expect(readFileSync(join(dir, 'made-up.md'), 'utf8')).toBe(before);
    expect(logOf(dir).map((line) => line.rule)).toEqual(['new-trigger', 'same-action']);
  });

  it('refuses a live lesson under the id of a hypothesis it does not convert', async () => {
    const dir = freshDir('one-id');
    await push(dir, [hypothesis()]);
    const before = snapshot(dir);

    await expect(push(dir, [lesson({ id: 'made-up', action: RIVAL })]))
      .rejects.toThrow('two records would be written to made-up.md');
    expect(snapshot(dir)).toEqual(before);
  });
});

describe('the elapsed counts', () => {
  it('refuses the push with nothing written when the reader throws', async () => {
    const dir = freshDir('reader-throws');
    await push(dir, [hypothesis()]);
    const before = snapshot(dir);
    const elapsedSince = (): number[] => {
      throw new Error('the store is locked');
    };

    await expect(push(dir, [lesson({ trigger: ELSEWHERE })], { retractAfter: 3, elapsedSince }))
      .rejects.toThrow('local learning: refused to store a push: the loop runs since each held hypothesis'
        + ' could not be counted: the store is locked');
    expect(snapshot(dir)).toEqual(before);

    // The control: the same push is accepted once the reader answers.
    await push(dir, [lesson({ trigger: ELSEWHERE })], counting(0));
    expect(existsSync(join(dir, 'live.md'))).toBe(true);
  });

  it.each([
    ['one count short', []],
    ['a count that is no whole number', [1.5]],
    ['a count below 0', [-1]],
  ])('refuses the push with nothing written over %s', async (_label, counts) => {
    const dir = freshDir('bad-counts');
    await push(dir, [hypothesis()]);
    const before = snapshot(dir);

    await expect(push(dir, [lesson({ trigger: ELSEWHERE })], { retractAfter: 3, elapsedSince: () => counts }))
      .rejects.toThrow('could not be counted: ');
    expect(snapshot(dir)).toEqual(before);
  });

  it('are never read by a push over a library with no unretracted hypothesis', async () => {
    const dir = freshDir('ordinary');
    const settings = counting(9);
    await push(dir, [lesson()], settings);
    await push(dir, [lesson({ created_at: NOW })], settings, 'session-2');
    await push(dir, [hypothesis({ status: 'retracted' })], settings);
    await push(dir, [lesson({ trigger: ELSEWHERE, id: 'other' })], settings);
    expect(settings.asked).toEqual([]);

    // The control: one unretracted hypothesis has the next push ask.
    await push(dir, [hypothesis({ id: 'waiting', trigger: 'when a gate hangs' })], settings);
    expect(settings.asked).toEqual([]);
    await push(dir, [lesson({ trigger: ELSEWHERE, id: 'other' })], settings);
    expect(settings.asked).toEqual([[MADE_UP]]);
  });

  it('are not read, and nothing is retracted, when either setting is left out or it is disabled', async () => {
    const dir = freshDir('settings');
    await push(dir, [hypothesis()]);
    const disabled = counting(9, 'disabled');
    const { asked, elapsedSince } = counting(9);
    const other = lesson({ trigger: ELSEWHERE });

    await push(dir, [other], disabled);
    await push(dir, [other], { elapsedSince: elapsedSince! });
    await push(dir, [other], { retractAfter: 1 });

    expect([disabled.asked, asked]).toEqual([[], []]);
    expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'active']]);
  });
});

describe('a conversion', () => {
  it('holds an ordinary lesson with two sources, described by the live finding', async () => {
    const dir = freshDir('converted');
    await push(dir, [hypothesis()]);
    await push(dir, [lesson()]);

    expect(readdirSync(dir).filter((name) => name.endsWith('.md'))).toEqual(['made-up.md']);
    const held = heldFile(dir, 'made-up');
    expect(held).toMatchObject({
      ...LIVE,
      sources: [RUN, 'session-live'],
      usageCount: 2,
      confidence: 0.45,
    });
    expect(Object.keys(held)).not.toContain('hypothesis');
    expect(logOf(dir).at(-1)).toEqual({
      source_id: 'session-live',
      rule: 'hypothesis-converted',
      incoming: lesson(),
      produced: ['made-up'],
      discarded: [],
    });
  });

  it('takes in a retracted hypothesis, leaving no status in the file', async () => {
    const dir = freshDir('converted-retracted');
    await push(dir, [hypothesis()]);
    await push(dir, [lesson({ trigger: ELSEWHERE, id: 'other' })], counting(3));
    expect(heldFile(dir, 'made-up').status).toBe('retracted');

    await push(dir, [lesson()], counting(9));

    const held = heldFile(dir, 'made-up');
    expect(Object.keys(held)).not.toContain('status');
    expect(Object.keys(held)).not.toContain('hypothesis');
    expect(held.usageCount).toBe(2);
  });

  it('wins over a retraction due in the same push', async () => {
    const dir = freshDir('converted-when-due');
    await push(dir, [hypothesis()]);
    await push(dir, [lesson()], counting(9));

    expect(logOf(dir).map((line) => line.rule)).toEqual(['new-trigger', 'hypothesis-converted']);
    expect(statuses(dir)).toEqual([['made-up', 'active']]);
  });
});

describe('a retraction', () => {
  it('writes the status on a trigger the push does not touch, and logs the record as it was held', async () => {
    const dir = freshDir('retracted');
    await push(dir, [hypothesis()]);
    const [asHeld] = toHeldRecords([heldFile(dir, 'made-up')]);

    await push(dir, [lesson({ trigger: ELSEWHERE })], counting(3), 'session-9');

    expect(heldFile(dir, 'made-up')).toMatchObject({
      ...MADE,
      status: 'retracted',
      hypothesis: { run: RUN },
      createdAt: MADE_UP,
      updatedAt: NOW,
    });
    expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'retracted']]);
    expect(logOf(dir).at(-1)).toEqual({
      source_id: 'session-9',
      rule: 'hypothesis-retracted',
      incoming: asHeld!,
      produced: ['made-up'],
      discarded: [],
    });
  });

  it('waits one loop run short of the limit', async () => {
    const dir = freshDir('one-short');
    await push(dir, [hypothesis()]);
    await push(dir, [lesson({ trigger: ELSEWHERE })], counting(2));

    expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'active']]);
    expect(logOf(dir).map((line) => line.rule)).toEqual(['new-trigger', 'new-trigger']);
  });

  it('happens once, and on a touched trigger too', async () => {
    const dir = freshDir('touched');
    await push(dir, [hypothesis()]);
    const rival = lesson({ action: RIVAL });
    await push(dir, [rival], counting(3));
    await push(dir, [rival], counting(4));

    expect(statuses(dir)).toEqual([['live', 'active'], ['made-up', 'retracted']]);
    expect(logOf(dir).map((line) => line.rule)).toEqual([
      'new-trigger', 'new-trigger', 'hypothesis-retracted', 'same-action',
    ]);
  });

  it('is written beside a conversion of the same push, both rules read back from the log', async () => {
    const dir = freshDir('both-rules');
    await push(dir, [hypothesis(), hypothesis({ id: 'due', trigger: ELSEWHERE })]);
    await push(dir, [lesson()], counting(3));

    expect(logOf(dir).slice(2)
      .map((line) => [line.rule, line.produced])).toEqual([
      ['hypothesis-converted', ['made-up']],
      ['hypothesis-retracted', ['due']],
    ]);
  });

  it('is logged as it is, not through logLine, which rewrites the decisions of a payload', async () => {
    const dir = freshDir('log-line');
    await push(dir, [hypothesis()]);
    const indexes: number[] = [];
    await push(dir, [lesson({ trigger: ELSEWHERE })], {
      ...counting(3),
      logLine: (line, index) => {
        indexes.push(index);
        return { ...line, rule: 'bug-fix-pair' };
      },
    });

    expect(indexes).toEqual([0]);
    expect(logOf(dir).slice(1)
      .map((line) => line.rule)).toEqual(['bug-fix-pair', 'hypothesis-retracted']);
  });

  it('leaves one file when the hypothesis was filed under another name than its id', async () => {
    const dir = freshDir('misnamed');
    await push(dir, [hypothesis()]);
    renameSync(join(dir, 'made-up.md'), join(dir, 'renamed.md'));
    await push(dir, [lesson({ trigger: ELSEWHERE })], counting(3));

    expect(readdirSync(dir).sort()).toEqual([PUSH_LOG_FILE, 'live.md', 'made-up.md'].sort());
    expect(heldFile(dir, 'made-up').status).toBe('retracted');
  });
});

describe('pullBlessed', () => {
  it('answers nothing while only hypotheses are held, one of them retracted', async () => {
    const dir = freshDir('only-hypotheses');
    await push(dir, [hypothesis(), hypothesis({ id: 'gone', trigger: ELSEWHERE, status: 'retracted' })]);
    expect((await adapterOver(dir).pullBlessed()).instincts).toEqual([]);

    // The control: at the same floor, a live lesson beside them is blessed.
    await push(dir, [lesson({ id: 'blessed', action: RIVAL, confidence: 0.3 })]);
    expect((await adapterOver(dir).pullBlessed()).instincts.map((record) => record.id)).toEqual(['blessed']);
  });

  it('still answers a user lesson whose trigger or id the project holds only as a hypothesis', async () => {
    const home = freshDir('home');
    const userDir = userInstinctsDir(home);
    mkdirSync(dirname(userDir), { recursive: true });
    await push(userDir, [lesson({ id: 'made-up' })]);
    const dir = freshDir('user-lesson');
    await push(dir, [hypothesis()]);
    const pulled = async (): Promise<string[]> => (await adapterOver(dir, { home }).pullBlessed())
      .instincts.map((record) => record.id);
    expect(await pulled()).toEqual(['made-up']);

    // The control: a live project lesson on the trigger keeps the user's out.
    await push(dir, [lesson({ id: 'project', action: RIVAL })]);
    expect(await pulled()).toEqual(['project']);
  });
});

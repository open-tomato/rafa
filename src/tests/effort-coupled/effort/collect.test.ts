/**
 * Tests for the effort collector's orchestration.
 *
 * Two halves, matching what the module actually owns. The FLAG PARSER
 * is pure and is driven exhaustively, including the three refusals
 * whose whole purpose is that a mistake cannot pass for a clean run —
 * an unreadable `--since`, an unrecognised argument, and both halves
 * switched off at once. The SKIP PATH is driven twice over: purely
 * through {@link selectSessionLogs} and {@link selectCommits}, where
 * the bucket arithmetic is checkable, and end to end through
 * {@link collectEffort} over a planted log tree in a temporary
 * directory, where a second run has to append nothing.
 *
 * The planted logs are built from {@link PROMPT_SHAPES} rather than
 * from a transcribed prompt literal. Nothing here is trying to test
 * the classifier — that file has its own drift guard against the
 * source that injects each prompt — so deriving the prefix keeps this
 * suite pinned to what it is about, which is whether attribution
 * reaches the row at all.
 *
 * No case reads the real session log directory or runs git over this
 * repo. The commit half is driven through
 * {@link CollectOptions.readCommits}, which is why that seam exists; a
 * case that shelled out to git here would be measuring this machine's
 * history rather than the collector. The two command cases are the one
 * exception: the command resolves its root through git and takes no
 * seam, so they run it as a subprocess inside a scratch repository
 * holding one empty commit. The public-ref cases call the command entry
 * itself, from a planted script run as a subprocess: `homedir()` is fixed
 * when bun starts, so an in-process call would read this machine's home.
 *
 * The end-to-end cases run once per backend with the store passed in,
 * because the collector is written against the store port and a run
 * green on one backend says nothing about the other. The cases that
 * pass no store read which backend the config selected off the disk.
 * The file names are spelled HERE rather than read off a backend, so a
 * run that opened the wrong one fails instead of agreeing with itself.
 *
 * The two properties with no behavioural case are named rather than
 * left implied. A row is FROZEN at whatever the log held when it was
 * read, and nothing in this suite can distinguish that from a
 * complete row, because the store's key projection makes the two
 * identical by construction — `sizeBytes` beside the counters is what
 * a reader checks instead. And the module reads each log in two
 * passes rather than one; that is unobservable from the row, exactly
 * as the streaming-versus-slurp property is unobservable in the
 * session reader beside it.
 *
 * Twenty-three module mutations were driven against this file before
 * the collector was rewired onto the store port, and ALL TWENTY-THREE
 * reddened at least one case, with the restored module green either
 * side and byte-identical: dropping the `isFile` guard so a directory
 * named `*.jsonl` becomes a candidate, matching every file name
 * instead of only `.jsonl`, ordering newest first, reading a missing
 * log directory as an empty list, making the `--since` bound
 * exclusive, testing the store before the window so the two buckets
 * swap, skipping neither an already-stored session nor an
 * already-stored commit, swapping which half `--no-git` and
 * `--no-sessions` switch off, ignoring an unrecognised argument,
 * accepting a `--since` that could not be read, allowing both halves
 * to be switched off at once, letting the FIRST `--since` win instead
 * of the last, leaving a dot alone when encoding the log directory,
 * perturbing each of the two store key projections away from the id
 * the selection skips by, reading commits with the commit half
 * switched off, printing progress without `--verbose`, attributing
 * without the enqueue record, recording a zero size, rethrowing a
 * failed log read instead of counting it, and dropping the `--no-git`
 * line from the summary. The rewire took those two key projections out
 * of this module: the projection is the port's now.
 * The cases that caught five of them — the `isFile` guard, the name
 * match, the order, the missing directory and the dot — moved with
 * the functions they cover to `session-log-dirs.test.ts`.
 *
 * Thirteen more were driven against the rewire, eleven in this module
 * and two in the port, with the restored files green either side and
 * byte-identical, and TWELVE reddened at least one case: the session
 * half reading the commit keys and the commit half the session keys,
 * each half appending under the other's kind, a passed store ignored
 * in favour of the config, the config read twice, the store resolved
 * lazily so the logs are listed before the config is read, each half's
 * store path spelled as its NDJSON file, the command without its
 * config-refusal catch, and each of the port's two key projections
 * perturbed away from the key the selection skips by. ONE stayed green
 * and is named rather than dropped: the command printing every error
 * it catches as a refusal, rather than rethrowing what is not a config
 * one. No case drives a fault that is not a refusal through the
 * command, because the command takes no seam to plant one through.
 *
 * Nine more were driven against the widened session row, seven in this
 * module and one in each backend's writer, with the unmutated tree
 * green before and after and every file restored byte-identical, and
 * ALL NINE reddened at least one case: the mode dropped from the row,
 * the mode written as `remote`, the issue identifier dropped, written
 * as the branch stub, as the whole branch name, as null throughout, and
 * re-read from the branch alone so the resolved plan lends it nothing,
 * the SQLite body serialised without the identifier, and the NDJSON
 * line without the mode. The two backend mutations are caught only by
 * the case that collects one tree through both backends, and the
 * branch-alone re-read only by the case whose resolved plan names an
 * issue its branch does not. Three were also run against `check-types`:
 * each field dropped fails with TS2741, and `remote` with TS2322, so
 * the mode is held at `local` by the compiler as well as by this suite.
 *
 * The worktree cases plant a HOME holding the main checkout's folder,
 * two worktree folders, one log in two folders and another project's
 * folder whose name extends this one's, and run with no `logDir`, so the
 * folder set is the collector's own derivation. Their control is the
 * same HOME read under a `logDir` override, which takes one folder.
 *
 * The stored-path cases read the same planted HOME and pin that each
 * row's `filePath` is `<folder>/<file>`, relative to the projects root.
 * Their control is a `logDir` override outside `.claude/projects/`,
 * whose row keeps its absolute path.
 */
import type { SessionLogCandidate } from '@open-tomato/rafa/effort/session-log-dirs';
import type { EffortStore } from '@open-tomato/rafa/store/types';
import type { CollectOptions } from '@open-tomato/rafa-effort/effort/collect';
import type { CommitLogParseResult, CommitStats } from '@open-tomato/rafa-effort/effort/commits';

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'bun:test';

import { ConfigError } from '@open-tomato/rafa/core/config';
import { stampPrompt } from '@open-tomato/rafa/core/plan';
import { listSessionLogs, projectLogDirName, sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { writeLockSection } from '@open-tomato/rafa/project/lock';
import { openNdjsonStore, openSqliteStore, recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';
import { PROMPT_SHAPES } from '@open-tomato/rafa-effort/effort/classify';
import {
  collectEffort,
  collectSessionRow,
  formatCollectSummary,
  parseCollectArgs,
  parseSinceInstant,
  readPlanStubs,
  selectCommits,
  selectSessionLogs,
} from '@open-tomato/rafa-effort/effort/collect';

import { expectExit } from '../../cli-capture.js';

/** The task prompt's prefix, taken from the shape that declares it. */
const TASK_PREFIX = PROMPT_SHAPES
  .find((shape) => shape.kind === 'task')?.prefix ?? '';

/** The command dispatcher the command cases run as a subprocess. */
const RAFA_ENTRY = fileURLToPath(new URL('../../../rafa.ts', import.meta.url));

/**
 * Running as root defeats a permission-denied plant, so the one case
 * that needs one is skipped there rather than reporting a false red.
 */
const isRoot = process.getuid?.() === 0;

/** Temporary directories to remove once each case is done. */
const scratch: string[] = [];

afterEach(() => {
  while (scratch.length > 0) {
    const dir = scratch.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

/** A temporary directory that this file's afterEach will remove. */
function makeScratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ralph-collect-'));
  scratch.push(dir);
  return dir;
}

/** One JSON record on one line. */
function record(fields: Record<string, unknown>): string {
  return JSON.stringify(fields);
}

/** The enqueue record a session's prompt arrives on. */
function enqueue(content: string): string {
  return record({
    type: 'queue-operation',
    operation: 'enqueue',
    content,
  });
}

/** One billable turn on a branch. */
function assistantTurn(branch: string, stamp: string): string {
  return record({
    type: 'assistant',
    timestamp: stamp,
    gitBranch: branch,
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: {
        input_tokens: 11,
        output_tokens: 22,
        cache_creation_input_tokens: 30,
        cache_read_input_tokens: 40,
        cache_creation: {
          ephemeral_1h_input_tokens: 30,
          ephemeral_5m_input_tokens: 0,
        },
      },
    },
  });
}

/** Writes one session log and answers its path. */
function writeLog(
  dir: string,
  sessionId: string,
  lines: readonly string[],
): string {
  const path = join(dir, `${sessionId}.jsonl`);
  writeFileSync(path, `${lines.join('\n')}\n`, 'utf8');
  return path;
}

/** A task session on one branch, with one turn. */
function taskLog(dir: string, sessionId: string, branch: string): string {
  return writeLog(dir, sessionId, [
    enqueue(`${TASK_PREFIX}Add the thing\nMore boilerplate here.`),
    assistantTurn(branch, '2026-09-08T10:00:00.000Z'),
  ]);
}

/** A candidate with no file behind it, for the pure selection cases. */
function candidate(
  sessionId: string,
  modifiedAtMs: number,
): SessionLogCandidate {
  return {
    path: `/logs/${sessionId}.jsonl`,
    sessionId,
    sizeBytes: 10,
    modifiedAtMs,
  };
}

/** A commit row carrying only what the key projection reads. */
function commitRow(sha: string): CommitStats {
  return {
    sha,
    timestamp: '2026-09-08T10:00:00+02:00',
    subject: `subject for ${sha}`,
    author: 'A Dev',
    branch: null,
    filesChanged: 1,
    insertions: 2,
    deletions: 3,
    parentCount: 1,
    minutesSincePrevious: null,
  };
}

/** The planted commit reader, and a record of every call it took. */
interface PlantedCommits {
  read: () => CommitLogParseResult;
  calls: string[];
}

/** A reader seam answering planted rows and counting its calls. */
function plantedCommits(rows: readonly CommitStats[]): PlantedCommits {
  const calls: string[] = [];
  return {
    calls,
    read: () => {
      calls.push('read');
      return {
        rows: rows.map((row) => ({ ...row })),
        lineCount: rows.length,
        unparsedLineCount: 0,
      };
    },
  };
}

describe('parseCollectArgs', () => {
  it('collects both halves and stays quiet by default', () => {
    const parsed = parseCollectArgs([]);

    expect(parsed.collectSessions).toBe(true);
    expect(parsed.collectCommits).toBe(true);
    expect(parsed.verbose).toBe(false);
    expect(parsed.since).toBeNull();
    expect(parsed.sinceEpochMs).toBeNull();
    expect(parsed.errors).toEqual([]);
  });

  it('switches off the commit half on --no-git', () => {
    const parsed = parseCollectArgs(['--no-git']);

    expect(parsed.collectCommits).toBe(false);
    expect(parsed.collectSessions).toBe(true);
    expect(parsed.errors).toEqual([]);
  });

  it('switches off the session half on --no-sessions', () => {
    const parsed = parseCollectArgs(['--no-sessions']);

    expect(parsed.collectSessions).toBe(false);
    expect(parsed.collectCommits).toBe(true);
    expect(parsed.errors).toEqual([]);
  });

  it('refuses both halves switched off at once', () => {
    const parsed = parseCollectArgs(['--no-git', '--no-sessions']);

    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toContain('nothing to collect');
  });

  it('raises verbose', () => {
    expect(parseCollectArgs(['--verbose']).verbose).toBe(true);
  });

  it('resolves --since to one instant', () => {
    const parsed = parseCollectArgs(['--since=2026-09-01']);

    expect(parsed.since).toBe('2026-09-01');
    expect(parsed.sinceEpochMs).toBe(Date.parse('2026-09-01'));
    expect(parsed.errors).toEqual([]);
  });

  it('refuses a --since it cannot read', () => {
    const parsed = parseCollectArgs(['--since=2.weeks']);

    expect(parsed.sinceEpochMs).toBeNull();
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toContain('2.weeks');
  });

  it('refuses a bare --since with no value', () => {
    const parsed = parseCollectArgs(['--since']);

    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toContain('takes a value');
  });

  it('refuses an empty --since value', () => {
    expect(parseCollectArgs(['--since=']).errors).toHaveLength(1);
    expect(parseCollectArgs(['--since=   ']).errors).toHaveLength(1);
  });

  it('refuses an unrecognised argument', () => {
    const parsed = parseCollectArgs(['--no-sessons']);

    expect(parsed.collectSessions).toBe(true);
    expect(parsed.errors).toEqual([
      'unrecognised argument: --no-sessons',
    ]);
  });

  it('refuses a bare positional argument', () => {
    expect(parseCollectArgs(['sessions']).errors).toHaveLength(1);
  });

  it('reports every refusal, not only the first', () => {
    const parsed = parseCollectArgs(['--nope', '--since=nope']);

    expect(parsed.errors).toHaveLength(2);
  });

  it('takes the last --since when it is repeated', () => {
    const parsed = parseCollectArgs([
      '--since=2026-09-01',
      '--since=2026-09-05',
    ]);

    expect(parsed.since).toBe('2026-09-05');
    expect(parsed.errors).toEqual([]);
  });

  it('accepts a repeated switch without complaint', () => {
    const parsed = parseCollectArgs(['--verbose', '--verbose']);

    expect(parsed.verbose).toBe(true);
    expect(parsed.errors).toEqual([]);
  });
});

describe('parseSinceInstant', () => {
  it('reads an ISO instant and a bare date', () => {
    expect(parseSinceInstant('2026-09-01T10:00:00Z'))
      .toBe(Date.parse('2026-09-01T10:00:00Z'));
    expect(parseSinceInstant('2026-09-01')).toBe(Date.parse('2026-09-01'));
  });

  it('answers null for a git relative form', () => {
    expect(parseSinceInstant('2.weeks')).toBeNull();
    expect(parseSinceInstant('yesterday')).toBeNull();
  });

  it('answers null for an empty value', () => {
    expect(parseSinceInstant('')).toBeNull();
    expect(parseSinceInstant('  ')).toBeNull();
  });
});

describe('selectSessionLogs', () => {
  const candidates = [
    candidate('a', 1_000),
    candidate('b', 2_000),
    candidate('c', 3_000),
  ];

  it('pends everything when nothing is stored', () => {
    const selection = selectSessionLogs(candidates, new Set(), null);

    expect(selection.pending.map((e) => e.sessionId)).toEqual(['a', 'b', 'c']);
    expect(selection.alreadyCollected).toEqual([]);
    expect(selection.outsideWindow).toEqual([]);
  });

  it('skips exactly the ids the store already holds', () => {
    const held = new Set(['a', 'c']);
    const selection = selectSessionLogs(candidates, held, null);

    expect(selection.pending.map((e) => e.sessionId)).toEqual(['b']);
    expect(selection.alreadyCollected.map((e) => e.sessionId))
      .toEqual(['a', 'c']);
  });

  it('skips nothing for an id the store does not hold', () => {
    const selection = selectSessionLogs(candidates, new Set(['zz']), null);

    expect(selection.pending).toHaveLength(3);
    expect(selection.alreadyCollected).toEqual([]);
  });

  it('drops candidates older than the since instant', () => {
    const selection = selectSessionLogs(candidates, new Set(), 2_000);

    expect(selection.pending.map((e) => e.sessionId)).toEqual(['b', 'c']);
    expect(selection.outsideWindow.map((e) => e.sessionId)).toEqual(['a']);
  });

  it('keeps a candidate sitting on the since instant', () => {
    const onTheInstant = [candidate('a', 2_000)];
    const selection = selectSessionLogs(onTheInstant, new Set(), 2_000);

    expect(selection.pending).toHaveLength(1);
  });

  it('puts an old stored candidate in the window bucket', () => {
    const held = new Set(['a']);
    const selection = selectSessionLogs(candidates, held, 2_000);

    expect(selection.outsideWindow.map((e) => e.sessionId)).toEqual(['a']);
    expect(selection.alreadyCollected).toEqual([]);
  });

  it('partitions its input across the three buckets', () => {
    const held = new Set(['c']);
    const selection = selectSessionLogs(candidates, held, 2_000);
    const total = selection.pending.length
      + selection.alreadyCollected.length
      + selection.outsideWindow.length;

    expect(total).toBe(candidates.length);
  });
});

describe('selectCommits', () => {
  const rows = [commitRow('aaa'), commitRow('bbb'), commitRow('ccc')];

  it('pends everything when nothing is stored', () => {
    expect(selectCommits(rows, new Set()).pending).toHaveLength(3);
  });

  it('skips exactly the shas the store already holds', () => {
    const selection = selectCommits(rows, new Set(['aaa', 'ccc']));

    expect(selection.pending.map((row) => row.sha)).toEqual(['bbb']);
    expect(selection.alreadyCollected.map((row) => row.sha))
      .toEqual(['aaa', 'ccc']);
  });

  it('partitions its input across the two buckets', () => {
    const selection = selectCommits(rows, new Set(['bbb']));
    const total = selection.pending.length
      + selection.alreadyCollected.length;

    expect(total).toBe(rows.length);
  });
});

describe('readPlanStubs', () => {
  it('reads the stubs out of a plan directory', () => {
    const dir = makeScratch();
    writeFileSync(join(dir, 'PLAN-q19-loop-economics.md'), '# x\n');
    writeFileSync(join(dir, 'PLAN_TRACKER-q19-loop-economics.md'), '# x\n');
    writeFileSync(join(dir, 'PREREQUISITES-q19-loop-economics.md'), '# x\n');

    expect(readPlanStubs(dir)).toEqual(['q19-loop-economics']);
  });

  it('answers an empty roster for an absent directory', () => {
    expect(readPlanStubs(join(makeScratch(), 'nope'))).toEqual([]);
  });
});

describe('collectSessionRow', () => {
  it('merges the stats, the kind and the attribution', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-1', 'feat/q19-loop-economics');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, ['q19-loop-economics']);

    expect(row.sessionId).toBe('sess-1');
    expect(row.kind).toBe('task');
    expect(row.taskText).toBe('Add the thing');
    expect(row.branch).toBe('feat/q19-loop-economics');
    expect(row.branchType).toBe('feat');
    expect(row.planStub).toBe('q19-loop-economics');
    expect(row.planStubMatch).toBe('exact');
    expect(row.assistantRecordCount).toBe(1);
    expect(row.usage.inputTokens).toBe(11);
    expect(row.enqueueRecordIndex).toBe(0);
  });

  it('records the file size and time the walk saw', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-2', 'feat/x');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, []);

    expect(row.sizeBytes).toBe(entry.sizeBytes);
    expect(Date.parse(row.modifiedAt)).toBe(Math.trunc(entry.modifiedAtMs));
  });

  it('rejects rather than answering an empty row', async () => {
    const missing = {
      path: join(makeScratch(), 'gone.jsonl'),
      sessionId: 'gone',
      sizeBytes: 0,
      modifiedAtMs: 0,
    };

    await expect(collectSessionRow(missing, [])).rejects.toThrow();
  });

  it('attributes no plan against an empty roster', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-3', 'feat/q19-loop-economics');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, []);

    expect(row.branchStub).toBe('q19-loop-economics');
    expect(row.planStub).toBeNull();
    expect(row.planStubMatch).toBe('none');
  });

  it('stamps the local mode on the row', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-4', 'feat/opt-407-control-byte-gate');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, []);

    expect(row.mode).toBe('local');
  });

  it('carries the issue the whole branch name holds', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-5', 'feat/opt-407-control-byte-gate');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, []);

    expect(row.branchStub).toBe('opt-407-control-byte-gate');
    expect(row.planStub).toBeNull();
    expect(row.issueIdentifier).toBe('OPT-407');
  });

  it('carries the issue the resolved plan names, and only once resolved', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-6', 'feat/q21-harness');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const resolved = await collectSessionRow(entry, ['q21-opt-363-harness']);
    const unresolved = await collectSessionRow(entry, []);

    expect(resolved.planStub).toBe('q21-opt-363-harness');
    expect(resolved.issueIdentifier).toBe('OPT-363');
    expect(unresolved.planStub).toBeNull();
    expect(unresolved.issueIdentifier).toBeNull();
  });

  it('answers no issue, rather than the branch stub, when none is named', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-7', 'feat/q19-loop-economics');
    const found = listSessionLogs(dir);
    const entry = found[0];
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, ['q19-loop-economics']);

    expect(row.branchStub).toBe('q19-loop-economics');
    expect(row.planStub).toBe('q19-loop-economics');
    expect(row.issueIdentifier).toBeNull();
  });
});

/** A scratch repo root with a log tree and a plan roster. */
interface Tree {
  root: string;
  logDir: string;
  plansDir: string;
}

/** Builds a scratch repo root with a log tree and a plan roster. */
function makeTree(sessionIds: readonly string[]): Tree {
  const root = makeScratch();
  const logDir = join(root, 'logs');
  const plansDir = join(root, 'plans');
  mkdirSync(logDir);
  mkdirSync(plansDir);
  writeFileSync(join(plansDir, 'PLAN-q19-loop-economics.md'), '# x\n');
  for (const sessionId of sessionIds) {
    taskLog(logDir, sessionId, 'feat/q19-loop-economics');
  }
  return { root, logDir, plansDir };
}

/**
 * A quiet run over a planted tree, reading the planted commits. It
 * passes no store, so the run selects one from the tree's config, under
 * a home of its own holding none.
 */
function optionsFor(tree: Tree, commits: PlantedCommits): CollectOptions {
  return {
    home: makeScratch(),
    repoRoot: tree.root,
    logDir: tree.logDir,
    plansDir: tree.plansDir,
    readCommits: commits.read,
    log: () => undefined,
  };
}

/** The store directory under a root, spelled here and not imported. */
function storeDir(root: string): string {
  return join(root, '.rafa', 'effort');
}

/** Plants `.rafa/config.yaml` under a root. */
function writeConfig(root: string, text: string): void {
  mkdirSync(join(root, '.rafa'), { recursive: true });
  writeFileSync(join(root, '.rafa', 'config.yaml'), text, 'utf8');
}

/** A store that records every call before passing it to a real one. */
function recordingStore(inner: EffortStore): {
  store: EffortStore;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    store: {
      keys: (kind) => {
        calls.push(`keys ${kind}`);
        return inner.keys(kind);
      },
      append: (kind, rows) => {
        calls.push(`append ${kind} ${rows.length}`);
        return inner.append(kind, rows);
      },
      read: (kind) => {
        calls.push(`read ${kind}`);
        return inner.read(kind);
      },
    },
  };
}

/** Each backend's opener, by the name the config selects it with. */
const BACKENDS: readonly (readonly [string, (root: string) => EffortStore])[] = [
  ['ndjson', openNdjsonStore],
  ['sqlite', openSqliteStore],
];

describe.each(BACKENDS)('collectEffort through the %s store', (_name, open) => {
  /** A quiet run over a tree, through this backend under its root. */
  function runOn(tree: Tree, commits: PlantedCommits): CollectOptions {
    return { ...optionsFor(tree, commits), store: open(tree.root) };
  }

  it('appends one row per log on a first run', async () => {
    const tree = makeTree(['s1', 's2']);
    const commits = plantedCommits([commitRow('aaa')]);

    const result = await collectEffort(runOn(tree, commits));

    expect(result.sessions?.candidates).toBe(2);
    expect(result.sessions?.read).toBe(2);
    expect(result.sessions?.appended).toBe(2);
    expect(result.sessions?.alreadyCollected).toBe(0);
    expect(result.sessions?.failed).toBe(0);
    expect(result.sessions?.planStubCount).toBe(1);
    expect(result.commits?.appended).toBe(1);
  });

  it('appends nothing at all on a second run', async () => {
    const tree = makeTree(['s1', 's2']);
    const commits = plantedCommits([commitRow('aaa')]);
    const options = runOn(tree, commits);
    await collectEffort(options);

    const second = await collectEffort(options);

    expect(second.sessions?.candidates).toBe(2);
    expect(second.sessions?.alreadyCollected).toBe(2);
    expect(second.sessions?.read).toBe(0);
    expect(second.sessions?.appended).toBe(0);
    expect(second.commits?.alreadyCollected).toBe(1);
    expect(second.commits?.appended).toBe(0);
  });

  it('leaves the store exactly as long', async () => {
    const tree = makeTree(['s1', 's2']);
    const commits = plantedCommits([commitRow('aaa'), commitRow('bbb')]);
    const options = runOn(tree, commits);
    await collectEffort(options);
    await collectEffort(options);

    const store = open(tree.root);

    expect(store.read('sessions')).toHaveLength(2);
    expect(store.read('commits')).toHaveLength(2);
  });

  it('reads only the log a second run has not seen', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([]);
    const options = runOn(tree, commits);
    await collectEffort(options);
    taskLog(tree.logDir, 's2', 'feat/q19-loop-economics');

    const second = await collectEffort(options);

    expect(second.sessions?.alreadyCollected).toBe(1);
    expect(second.sessions?.read).toBe(1);
    expect(second.sessions?.appended).toBe(1);
  });

  it('never re-appends a row on a key it already holds', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([commitRow('aaa')]);
    const options = runOn(tree, commits);
    const first = await collectEffort(options);
    const second = await collectEffort(options);

    expect(first.sessions?.skippedOnAppend).toBe(0);
    expect(second.sessions?.skippedOnAppend).toBe(0);
    expect(second.commits?.skippedOnAppend).toBe(0);
  });

  it('honours the since instant on both halves', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([commitRow('aaa')]);
    utimesSync(join(tree.logDir, 's1.jsonl'), 1_600_000, 1_600_000);

    const result = await collectEffort({
      ...runOn(tree, commits),
      sinceEpochMs: Date.parse('2026-09-01'),
    });

    const expected = new Date(Date.parse('2026-09-01')).toISOString();

    expect(result.sessions?.outsideWindow).toBe(1);
    expect(result.sessions?.read).toBe(0);
    expect(result.commits?.since).toBe(expected);
  });

  it('skips the session half entirely on --no-sessions', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([commitRow('aaa')]);

    const result = await collectEffort({
      ...runOn(tree, commits),
      logDir: join(tree.root, 'no-such-directory'),
      collectSessions: false,
    });

    expect(result.sessions).toBeNull();
    expect(result.commits?.appended).toBe(1);
  });

  it('skips the commit half entirely on --no-git', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([commitRow('aaa')]);

    const result = await collectEffort({
      ...runOn(tree, commits),
      collectCommits: false,
    });

    expect(result.commits).toBeNull();
    expect(commits.calls).toEqual([]);
    expect(result.sessions?.appended).toBe(1);
  });

  it.skipIf(isRoot)('counts an unreadable log and goes on', async () => {
    const tree = makeTree(['good']);
    const commits = plantedCommits([]);
    const denied = taskLog(tree.logDir, 'denied', 'feat/x');
    chmodSync(denied, 0o000);
    const lines: string[] = [];

    const result = await collectEffort({
      ...runOn(tree, commits),
      log: (line) => {
        lines.push(line);
      },
    });
    chmodSync(denied, 0o600);

    expect(result.sessions?.candidates).toBe(2);
    expect(result.sessions?.failed).toBe(1);
    expect(result.sessions?.read).toBe(1);
    expect(result.sessions?.appended).toBe(1);
    expect(lines.join('\n')).toContain('FAILED');
  });

  it('stays quiet unless verbose is asked for', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([]);
    const quiet: string[] = [];
    const loud: string[] = [];
    const base = runOn(tree, commits);

    await collectEffort({ ...base, log: (line) => quiet.push(line) });
    await collectEffort({
      ...base,
      verbose: true,
      log: (line) => loud.push(line),
    });

    expect(quiet).toEqual([]);
    expect(loud.length).toBeGreaterThan(0);
  });
});

describe('the session row both backends store', () => {
  it('holds the reconciled row byte for byte, including a stamped plan stub and a null issue', async () => {
    const tree = makeTree([]);
    // A second plan the branch below does not name, so a row resolving
    // to it can only have gotten there through the prompt stamp.
    writeFileSync(join(tree.plansDir, 'PLAN-q21-alt-target.md'), '# x\n');
    taskLog(tree.logDir, 's-opt', 'feat/opt-407-control-byte-gate');
    taskLog(tree.logDir, 's-q19', 'feat/q19-loop-economics');
    // The branch alone resolves to 'q19-loop-economics' (an EXACT
    // match, and a real plan in the roster), so a row landing on
    // 'q21-alt-target' with match 'stamped' proves the stamp outranked
    // the branch rather than merely being the only candidate.
    writeLog(tree.logDir, 's-stamped', [
      enqueue(stampPrompt(
        'q21-alt-target',
        `${TASK_PREFIX}Add the alt thing\nMore boilerplate here.`,
      )),
      assistantTurn('feat/q19-loop-economics', '2026-09-08T10:00:00.000Z'),
    ]);
    const commits = plantedCommits([]);

    const stored: string[] = [];
    for (const [, open] of BACKENDS) {
      const store = open(tree.root);
      await collectEffort({
        ...optionsFor(tree, commits),
        store,
        collectCommits: false,
      });
      stored.push(JSON.stringify(store.read('sessions')));
    }
    const fields = [...openNdjsonStore(tree.root).read('sessions')]
      .sort((a, b) => a.sessionId.localeCompare(b.sessionId))
      .map((row) => [
        row.sessionId,
        row.issueIdentifier,
        row.mode,
        row.planStub,
        row.planStubMatch,
      ]);

    expect(stored).toHaveLength(2);
    expect(stored[1]).toBe(stored[0]);
    expect(fields).toEqual([
      ['s-opt', 'OPT-407', 'local', null, 'none'],
      ['s-q19', null, 'local', 'q19-loop-economics', 'exact'],
      ['s-stamped', null, 'local', 'q21-alt-target', 'stamped'],
    ]);
  });
});

/**
 * Each config a run can find, and the file each half should land in
 * under it: the label, the config text or null for no file, then the
 * session file and the commit file.
 */
const CONFIGURED: readonly (readonly [string, string | null, string, string])[] = [
  ['no config', null, 'effort.sqlite', 'effort.sqlite'],
  ['store: sqlite', 'store: sqlite\n', 'effort.sqlite', 'effort.sqlite'],
  ['store: ndjson', 'store: ndjson\n', 'sessions.ndjson', 'commits.ndjson'],
];

describe.each(CONFIGURED)('a run finding %s', (
  _label,
  config,
  sessionsFile,
  commitsFile,
) => {
  /** A tree carrying this case's config, when it has one. */
  function configuredTree(): Tree {
    const tree = makeTree(['s1']);
    if (config !== null) writeConfig(tree.root, config);
    return tree;
  }

  it('lands both halves in the backend the config selects', async () => {
    const tree = configuredTree();
    const commits = plantedCommits([commitRow('aaa')]);

    const result = await collectEffort(optionsFor(tree, commits));
    // The skill half writes `skill_invocations`, a SQLite-only table, so
    // `effort.sqlite` is there under every backend: the planted log carries
    // no `version`, so its session is stored as an unknown count.
    const files = [...new Set([sessionsFile, commitsFile, 'effort.sqlite'])].sort();

    expect(result.sessions?.appended).toBe(1);
    expect(result.commits?.appended).toBe(1);
    expect(result.sessions?.storePath)
      .toBe(join(storeDir(tree.root), sessionsFile));
    expect(result.commits?.storePath)
      .toBe(join(storeDir(tree.root), commitsFile));
    expect(readdirSync(storeDir(tree.root)).sort()).toEqual(files);
  });

  it('skips on a second run what the first run stored', async () => {
    const tree = configuredTree();
    const commits = plantedCommits([commitRow('aaa')]);
    await collectEffort(optionsFor(tree, commits));

    const second = await collectEffort(optionsFor(tree, commits));

    expect(second.sessions?.alreadyCollected).toBe(1);
    expect(second.sessions?.appended).toBe(0);
    expect(second.sessions?.skippedOnAppend).toBe(0);
    expect(second.commits?.alreadyCollected).toBe(1);
    expect(second.commits?.appended).toBe(0);
  });
});

describe('the store a run goes through', () => {
  it('serves both halves their keys and their appends', async () => {
    const tree = makeTree(['s1', 's2']);
    const commits = plantedCommits([commitRow('aaa')]);
    const recorded = recordingStore(openNdjsonStore(tree.root));

    await collectEffort({ ...optionsFor(tree, commits), store: recorded.store });

    expect(recorded.calls).toEqual([
      'keys sessions',
      'append sessions 2',
      'keys commits',
      'append commits 1',
    ]);
  });

  it('skips by the keys it reads, before the append sees a row', async () => {
    const tree = makeTree(['s1', 's2']);
    const commits = plantedCommits([commitRow('aaa')]);
    const inner = openSqliteStore(tree.root);
    await collectEffort({ ...optionsFor(tree, commits), store: inner });
    const recorded = recordingStore(inner);

    await collectEffort({ ...optionsFor(tree, commits), store: recorded.store });

    expect(recorded.calls).toEqual([
      'keys sessions',
      'append sessions 0',
      'keys commits',
      'append commits 0',
    ]);
  });

  it('never reads the config when a store and a plans directory are passed', async () => {
    // The config names a store no backend opens, so a run that read it
    // at all would refuse; the run below writes NDJSON instead.
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: postgres\n');
    const commits = plantedCommits([commitRow('aaa')]);

    const result = await collectEffort({
      ...optionsFor(tree, commits),
      store: openNdjsonStore(tree.root),
    });

    expect(result.sessions?.appended).toBe(1);
    expect(readdirSync(storeDir(tree.root)).sort())
      .toEqual(['commits.ndjson', 'effort.sqlite', 'sessions.ndjson']);
  });

  it('reads the config for plan.dir when a store is passed without a plans directory', async () => {
    // The control of the case above: the same unusable config, the same
    // store passed, and only the plans directory left out.
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: postgres\n');
    const commits = plantedCommits([commitRow('aaa')]);

    const refusal = await collectEffort({
      home: makeScratch(),
      repoRoot: tree.root,
      logDir: tree.logDir,
      readCommits: commits.read,
      log: () => undefined,
      store: openNdjsonStore(tree.root),
    }).then(() => null, (error: unknown) => error);

    expect(refusal).toBeInstanceOf(ConfigError);
    expect(commits.calls).toEqual([]);
  });

  it('attributes by the roster in plan.dir when no plans directory is passed', async () => {
    // The tree's own roster names q19 alone. plan.dir names a directory
    // holding q19 and a second stub, so a count of two can only come from
    // the directory the config names.
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: ndjson\nplan:\n  dir: rosters\n');
    mkdirSync(join(tree.root, 'rosters'));
    for (const stub of ['q19-loop-economics', 'q21-alt-target']) {
      writeFileSync(join(tree.root, 'rosters', `PLAN-${stub}.md`), '# x\n');
    }

    const result = await collectEffort({
      home: makeScratch(),
      repoRoot: tree.root,
      logDir: tree.logDir,
      readCommits: plantedCommits([]).read,
      collectCommits: false,
      log: () => undefined,
    });

    expect(result.sessions?.planStubCount).toBe(2);
    expect(openNdjsonStore(tree.root).read('sessions')
      .map((row) => row.planStub)).toEqual(['q19-loop-economics']);
  });

  it('reads the roster in .rafa/plans and not the one in .plans when plan.dir is left at its default', async () => {
    // Deliberate custom-directory fixture: plants `.plans/` to verify it is ignored when `plan.dir` defaults to `.rafa/plans`.
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: ndjson\n');
    mkdirSync(join(tree.root, '.plans'));
    writeFileSync(join(tree.root, '.plans', 'PLAN-q19-loop-economics.md'), '# x\n');
    mkdirSync(join(tree.root, '.rafa', 'plans'));
    writeFileSync(join(tree.root, '.rafa', 'plans', 'PLAN-q21-alt-target.md'), '# x\n');

    const result = await collectEffort({
      home: makeScratch(),
      repoRoot: tree.root,
      logDir: tree.logDir,
      readCommits: plantedCommits([]).read,
      collectCommits: false,
      log: () => undefined,
    });

    expect(result.sessions?.planStubCount).toBe(1);
    expect(openNdjsonStore(tree.root).read('sessions')
      .map((row) => row.planStub)).toEqual([null]);
  });

  it('refuses a config it cannot run on before reading anything', async () => {
    // The log directory is missing too. A run that reached the session
    // half first would reject on that instead of on the config.
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: postgres\n');
    const commits = plantedCommits([commitRow('aaa')]);

    const refusal = await collectEffort({
      ...optionsFor(tree, commits),
      logDir: join(tree.root, 'no-such-directory'),
    }).then(() => null, (error: unknown) => error);

    expect(refusal).toBeInstanceOf(ConfigError);
    expect(commits.calls).toEqual([]);
    expect(existsSync(storeDir(tree.root))).toBe(false);
  });

  it('warns once, through the log sink, about an unknown key', async () => {
    const tree = makeTree(['s1']);
    writeConfig(tree.root, 'store: ndjson\nnonesuch: linear\n');
    const commits = plantedCommits([commitRow('aaa')]);
    const lines: string[] = [];

    const result = await collectEffort({
      ...optionsFor(tree, commits),
      log: (line) => lines.push(line),
    });

    expect(lines.filter((line) => line.includes('"nonesuch"'))).toHaveLength(1);
    expect(result.commits?.appended).toBe(1);
  });
});

describe('formatCollectSummary', () => {
  it('names both halves when both ran', async () => {
    const tree = makeTree(['s1']);
    const commits = plantedCommits([commitRow('aaa')]);
    const result = await collectEffort({
      home: makeScratch(),
      repoRoot: tree.root,
      logDir: tree.logDir,
      plansDir: tree.plansDir,
      readCommits: commits.read,
      log: () => undefined,
    });

    const lines = formatCollectSummary(result).join('\n');

    expect(lines).toContain('sessions');
    expect(lines).toContain('commits');
    expect(lines).toContain('+1 rows');
  });

  it('says which half was switched off', () => {
    const lines = formatCollectSummary({
      repoRoot: '/repo',
      sessions: null,
      commits: null,
      skills: null,
    });

    expect(lines.join('\n')).toContain('--no-sessions');
    expect(lines.join('\n')).toContain('--no-git');
    expect(lines.at(-1)).toBe('  skills    skipped (--no-sessions)');
  });
});

/** The worktree directory the config defaults to, spelled here and not imported. */
const DEFAULT_WORKTREE_DIR = join('.rafa', 'worktrees');

/** A planted HOME with a project's main and worktree folders. */
interface WorktreeHome {
  home: string;
  root: string;
  plansDir: string;
  /** The main checkout's folder. */
  mainDir: string;
  /** The worktree path each worktree folder's sessions ran in. */
  worktrees: { a: string; b: string };
}

/**
 * A HOME whose projects root holds the main checkout's folder (`s-main`
 * and `shared`), the folders of worktrees `a` (`s-a` and `shared` again)
 * and `b` (`s-b`) under `worktreeDir`, and the folder of a project at
 * `<root>-other` (`s-other`).
 */
function plantWorktreeHome(worktreeDir: string = DEFAULT_WORKTREE_DIR): WorktreeHome {
  const root = makeScratch();
  const home = makeScratch();
  const plansDir = join(root, 'plans');
  mkdirSync(plansDir);
  const worktrees = { a: join(root, worktreeDir, 'a'), b: join(root, worktreeDir, 'b') };
  const mainDir = sessionLogDir(root, home);
  const folderOf = (path: string): string => {
    const dir = sessionLogDir(path, home);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  mkdirSync(mainDir, { recursive: true });
  taskLog(mainDir, 's-main', 'feat/q19-loop-economics');
  taskLog(mainDir, 'shared', 'feat/q19-loop-economics');
  taskLog(folderOf(worktrees.a), 's-a', 'feat/q19-loop-economics');
  taskLog(folderOf(worktrees.a), 'shared', 'feat/q19-loop-economics');
  taskLog(folderOf(worktrees.b), 's-b', 'feat/q19-loop-economics');
  taskLog(folderOf(`${root}-other`), 's-other', 'feat/q19-loop-economics');
  return { home, root, plansDir, mainDir, worktrees };
}

/** Each stored session's id and worktree, by id. */
function worktreeById(store: EffortStore): [string, string | null][] {
  return store.read('sessions')
    .map((row): [string, string | null] => [row.sessionId, row.worktree])
    .sort(([a], [b]) => a.localeCompare(b));
}

describe('collectSessionRow and the worktree', () => {
  it('records the worktree the candidate was listed under', async () => {
    const dir = makeScratch();
    taskLog(dir, 'sess-w', 'feat/x');
    const entry = listSessionLogs(dir, '/srv/repo/.rafa/worktrees/w')[0];
    if (entry === undefined) throw new Error('no candidate');

    expect((await collectSessionRow(entry, [])).worktree).toBe('/srv/repo/.rafa/worktrees/w');
  });

  it('records null for a candidate that names none', async () => {
    const dir = makeScratch();
    const path = taskLog(dir, 'sess-n', 'feat/x');

    const row = await collectSessionRow({ path, sessionId: 'sess-n', sizeBytes: 1, modifiedAtMs: 1 }, []);

    expect(row.worktree).toBeNull();
  });
});

describe.each(BACKENDS)('collecting the worktree folders through the %s store', (_name, open) => {
  /** A quiet run over a planted HOME with no `logDir`, through this backend. */
  function runOn(planted: WorktreeHome, store: EffortStore): CollectOptions {
    return {
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      store,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    };
  }

  it('reads the main folder and both worktree folders, storing the shared log once', async () => {
    const planted = plantWorktreeHome();
    const store = open(planted.root);

    const result = await collectEffort(runOn(planted, store));

    expect(result.sessions?.logDirs).toEqual([
      planted.mainDir,
      sessionLogDir(planted.worktrees.a, planted.home),
      sessionLogDir(planted.worktrees.b, planted.home),
    ]);
    expect(result.sessions?.logDir).toBe(planted.mainDir);
    expect(result.sessions?.duplicates).toBe(1);
    expect(result.sessions?.candidates).toBe(4);
    expect(result.sessions?.appended).toBe(4);
    expect(worktreeById(store)).toEqual([
      ['s-a', planted.worktrees.a],
      ['s-b', planted.worktrees.b],
      ['s-main', null],
      ['shared', null],
    ]);
  });

  it('appends nothing on a second run over the same folders', async () => {
    const planted = plantWorktreeHome();
    const store = open(planted.root);
    await collectEffort(runOn(planted, store));

    const second = await collectEffort(runOn(planted, store));

    expect(second.sessions?.alreadyCollected).toBe(4);
    expect(second.sessions?.appended).toBe(0);
    expect(store.read('sessions')).toHaveLength(4);
  });

  it('reads one folder alone under a logDir override, every row null in worktree', async () => {
    // The control of the case above: the same HOME, the main folder named.
    const planted = plantWorktreeHome();
    const store = open(planted.root);

    const result = await collectEffort({ ...runOn(planted, store), logDir: planted.mainDir });

    expect(result.sessions?.logDirs).toEqual([planted.mainDir]);
    expect(result.sessions?.duplicates).toBe(0);
    expect(worktreeById(store)).toEqual([['s-main', null], ['shared', null]]);
  });
});

describe('the worktree folders a run reads', () => {
  it('takes the worktree directory from loop.worktreeDir in the config', async () => {
    const planted = plantWorktreeHome('trees');
    writeConfig(planted.root, 'store: ndjson\nloop:\n  worktreeDir: trees\n');

    const result = await collectEffort({
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    expect(result.sessions?.logDirs).toHaveLength(3);
    expect(worktreeById(openNdjsonStore(planted.root)).map(([, worktree]) => worktree))
      .toEqual([planted.worktrees.a, planted.worktrees.b, null, null]);
  });

  it('reads no worktree folder under a directory the config does not name', async () => {
    // The control of the case above: the folders are planted under
    // `trees`, and the config leaves loop.worktreeDir at its default.
    const planted = plantWorktreeHome('trees');
    writeConfig(planted.root, 'store: ndjson\n');

    const result = await collectEffort({
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    expect(result.sessions?.logDirs).toEqual([planted.mainDir]);
    expect(projectLogDirName(planted.worktrees.a)).toContain('-trees-a');
  });

  it('hands the skill half under held every stored session of every folder, once', async () => {
    const planted = plantWorktreeHome();
    const store = openNdjsonStore(planted.root);
    const quiet = {
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      store,
      collectCommits: false,
      log: () => undefined,
    };
    await collectEffort({ ...quiet, skills: null });

    const held = await collectEffort({ ...quiet, collectSessions: false, skills: 'held' });

    expect(held.skills?.candidates).toBe(4);
  });

  it('prints how many folders it read and how many logs were held twice', async () => {
    const planted = plantWorktreeHome();

    const result = await collectEffort({
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      store: openNdjsonStore(planted.root),
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    expect(formatCollectSummary(result)).toContain('  sessions  3 folders, 2 worktrees, 1 log held twice');
    expect(formatCollectSummary({ ...result, sessions: result.sessions && { ...result.sessions, logDirs: ['/one'], duplicates: 0 } }))
      .toContain('  sessions  1 folder, 0 worktrees, 0 logs held twice');
  });
});

describe.each(BACKENDS)('the stored filePath through the %s store', (_name, open) => {
  it('stores each log under the fixture HOME as its folder and file, no leading slash', async () => {
    const planted = plantWorktreeHome();
    const store = open(planted.root);

    await collectEffort({
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      store,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    const byId = new Map(store.read('sessions').map((row) => [row.sessionId, row.filePath]));
    expect(byId.size).toBe(4);
    expect(byId.get('s-main')).toBe(`${projectLogDirName(planted.root)}/s-main.jsonl`);
    expect(byId.get('s-a')).toBe(`${projectLogDirName(planted.worktrees.a)}/s-a.jsonl`);
    expect([...byId.values()].filter((path) => path.startsWith('/'))).toEqual([]);
  });

  it('keeps the absolute path of a log read under a logDir override outside the projects root', async () => {
    // The control of the case above: the same HOME, a folder outside it.
    const planted = plantWorktreeHome();
    const store = open(planted.root);
    const outside = makeScratch();
    const path = taskLog(outside, 's-outside', 'feat/q19-loop-economics');

    await collectEffort({
      home: planted.home,
      repoRoot: planted.root,
      plansDir: planted.plansDir,
      logDir: outside,
      store,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    expect(store.read('sessions').map((row) => row.filePath)).toEqual([path]);
  });
});

describe('collectSessionRow and the home', () => {
  it('stores the relative form under the home it is passed', async () => {
    const planted = plantWorktreeHome();
    const entry = listSessionLogs(planted.mainDir).find((found) => found.sessionId === 's-main');
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, [], planted.home);

    expect(row.filePath).toBe(`${projectLogDirName(planted.root)}/s-main.jsonl`);
  });

  it('keeps the absolute path under a home the log is not beneath', async () => {
    // The control of the case above: the same log, another home.
    const planted = plantWorktreeHome();
    const entry = listSessionLogs(planted.mainDir).find((found) => found.sessionId === 's-main');
    if (entry === undefined) throw new Error('no candidate');

    const row = await collectSessionRow(entry, [], makeScratch());

    expect(row.filePath).toBe(entry.path);
  });
});

/** What one run of the command printed, and how it exited. */
interface CommandRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * A scratch git repository holding one empty commit and a config. The
 * `-c` settings keep this machine's own git config (a signing key, a
 * hook directory) out of a commit nothing here inspects.
 */
function makeRepo(config: string): string {
  const root = makeScratch();
  const git = (...args: string[]): void => {
    const run = Bun.spawnSync([
      'git',
      '-c',
      'user.name=rafa',
      '-c',
      'user.email=rafa@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ], { cwd: root });
    if (run.exitCode !== 0) {
      throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
    }
  };
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '--no-verify', '-m', 'init');
  writeConfig(root, config);
  return root;
}

/** Runs `effort collect` inside a repository, as the dispatcher would, under `home`, an empty one when left out. */
function runCollect(root: string, args: readonly string[], home: string = makeScratch()): CommandRun {
  const run = Bun.spawnSync(
    [process.execPath, RAFA_ENTRY, 'effort', 'collect', ...args],
    { cwd: root, env: { TMPDIR: tmpdir(), ...process.env, ...scratchHomeEnv(home) } },
  );
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

describe('the collect command', () => {
  it('collects into the store the config selects', () => {
    const root = makeRepo('store: ndjson\n');

    const run = runCollect(root, ['--no-sessions']);

    expectExit(run, 0, { root });
    expect(run.stdout).toContain('+1 rows');
    // The device rows go to the SQLite file whatever `store` selects, and no commit does.
    expect(readdirSync(storeDir(root)).sort()).toEqual(['commits.ndjson', 'effort.sqlite', 'effort.sqlite.generation']);
    expect(openSqliteStore(root).read('commits')).toEqual([]);
  });

  it('prints a config it cannot run on as a refusal', () => {
    const root = makeRepo('store: postgres\n');

    const run = runCollect(root, ['--no-sessions']);

    expectExit(run, 1, { root });
    expect(run.stderr.trimEnd().split('\n')).toEqual([
      expect.stringMatching(/^rafa effort collect: .*store is "postgres"/),
    ]);
    expect(run.stdout).toBe('');
    expect(existsSync(storeDir(root))).toBe(false);
  });
});

/** The hub the planted lock requires, and the project's id on it. */
const HUB_ID = '11111111-0000-4000-8000-000000000001';
const HUB_PROJECT = 'a'.repeat(40);

/** Every path under `root` outside `.git`, without the notice state a text run of any command writes. */
function pathsUnder(root: string): readonly string[] {
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((path) => path !== '.git' && !path.startsWith('.git/') && path !== '.rafa/status-seen.json')
    .sort();
}

/** A repository whose lock requires {@link HUB_ID}, and a home with one uncollected session. */
function plantLocked(): { readonly root: string; readonly home: string } {
  const root = makeRepo('store: sqlite\n');
  writeLockSection(root, 'hub', { id: HUB_ID, project: HUB_PROJECT, adoption: 'required' });
  const home = makeScratch();
  const logs = sessionLogDir(root, home);
  mkdirSync(logs, { recursive: true });
  taskLog(logs, 's-waiting', 'feat/waiting');
  return { root, home };
}

describe('the collect command under a lock that requires a hub', () => {
  it('refuses with one line before a log is read or a store is made, and reads the waiting log once adopted', () => {
    const { root, home } = plantLocked();
    const before = pathsUnder(root);

    const refused = runCollect(root, ['--verbose'], home);

    expectExit(refused, 1, { root });
    expect(refused.stderr.trimEnd().split('\n')).toEqual([
      expect.stringMatching(/^rafa effort collect: rafa\.lock requires the hub .*rafa hub login .*rafa hub adopt$/),
    ]);
    expect(refused.stdout).toBe('');
    expect(pathsUnder(root)).toEqual(before);

    recordHubAdoption(sqliteStorePath(root), {
      hubId: HUB_ID,
      project: HUB_PROJECT,
      keyName: null,
      adoptedAt: new Date('2026-12-30T08:00:00.000Z'),
    });
    const adopted = runCollect(root, ['--verbose'], home);

    expectExit(adopted, 0, { root });
    expect(adopted.stdout).toContain('sessions: read s-waiting');
    expect(adopted.stdout).toContain('1 logs, 0 outside window, 0 already stored, 1 read, 0 failed, +1 rows');
  });

  it.each([
    ['the commit half alone', ['--no-sessions']],
    ['the stored skills alone', ['--no-git', '--no-sessions', '--skills']],
  ])('refuses %s too', (_name, args) => {
    const { root, home } = plantLocked();

    const run = runCollect(root, args, home);

    expectExit(run, 1, { root });
    expect(run.stderr).toContain('rafa hub adopt');
    expect(existsSync(storeDir(root))).toBe(false);
  });
});

/** The branch the planted session ran on, which `origin` never held. */
const GONE = 'feat/gone';

/** The tip the stubbed provider answers for {@link GONE}. */
const GONE_OID = 'a'.repeat(40);

/** What the stub in place of the provider's `listHeads` does when asked. */
type Heads = 'answers' | 'rejects' | 'left out';

/** The last argument {@link plantScript} hands `collect`, each stub printing one line when asked. */
const HEADS_ARGUMENT: Readonly<Record<Heads, string>> = {
  answers: `, async () => { console.log('provider asked'); return [{ headRefName: '${GONE}', headRefOid: '${GONE_OID}' }]; }`,
  rejects: ', async () => { console.log(\'provider asked\'); throw new Error(\'no network\'); }',
  'left out': '',
};

/** Writes the script that calls the command entry with `heads`, and answers its path. */
function plantScript(root: string, heads: Heads): string {
  const path = join(makeScratch(), 'collect.ts');
  writeFileSync(path, [
    `import ${JSON.stringify(fileURLToPath(new URL('../../preload.ts', import.meta.url)))};`,
    `import collect from ${JSON.stringify(fileURLToPath(import.meta.resolve('@open-tomato/rafa-effort/effort/collect')))};`,
    `const root = ${JSON.stringify(root)};`,
    `await collect(['--no-git'], root, root${HEADS_ARGUMENT[heads]});`,
    '',
  ].join('\n'));
  return path;
}

/** The YAML of a project under `effort.sync: service` whose hub module is not installed. */
const SERVICE_CONFIG = 'store: sqlite\neffort:\n  sync: service\nhub:\n  url: http://127.0.0.1:9\n';

/** A repository with a bare `origin` holding `main`, and a home with one uncollected session on {@link GONE}. */
function plantPushed(config: string): { readonly root: string; readonly home: string } {
  const root = makeRepo(config);
  const bare = join(makeScratch(), 'origin.git');
  for (const args of [
    ['init', '-q', '--bare', bare],
    ['remote', 'add', 'origin', bare],
    ['-c', 'core.hooksPath=/dev/null', 'push', '-q', 'origin', 'HEAD:refs/heads/main'],
  ]) {
    const run = Bun.spawnSync(['git', ...args], { cwd: root });
    if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
  }
  const home = makeScratch();
  const logs = sessionLogDir(root, home);
  mkdirSync(logs, { recursive: true });
  taskLog(logs, 's-gone', GONE);
  return { root, home };
}

/** Runs the command entry over a planted project with `heads` in place of the provider. */
function runEntry(project: { readonly root: string; readonly home: string }, heads: Heads): CommandRun {
  const run = Bun.spawnSync(
    [process.execPath, plantScript(project.root, heads)],
    { cwd: project.root, env: { TMPDIR: tmpdir(), ...process.env, ...scratchHomeEnv(project.home) } },
  );
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Each ref `public_refs` holds under `root`, with its source. */
function publicRefs(root: string): readonly string[] {
  return withSqliteStore(sqliteStorePath(root), 'read', false, (db) => db
    .query<{ ref: string; source: string }, []>('SELECT ref, source FROM public_refs ORDER BY ref')
    .all()
    .map(({ ref, source }) => `${ref} ${source}`));
}

describe('the refs the collect command records', () => {
  it('asks the provider about a session this very run stored, after the summary and before the hub contact', () => {
    const project = plantPushed(SERVICE_CONFIG);

    const run = runEntry(project, 'rejects');

    expectExit(run, 0, { root: project.root });
    const lines = run.stdout.trimEnd().split('\n');
    expect(lines[0]).toBe(`effort collect: ${project.root}`);
    // Straight after the summary's six lines and the new device's notice,
    // then its one warning, then the contact naming the module it lacks.
    expect(lines[6]).toStartWith('device name: ');
    expect(lines.indexOf('provider asked')).toBe(7);
    expect(lines.lastIndexOf('provider asked')).toBe(7);
    expect(lines[8]).toContain('the pull requests\' heads could not be read (no network)');
    expect(lines.filter((line) => line.includes('could not be read'))).toHaveLength(1);
    expect(lines[9]).toContain('effort.sync');
    expect(publicRefs(project.root)).toEqual(['main origin']);
  });

  it('records the head the provider answers beside the branches of origin', () => {
    const project = plantPushed(SERVICE_CONFIG);

    const run = runEntry(project, 'answers');

    expectExit(run, 0, { root: project.root });
    expect(run.stdout).not.toContain('could not be read');
    expect(publicRefs(project.root)).toEqual([`${GONE} provider`, 'main origin']);
  });

  it('records the branches of origin alone, and warns of nothing, with no provider handed in', () => {
    const project = plantPushed(SERVICE_CONFIG);

    const run = runEntry(project, 'left out');

    expectExit(run, 0, { root: project.root });
    expect(run.stdout).not.toContain('could not be read');
    expect(publicRefs(project.root)).toEqual(['main origin']);
  });

  it('records the branches of origin under local, asking nobody and adding no line but the new device\'s notice', () => {
    const project = plantPushed('store: sqlite\n');

    const run = runEntry(project, 'answers');

    expectExit(run, 0, { root: project.root });
    expect(run.stderr).toBe('');
    expect(run.stdout.trimEnd().split('\n')
      .slice(1)
      .map((line) => line.trim().split(' ')[0])).toEqual(['sessions', 'sessions', 'sessions', 'commits', 'skills', 'device']);
    expect(publicRefs(project.root)).toEqual(['main origin']);
  });
});

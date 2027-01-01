/**
 * `./status.ts` dispatched in-process over a planted project: the text
 * lines written at the level `renderStatus` names, the JSON data of the
 * terminal result, and the three exit codes.
 *
 * The sections are a literal handed in through the `read` seam, so a
 * case names which were read; reading them is `src/status/sections.ts`'s
 * and wording them `src/status/render.ts`'s, each with suites of their
 * own. One case runs the default seam, the real reader, over a planted
 * project that is no git repository and has no `origin`, so no `gh` is
 * spawned and nothing waits on the network.
 *
 * ## The controls
 *
 * - The refused config sits beside a config that is read, over the same
 *   seam: the refusal is exit 1 with the reader never called, and the
 *   read config is exit 0 with it called once. So the exit 1 is the
 *   config's, and not a command that always refused.
 * - The case with every section unread exits 0 beside the case with
 *   every section read, which also exits 0 and writes no `warn` line:
 *   so the six `warn` lines are the sections', and a section not read
 *   is proved not to be a failure.
 * - The hub line cases run the real contact over the real `service`
 *   strategy against the stand-in hub, handed in through the `pull`
 *   seam; the offline and missing-token lines sit beside the reachable
 *   hub's line, and `effort.sync: local` runs the default seam, which
 *   contacts nothing.
 * - The adoption cases plant a real `rafa.lock` and a real store in the
 *   checkout, under one hub that answers its id, so the three states
 *   differ by those two files alone.
 * - The positional word exits 2 with the reader never called, beside
 *   the same line without the word, which reads.
 */
import type { StatusCommandSeams } from './status.js';
import type { StandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import type { StatusInput, StatusSections } from '../status/sections.js';
import type { CapturedRun, PlantedProject } from '../tests/cli-capture.js';
import type { Sync } from '@open-tomato/rafa/ports';
import type { HubStatusReading, PullBeforeReadInput } from '@open-tomato/rafa-effort/effort/sync/contact';

import '../config-registry.js';

import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { createAdapterRegistry, PORT_VERSIONS } from '@open-tomato/rafa/core/adapters';
import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, writeLockSection } from '@open-tomato/rafa/project/lock';
import { recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { createHubContact } from '@open-tomato/rafa-effort/effort/sync/contact';

import { createServiceSync } from '../../packages/rafa-sync-service/src/sync.js';
import { startStandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import { renderStatus, statusData } from '../status/render.js';
import { dispatchInProject, eventsOf, plantProject } from '../tests/cli-capture.js';

import statusCommand, { createStatusCommand, STATUS_ARGUMENT_EXIT, STATUS_USAGE } from './status.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-status-command-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let planted = 0;

/** A fresh project under this file's directory, its config `text` when a case names one. */
function plant(text?: string): PlantedProject {
  planted += 1;
  const scope = realpathSync(mkdtempSync(join(tempBase, `case-${String(planted)}-`)));
  return text === undefined
    ? plantProject(scope)
    : plantProject(scope, text);
}

/** Every section read, with one blocked task under the loops line. */
const ALL_READ: StatusSections = {
  branch: {
    read: true,
    branch: 'feat/rafa-101-rafa-status',
    plan: {
      stub: 'rafa-101-rafa-status',
      plan: '/project/.rafa/plans/PLAN-rafa-101-rafa-status.md',
      tracker: '/project/.rafa/plans/PLAN_TRACKER-rafa-101-rafa-status.md',
      tasks: { total: 3, done: 1, blocked: 1, open: 1 },
      issues: 0,
    },
    notes: [],
  },
  loops: {
    read: true,
    live: [],
    blocked: [{
      session: {
        sessionId: 'session-0090',
        planStub: 'rafa-101-rafa-status',
        plan: '.rafa/plans/PLAN-rafa-101-rafa-status.md',
        branch: 'feat/rafa-101-rafa-status',
        pid: 4242,
        startedAt: '2026-09-24T10:00:00.000Z',
        state: 'stopped',
        task: null,
      },
      checklist: '/project/.rafa/plans/PLAN_TRACKER-rafa-101-rafa-status.md',
      tasks: [{ line: 12, text: 'Add the spawned test', blocker: 'gh never answers' }],
    }],
  },
  pull: { read: true, pull: null, notes: [] },
  board: { read: true, roadmap: 31, next: null, passed: 4, blockedIssues: 0, notes: [] },
  claims: { read: true, claims: [], notes: [] },
  housekeeping: {
    read: true,
    counts: { merged: 1, stale: 0, notPushed: 0, worktrees: 0 },
    idleWorktrees: 0,
    notes: [],
  },
};

/** Every section not read, each naming why. */
const NONE_READ: StatusSections = {
  branch: { read: false, problem: 'fatal: not a git repository' },
  loops: { read: false, problem: 'a session record cannot be read' },
  pull: { read: false, problem: 'the pull request was not read within the 5000ms network deadline' },
  board: { read: false, problem: 'the board was not read within the 5000ms network deadline' },
  claims: { read: false, problem: 'the origin branches could not be listed: fatal: not a git repository' },
  housekeeping: { read: false, problem: 'fatal: not a git repository' },
};

/** What a case's `read` and `pull` seams were handed, once per call, and the order they ran in. */
interface Reads {
  readonly inputs: StatusInput[];
  readonly pulls: PullBeforeReadInput[];
  readonly order: string[];
}

/** The line a case's `pull` seam writes, as a hub that cannot be reached has the helper write it. */
const PULL_LINE = 'effort sync: the hub is unreachable (seam); this command used the local store';

/**
 * Dispatches `words` over the command reading `sections` through its
 * seam, in `project`, its pull seam writing `pullLine` when one is named.
 */
async function run(
  words: readonly string[],
  sections: StatusSections,
  project: PlantedProject = plant(),
  pullLine: string | null = null,
): Promise<CapturedRun & { readonly reads: Reads }> {
  const reads: Reads = { inputs: [], pulls: [], order: [] };
  const seams: StatusCommandSeams = {
    read: (input) => {
      reads.inputs.push(input);
      reads.order.push('read');
      return Promise.resolve(sections);
    },
    pull: (input) => {
      reads.pulls.push(input);
      reads.order.push('pull');
      if (pullLine !== null) input.warn(pullLine);
      return Promise.resolve(null);
    },
  };
  const outcome = await dispatchInProject(['status', ...words], [], [createStatusCommand(seams)], project);
  return { ...outcome, reads };
}

/** A captured stream's lines, the empty last one left out. */
function lines(text: string): readonly string[] {
  return text.split('\n').filter((line) => line !== '');
}

/** The lines text mode writes for `sections`, `warn` ones carrying the output's prefix. */
function written(sections: StatusSections): readonly string[] {
  return renderStatus(sections).map((line) => line.level === 'warn'
    ? `warn: ${line.text}`
    : line.text);
}

describe('rafa status in text mode', () => {
  it('writes each line renderStatus answers, in order, at info, exiting 0 with no warn line', async () => {
    const outcome = await run([], ALL_READ);

    expect(outcome.exitCode).toBe(0);
    expect(lines(outcome.stdout)).toEqual(written(ALL_READ));
    expect(outcome.stdout).not.toContain('warn:');
    expect(outcome.stdout).toContain('  blocked: plan `rafa-101-rafa-status` line 12: Add the spawned test (gh never answers)\n');
    expect(outcome.stderr).toBe('');
  });

  it('writes a section not read as one warn line and still exits 0, every section unread', async () => {
    const outcome = await run([], NONE_READ);

    expect(outcome.exitCode).toBe(0);
    expect(lines(outcome.stdout)).toEqual(written(NONE_READ));
    expect(lines(outcome.stdout).filter((line) => line.startsWith('warn: '))).toHaveLength(6);
  });

  it('writes the sections read at info beside the one not read at warn', async () => {
    const outcome = await run([], { ...ALL_READ, pull: NONE_READ.pull });

    expect(outcome.exitCode).toBe(0);
    expect(lines(outcome.stdout).filter((line) => line.startsWith('warn: '))).toEqual([
      'warn: Pull request: not read: the pull request was not read within the 5000ms network deadline',
    ]);
    expect(lines(outcome.stdout)).toContain('Board: roadmap #31 has no line left; 0 issues labelled spec:blocked');
  });
});

describe('rafa status --output=json', () => {
  it('gives statusData as the data of an ok result, and writes no section line', async () => {
    const outcome = await run(['--output=json'], { ...ALL_READ, board: NONE_READ.board });

    expect(outcome.exitCode).toBe(0);
    const events = eventsOf(outcome.stdout);
    const result = events.find((event) => event.type === 'result');
    expect(result).toMatchObject({ type: 'result', ok: true, data: { ...statusData({ ...ALL_READ, board: NONE_READ.board }), adoption: { read: true, state: 'no-lock' } } });
    expect(outcome.stdout).not.toContain('Housekeeping: ');
    expect(events.filter((event) => event.type === 'log')).toEqual([]);
  });
});

describe('what rafa status reads', () => {
  it('hands the reader the project root, the home and the config the project resolves', async () => {
    const project = plant('pr:\n  base: trunk\n');

    const outcome = await run([], ALL_READ, project);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.reads.inputs).toHaveLength(1);
    expect(outcome.reads.inputs[0]?.root).toBe(project.root);
    expect(outcome.reads.inputs[0]?.home).toBe(project.home);
    expect(outcome.reads.inputs[0]?.config.prBase).toBe('trunk');
  });

  it('pulls once under the project root and the home before it reads, its line a warn above the sections', async () => {
    const project = plant();

    const outcome = await run([], ALL_READ, project, PULL_LINE);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.reads.order).toEqual(['pull', 'read']);
    expect(outcome.reads.pulls.map((pull) => pull.roots)).toEqual([{ root: project.root, stateRoot: project.root, home: project.home }]);
    expect(lines(outcome.stdout + outcome.stderr)).toEqual([`warn: ${PULL_LINE}`, ...written(ALL_READ)]);
  });
});

describe('the exit codes of rafa status', () => {
  it('exits 1 for a config that cannot be used, reading nothing, beside a config it reads', async () => {
    const refused = await run([], ALL_READ, plant('store: nonesuch\n'));
    const read = await run([], ALL_READ, plant('store: sqlite\n'));

    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain('rafa status: the config cannot be used:');
    expect(refused.stderr).toContain('store is "nonesuch"');
    expect(refused.reads.inputs).toEqual([]);
    expect(refused.reads.pulls).toEqual([]);
    expect(read.exitCode).toBe(0);
    expect(read.reads.inputs).toHaveLength(1);
    expect(read.reads.pulls).toHaveLength(1);
  });

  it('exits 2 for a positional word, reading nothing and naming the usage, beside the line without it', async () => {
    const refused = await run(['now'], ALL_READ);
    const read = await run([], ALL_READ);

    expect(STATUS_ARGUMENT_EXIT).toBe(2);
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain('expected no argument, got 1: now');
    expect(refused.stderr).toContain(`Usage: ${STATUS_USAGE}`);
    expect(refused.reads.inputs).toEqual([]);
    expect(refused.reads.pulls).toEqual([]);
    expect(read.exitCode).toBe(0);
  });

  it('exits 0 over the real reader in a project that is no git repository, the branch a warn line', async () => {
    const project = plant();

    const outcome = await dispatchInProject(['status'], [], [statusCommand], project);

    expect(outcome.exitCode).toBe(0);
    // Git adds a continuation line to its own error on some hosts; that
    // line is git's, not a line rafa writes, so it is left out.
    const written = lines(outcome.stdout).filter((line) => !line.startsWith('Stopping at filesystem boundary'));
    expect(written).toHaveLength(6);
    expect(written[0]).toStartWith('warn: Branch: not read: ');
    expect(written[1]).toBe('Loops: 0 running, 0 tasks blocked');
    expect(written[2]).toStartWith('warn: Pull request: not read: ');
    expect(written[3]).toStartWith('warn: Board: not read: ');
    expect(written[4]).toStartWith('warn: Claims: not read: the origin branches could not be listed: ');
    expect(written[5]).toStartWith('warn: Housekeeping: not read: ');
  });
});

describe('the status declaration', () => {
  it('is top-level, spends nothing, runs inside a project and declares no argument and no flag', () => {
    expect([statusCommand.subject, statusCommand.action]).toEqual(['status', 'status']);
    expect(statusCommand.spends).toBeUndefined();
    expect(statusCommand.needsProject).toBeUndefined();
    expect(statusCommand.args).toEqual([]);
    expect(statusCommand.flags).toEqual([]);
    expect(statusCommand.outputs).toEqual(['text', 'json']);
  });
});

const TOKEN_SECRET = 'hub-token';

let hubs: StandInHub[] = [];

afterEach(async () => {
  await Promise.all(hubs.map((started) => started.stop()));
  hubs = [];
});

/** A stand-in hub, stopped after the case. */
function hub(): StandInHub {
  const started = startStandInHub();
  hubs = [...hubs, started];
  return started;
}

/**
 * A `pull` seam over the real contact and the real `service` strategy for
 * `over`, naming `project`; `token` is what its secret reader answers.
 */
function serviceSeam(over: StandInHub, project: string, token: string | null): (input: PullBeforeReadInput) => Promise<HubStatusReading | null> {
  return async (input) => {
    const create = ({ repoRoot }: { readonly repoRoot: string }): Sync => createServiceSync({
      repoRoot,
      backend: 'sqlite',
      hub: { url: over.url, tokenSecret: TOKEN_SECRET, timeoutMs: 2000, project, syncRefs: 'all' },
      readSecret: () => Promise.resolve(token),
    });
    const adapters = createAdapterRegistry([{ port: 'sync', kind: 'service', portVersion: PORT_VERSIONS.sync, create }]);
    const text = `effort:\n  sync: service\nhub:\n  url: ${over.url}\n`;
    const resolved = resolveConfig({ cli: {}, file: parseConfigText(text, join(input.roots.root, '.rafa', 'config.yaml')), user: null });
    return createHubContact(
      { root: input.roots.root, home: input.roots.home, resolved, warn: input.warn },
      { modules: { adapters, manifest: { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS } } },
    ).status();
  };
}

/** Dispatches `rafa status` with `pull` as its pull seam and a read seam answering ALL_READ. */
async function statusWith(
  pull: StatusCommandSeams['pull'],
  project: PlantedProject = plant(),
  words: readonly string[] = [],
): Promise<CapturedRun> {
  const seams: StatusCommandSeams = { read: () => Promise.resolve(ALL_READ), pull };
  return dispatchInProject(['status', ...words], [], [createStatusCommand(seams)], project);
}

/** The lines a captured run wrote about the hub: the hub line and every contact line. */
function hubLines(outcome: CapturedRun): readonly string[] {
  return lines(outcome.stdout + outcome.stderr).filter((line) => line.includes('hub') && !line.includes('Board:'));
}

describe('the hub line of rafa status', () => {
  it('prints the hub line after the pull seam and before the sections, exiting 0', async () => {
    const over = hub();
    over.setProjects([{ id: 'alpha', name: 'Alpha' }]);

    const outcome = await statusWith(serviceSeam(over, 'alpha', 'ghp_token'));

    expect(outcome.exitCode).toBe(0);
    const all = lines(outcome.stdout);
    expect(all[0]).toMatch(/^hub: reachable, contract \d+, project Alpha; pulled 0 rows; no lock$/u);
    expect(all.slice(1)).toEqual([...written(ALL_READ)]);
  });

  it('prints one offline line, no hub line and the sections, exiting 0, beside the reachable hub', async () => {
    const over = hub();
    await over.stop();

    const outcome = await statusWith(serviceSeam(over, 'alpha', 'ghp_token'));

    expect(outcome.exitCode).toBe(0);
    const about = hubLines(outcome);
    expect(about).toHaveLength(1);
    expect(about[0]).toContain('is unreachable');
    expect(outcome.stdout).not.toContain('hub: reachable');
    expect(lines(outcome.stdout + outcome.stderr)).toHaveLength(1 + written(ALL_READ).length);
  });

  it('prints one line for a missing token, no hub line, exiting 0', async () => {
    const over = hub();

    const outcome = await statusWith(serviceSeam(over, 'alpha', null));

    expect(outcome.exitCode).toBe(0);
    const about = hubLines(outcome);
    expect(about).toHaveLength(1);
    expect(about[0]).toContain('failed');
    expect(about[0]).toContain(TOKEN_SECRET);
    expect(outcome.stdout).not.toContain('hub: reachable');
    expect(over.requests).toEqual([]);
  });

  it('names this port\'s project when the hub serves two', async () => {
    const over = hub();
    over.setProjects([{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }]);

    const outcome = await statusWith(serviceSeam(over, 'beta', 'ghp_token'));

    expect(outcome.exitCode).toBe(0);
    expect(hubLines(outcome)).toEqual([expect.stringContaining('project Beta;')]);
    expect(outcome.stdout).not.toContain('Alpha');
    expect(over.projectQueries.every((query) => query === 'beta')).toBe(true);
  });

  it('prints no hub line under effort.sync: local, which contacts nothing, the default seam', async () => {
    const project = plant('effort:\n  sync: local\n');
    const seams: StatusCommandSeams = { read: () => Promise.resolve(ALL_READ) };

    const outcome = await dispatchInProject(['status'], [], [createStatusCommand(seams)], project);

    expect(outcome.exitCode).toBe(0);
    expect([...lines(outcome.stdout + outcome.stderr)]).toEqual([...written(ALL_READ)]);
    expect([...hubLines(outcome)]).toEqual([]);
  });
});

const REQUIRED_HUB = '11111111-0000-4000-8000-000000000001';
const OTHER_HUB = '22222222-0000-4000-8000-000000000002';
const HUB_PROJECT = 'a'.repeat(40);

/** Runs git in `cwd` with no `GIT_*` variable of this process reaching it. */
function git(cwd: string, ...args: readonly string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const ran = Bun.spawnSync(['git', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...env, ...gitIdentityEnv() } });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr.toString()}`);
}

/**
 * A project whose lock requires {@link REQUIRED_HUB}, on a machine logged
 * in to it at `over`, its store joined to `joinedTo`, or to no hub for null.
 * It is a git repository, since a store outside one mints no origin and the
 * sync refuses it.
 */
function plantLocked(over: StandInHub, joinedTo: string | null): PlantedProject {
  const project = plant();
  git(project.root, 'init', '-q', '--initial-branch=main');
  git(project.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'root');
  writeLockSection(project.root, 'hub', { id: REQUIRED_HUB, project: HUB_PROJECT, adoption: 'required' });
  writeHubEntry(project.home, REQUIRED_HUB, { url: over.url, tokenSecret: TOKEN_SECRET, keyName: 'test-key' });
  const store = sqliteStorePath(project.root);
  withSqliteStore(store, 'write', true, () => undefined);
  if (joinedTo !== null) {
    recordHubAdoption(store, { hubId: joinedTo, project: HUB_PROJECT, keyName: null, adoptedAt: new Date('2026-12-30T08:00:00.000Z') });
  }
  return project;
}

/** A stand-in hub serving {@link HUB_PROJECT} under {@link REQUIRED_HUB}'s id. */
function requiredHub(): StandInHub {
  const over = hub();
  over.setProjects([{ id: HUB_PROJECT, name: 'Alpha' }]);
  over.setHubId(REQUIRED_HUB);
  return over;
}

/** A pull that answered with nothing to merge, as the contact gives it. */
const ANSWERED: HubStatusReading = {
  state: 'contacted',
  strategy: 'service',
  push: null,
  pull: { outcome: 'done', result: { status: 'nothing-to-sync' } },
  hub: { outcome: 'done', result: { contractVersion: 1, projectId: HUB_PROJECT, projectName: 'Alpha', pulled: 0, heldBack: 0 } },
};

/** What a json run's result carries under `adoption`. */
function adoptionData(outcome: CapturedRun): unknown {
  const result = eventsOf(outcome.stdout).find((event) => event.type === 'result');
  return (result as { readonly data?: { readonly adoption?: unknown } } | undefined)?.data?.adoption;
}

describe('the adoption state of rafa status', () => {
  const states = [
    {
      name: 'adopted, for a store joined to the hub the lock requires',
      project: (over: StandInHub) => plantLocked(over, REQUIRED_HUB),
      words: 'adopted',
      data: { read: true, state: 'adopted', hubId: REQUIRED_HUB },
    },
    {
      name: 'unadopted under a lock, for a store joined to no hub',
      project: (over: StandInHub) => plantLocked(over, null),
      words: 'unadopted under a lock',
      data: { read: true, state: 'unadopted', hubId: REQUIRED_HUB },
    },
    {
      name: 'unadopted under a lock, for a store joined to another hub',
      project: (over: StandInHub) => plantLocked(over, OTHER_HUB),
      words: 'unadopted under a lock',
      data: { read: true, state: 'unadopted', hubId: REQUIRED_HUB },
    },
    {
      name: 'no lock, for a checkout holding none',
      project: () => plant(),
      words: 'no lock',
      data: { read: true, state: 'no-lock' },
    },
  ];

  it.each(states)('ends the hub line on, and gives as data: $name', async ({ project: plantState, words, data }) => {
    const over = requiredHub();
    const project = plantState(over);
    const pull = serviceSeam(over, HUB_PROJECT, 'ghp_token');

    const text = await statusWith(pull, project);
    const json = await statusWith(pull, project, ['--output=json']);

    expect(text.exitCode).toBe(0);
    expect(hubLines(text)).toEqual([expect.stringMatching(new RegExp(`^hub: reachable, .*; pulled 0 rows; ${words}$`, 'u'))]);
    expect(json.exitCode).toBe(0);
    expect(adoptionData(json)).toEqual(data);
  });

  it('keeps the one line of an unreachable hub in text, and still gives the state as data', async () => {
    const over = requiredHub();
    const project = plantLocked(over, REQUIRED_HUB);
    const pull = serviceSeam(over, HUB_PROJECT, 'ghp_token');
    await over.stop();

    const text = await statusWith(pull, project);
    const json = await statusWith(pull, project, ['--output=json']);

    expect(text.exitCode).toBe(0);
    expect(hubLines(text)).toEqual([expect.stringContaining('is unreachable')]);
    expect(text.stdout).not.toContain('adopted');
    expect(lines(text.stdout + text.stderr)).toHaveLength(1 + written(ALL_READ).length);
    expect(json.exitCode).toBe(0);
    expect(adoptionData(json)).toEqual({ read: true, state: 'adopted', hubId: REQUIRED_HUB });
  });

  it('says why a lock was not read, on the hub line and as data, exiting 0 and making no store', async () => {
    const project = plant();
    writeFileSync(join(project.root, LOCK_FILE), 'not json');
    // The contact refuses such a lock itself, so its answer is a literal here.
    const pull = (): Promise<HubStatusReading> => Promise.resolve(ANSWERED);

    const text = await statusWith(pull, project);
    const json = await statusWith(pull, project, ['--output=json']);

    expect(text.exitCode).toBe(0);
    expect(hubLines(text)).toEqual([expect.stringMatching(/; pulled 0 rows; adoption not read: .*rafa\.lock/u)]);
    expect(json.exitCode).toBe(0);
    expect(adoptionData(json)).toEqual({ read: false, problem: expect.stringContaining(LOCK_FILE) });
    expect(existsSync(sqliteStorePath(project.root))).toBe(false);
  });
});

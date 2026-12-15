/**
 * Integration tests for `rafa issue list --label` (`list.ts`, with
 * `list-label.ts`): the flag dispatched through the CLI over the recorded
 * `gh` fake and over the `local` tracker, and under `--roadmap`.
 *
 * `--label` repeats and an issue must carry every label named. Each case
 * sits beside the same listing with no label, the control that the issues
 * it drops were there to drop. On the `github` fake the `gh issue list`
 * call the tracker sent is asserted in full, one `--label` per label, and
 * the `local` tracker, whose issue files hold no labels, reads each issue
 * as carrying its `type:` and `module:` labels. Under `--roadmap` the
 * labels narrow the rows the board read gave, with no label sent to `gh`.
 *
 * Negative cases come first. They hold a blank `--label` refused with
 * exit code 1 before any tracker is resolved, so no `gh` call is run.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { IssueDraft } from '@open-tomato/rafa/ports';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGithubTracker } from '@open-tomato/rafa-board/adapters/tracker/github';
import { createFakeGh } from '@open-tomato/rafa-board/adapters/tracker/github-fake';
import { createLocalTracker, localIssuesDir } from '@open-tomato/rafa-board/adapters/tracker/local';
import { createIssueListCommand } from '@open-tomato/rafa-board/commands/issue/list';

import { dispatchInProject, plantProject } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-issue-list-label-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const SUBJECTS = [{ name: 'issue', summary: 'issues' }];
const LOCAL_CONFIG = 'tracker:\n  default: local\n';
const GITHUB_CONFIG = 'tracker:\n  default: github\n  fallback: [local]\n';

/** A label no tracker here gives an issue by itself: the github fake has it set by hand. */
const CLAIMED = 'rafa:claimed';

/** The head of the `gh issue list` the github tracker sends from `find`. */
const LIST_HEAD = ['issue', 'list', '--state', 'all', '--json', 'number,url,labels', '--limit', '30'];

/** The draft of each issue filed: 1 a bug in cli, 2 a chore, 3 a bug in board. */
const DRAFTS: readonly IssueDraft[] = [
  { opt: 0, title: 'Timeouts in plan show', body: 'Seen twice.', type: 'bug', module: 'cli', priority: null, project: null, blockedBy: [] },
  { opt: 0, title: 'Document issue move', body: 'Say what github holds.', type: 'chore', module: 'cli', priority: null, project: null, blockedBy: [] },
  { opt: 0, title: 'Sync skips a column', body: 'On the board.', type: 'bug', module: 'board', priority: null, project: null, blockedBy: [] },
];

function plantCase(config: string): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')), config);
}

function run(words: readonly string[], project: PlantedProject, command = createIssueListCommand()) {
  return dispatchInProject(words, SUBJECTS, [command], project);
}

/** A `local` project holding the three issues. */
async function plantLocal(): Promise<PlantedProject> {
  const project = plantCase(LOCAL_CONFIG);
  const tracker = createLocalTracker({ issuesDir: localIssuesDir(project.root), fallbackReason: null });
  for (const draft of DRAFTS) await tracker.create(draft);
  return project;
}

/** The ids of the rows a text listing wrote, in order, whichever columns it has. */
function rowIds(stdout: string): readonly string[] {
  return stdout.split('\n')
    .map((line) => /^\s*(\d+)\s/u.exec(line)?.[1] ?? '')
    .filter((id) => id !== '');
}

/** The `gh` fake holding the three issues, the first two also labelled {@link CLAIMED}, and the project over it. */
async function plantGithub() {
  const fake = createFakeGh();
  const filed = createGithubTracker({ gh: fake.run });
  for (const draft of DRAFTS) await filed.create(draft);
  for (const number of ['1', '2']) fake.update(number, (issue) => ({ ...issue, labels: [...issue.labels, CLAIMED] }));
  return { fake, project: plantCase(GITHUB_CONFIG) };
}

/** The `gh issue list` calls `find` sent, in order. */
function findCalls(calls: readonly (readonly string[])[]): (readonly string[])[] {
  return calls.filter((call) => call[0] === 'issue' && call[1] === 'list' && call.includes('number,url,labels'));
}

describe('rafa issue list --label, refused', () => {
  it.each([
    [['--label='], '--label cannot be blank: --label=<value>'],
    [['--label=  '], '--label cannot be blank: --label=<value>'],
    [['--label=type:bug', '--label='], '--label cannot be blank: --label=<value>'],
  ] as const)('refuses %j with exit code 1 before running any gh', async (flags, problem) => {
    const { fake, project } = await plantGithub();
    const before = fake.calls().length;

    const refused = await run(['issue', 'list', ...flags], project, createIssueListCommand({ gh: fake.run }));

    expect(refused.exitCode).toBe(1);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toStartWith(`❌ ${problem}\nUsage: rafa issue list `);
    expect(fake.calls().length).toBe(before);
  });

  it('refuses a blank label on the local tracker, where the same line with a label lists', async () => {
    const project = await plantLocal();

    const refused = await run(['issue', 'list', '--label='], project);
    const taken = await run(['issue', 'list', '--label=type:bug'], project);

    expect([refused.exitCode, refused.stdout]).toEqual([1, '']);
    expect(refused.stderr).toContain('--label cannot be blank');
    expect([taken.exitCode, taken.stderr]).toEqual([0, '']);
  });
});

describe('rafa issue list --label on the github fake', () => {
  it('lists every issue and sends no --label for a line naming none', async () => {
    const { fake, project } = await plantGithub();

    const outcome = await run(['issue', 'list'], project, createIssueListCommand({ gh: fake.run }));

    expect(rowIds(outcome.stdout)).toEqual(['3', '2', '1']);
    expect(findCalls(fake.calls()).at(-1)).toEqual(LIST_HEAD);
  });

  it('sends one label as one --label and lists the issues carrying it', async () => {
    const { fake, project } = await plantGithub();

    const outcome = await run(['issue', 'list', `--label=${CLAIMED}`], project, createIssueListCommand({ gh: fake.run }));

    expect([outcome.exitCode, outcome.stderr]).toEqual([0, '']);
    expect(rowIds(outcome.stdout)).toEqual(['2', '1']);
    expect(findCalls(fake.calls()).at(-1)).toEqual([...LIST_HEAD, '--label', CLAIMED]);
  });

  it('sends two labels as two --label args, in the order typed, and lists the issues carrying both', async () => {
    const { fake, project } = await plantGithub();

    const outcome = await run(['issue', 'list', `--label=${CLAIMED}`, '--label', 'type:bug'], project, createIssueListCommand({ gh: fake.run }));

    expect(rowIds(outcome.stdout)).toEqual(['1']);
    expect(findCalls(fake.calls()).at(-1)).toEqual([...LIST_HEAD, '--label', CLAIMED, '--label', 'type:bug']);
  });

  it('lists nothing for a label no issue carries beside one they do', async () => {
    const { fake, project } = await plantGithub();

    const outcome = await run(['issue', 'list', `--label=${CLAIMED}`, '--label=spec:ready'], project, createIssueListCommand({ gh: fake.run }));

    expect(outcome).toEqual({ exitCode: 0, stdout: 'Tracker: github\nNo issues.\n', stderr: '' });
    expect(findCalls(fake.calls()).at(-1)).toEqual([...LIST_HEAD, '--label', CLAIMED, '--label', 'spec:ready']);
  });

  it('sends the --type label first, then the --label, and lists the issues carrying all', async () => {
    const { fake, project } = await plantGithub();

    const outcome = await run(['issue', 'list', '--type=bug', `--label=${CLAIMED}`], project, createIssueListCommand({ gh: fake.run }));

    expect(rowIds(outcome.stdout)).toEqual(['1']);
    expect(findCalls(fake.calls()).at(-1)).toEqual([...LIST_HEAD, '--label', 'type:bug', '--label', CLAIMED]);
  });
});

describe('rafa issue list --label on the local tracker', () => {
  it('lists every issue for a line naming no label', async () => {
    const project = await plantLocal();

    expect(rowIds((await run(['issue', 'list'], project)).stdout)).toEqual(['1', '2', '3']);
  });

  it('lists the issues whose type or module label is the one named', async () => {
    const project = await plantLocal();

    const typed = await run(['issue', 'list', '--label=type:bug'], project);
    const moduled = await run(['issue', 'list', '--label=module:cli'], project);

    expect([typed.exitCode, typed.stderr]).toEqual([0, '']);
    expect(rowIds(typed.stdout)).toEqual(['1', '3']);
    expect(rowIds(moduled.stdout)).toEqual(['1', '2']);
  });

  it('lists the issues carrying both of two labels', async () => {
    const project = await plantLocal();

    const outcome = await run(['issue', 'list', '--label=type:bug', '--label', 'module:board'], project);

    expect(rowIds(outcome.stdout)).toEqual(['3']);
  });

  it('narrows beside --type, and lists nothing where the two disagree', async () => {
    const project = await plantLocal();

    const agreed = await run(['issue', 'list', '--type=bug', '--label=module:cli'], project);
    const disagreed = await run(['issue', 'list', '--type=chore', '--label=type:bug'], project);

    expect(rowIds(agreed.stdout)).toEqual(['1']);
    expect(disagreed).toEqual({ exitCode: 0, stdout: 'Tracker: local\nNo issues.\n', stderr: '' });
  });

  it('lists nothing for a label no issue carries', async () => {
    const project = await plantLocal();

    expect(await run(['issue', 'list', '--label=rafa:claimed'], project)).toEqual({
      exitCode: 0,
      stdout: 'Tracker: local\nNo issues.\n',
      stderr: '',
    });
  });
});

const ROADMAP = 1;
const ROADMAP_CONFIG = `tracker:\n  default: local\nroadmap:\n  issue: ${String(ROADMAP)}\n`;
const ROADMAP_BODY = '## Next, in order\n\n- [ ] #13 — blocked bug\n- [ ] #11 — ready spec\n- [ ] #14 — planned bug\n';

function boardIssue(number: number, title: string, labels: readonly string[]): object {
  return { number, title, body: 'Body.', state: 'OPEN', stateReason: '', labels: labels.map((name) => ({ name })) };
}

const BOARD_JSON = JSON.stringify([
  boardIssue(11, 'Ready spec', ['spec:ready', 'module:cli']),
  boardIssue(13, 'Blocked bug', ['type:bug', 'module:board']),
  boardIssue(14, 'Planned bug', ['type:bug']),
]);

/** A `gh` answering the reads `--roadmap` makes, recording each call. */
function roadmapGh(calls: string[][]): GhRunner {
  const ok = (stdout: string): GhResult => ({ ok: true, stdout, stderr: '' });
  return (args) => {
    calls.push([...args]);
    const [noun, verb, , value] = args;
    if (noun === 'issue' && verb === 'list' && args.includes('--label')) return Promise.resolve(ok('[]'));
    if (noun === 'issue' && verb === 'view') {
      return Promise.resolve(ok(JSON.stringify({ number: ROADMAP, title: 'Roadmap', body: ROADMAP_BODY, state: 'OPEN', labels: [], author: { login: 'owner' } })));
    }
    if (noun === 'issue' && verb === 'list' && value === 'all') return Promise.resolve(ok(BOARD_JSON));
    if (noun === 'issue' && verb === 'list') return Promise.resolve(ok('[]'));
    if (noun === 'pr') return Promise.resolve(ok('[]'));
    return Promise.resolve({ ok: false, stdout: '', stderr: `unplanted: gh ${args.join(' ')}` });
  };
}

/** The numbers of the Roadmap rows `stdout` lists, in order. */
function roadmapIds(stdout: string): readonly string[] {
  return stdout.split('\n').map((line) => /^#(\d+)\s/u.exec(line.trim())?.[1] ?? '')
    .filter((id) => id !== '');
}

function roadmapCase(): { project: PlantedProject; calls: string[][]; command: ReturnType<typeof createIssueListCommand> } {
  const project = plantCase(ROADMAP_CONFIG);
  mkdirSync(join(project.root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(project.root, '.rafa', 'plans', 'PLAN-rafa-14-planned-bug.md'), '# Plan\n');
  const calls: string[][] = [];
  const command = createIssueListCommand({
    gh: roadmapGh(calls),
    git: () => ({ ok: true, stdout: '', stderr: '' }),
    terminalWidth: () => undefined,
  });
  return { project, calls, command };
}

describe('rafa issue list --roadmap --label', () => {
  it('lists every row for no label, as the control', async () => {
    const { project, command } = roadmapCase();

    expect(roadmapIds((await run(['issue', 'list', '--roadmap'], project, command)).stdout)).toEqual(['13', '11', '14']);
  });

  it('keeps the rows carrying one label, in the Roadmap\'s order', async () => {
    const { project, command } = roadmapCase();

    const outcome = await run(['issue', 'list', '--roadmap', '--label=type:bug'], project, command);

    expect([outcome.exitCode, outcome.stderr]).toEqual([0, '']);
    expect(roadmapIds(outcome.stdout)).toEqual(['13', '14']);
  });

  it('keeps the rows carrying both of two labels', async () => {
    const { project, command } = roadmapCase();

    const outcome = await run(['issue', 'list', '--roadmap', '--label=type:bug', '--label', 'module:board'], project, command);

    expect(roadmapIds(outcome.stdout)).toEqual(['13']);
  });

  it('narrows beside --type, and keeps no row for a label none carries', async () => {
    const { project, command } = roadmapCase();

    const typed = await run(['issue', 'list', '--roadmap', '--type=bug', '--label=module:board'], project, command);
    const missing = await run(['issue', 'list', '--roadmap', '--label=rafa:claimed'], project, command);

    expect(roadmapIds(typed.stdout)).toEqual(['13']);
    expect(roadmapIds(missing.stdout)).toEqual([]);
  });

  it('sends no --label to gh beyond the boards listing, as the rows are narrowed after the read', async () => {
    const { project, calls, command } = roadmapCase();

    await run(['issue', 'list', '--roadmap', '--label=type:bug'], project, command);
    const plain = calls.filter((call) => call.includes('--label')).length;
    calls.length = 0;
    await run(['issue', 'list', '--roadmap'], project, command);

    expect(plain).toBe(calls.filter((call) => call.includes('--label')).length);
  });

  it('keeps --labels printing each kept row\'s labels, and only those rows', async () => {
    const { project, command } = roadmapCase();

    const outcome = await run(['issue', 'list', '--roadmap', '--labels', '--label=module:board'], project, command);

    expect(roadmapIds(outcome.stdout)).toEqual(['13']);
    expect(outcome.stdout).toContain('└→ type:bug, module:board');
    expect(outcome.stdout).not.toContain('spec:ready');
  });
});

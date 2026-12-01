/**
 * Tests for the board setup (`packages/rafa-board/src/board/setup.ts`, its roadmap step in
 * `packages/rafa-board/src/board/setup-roadmap.ts`): the sixteen labels, the spec issue
 * template, the pinned Roadmap issue, the `roadmap.issue` line written
 * into the project config, and a second run that writes nothing.
 *
 * Every case drives {@link fakeBoard}, a `gh` runner holding the labels
 * and the open issues of one imaginary repository in memory and keeping
 * every argument list it was handed, and every root is a directory under
 * this file's own temporary root, holding the bytes `rafa init` writes
 * as its config. No case spawns a process, reaches GitHub, reads a real
 * repository or touches the configuration `gh` keeps under the home.
 * The edit that puts `roadmap.issue` in that config is
 * `./setup-config.ts`'s and is tested beside it; what is held here is
 * the part it answers.
 *
 * ## What passes while wrong
 *
 * Idempotency is the reading that passes for the wrong reason most
 * easily: a run that made nothing at all also writes nothing on the
 * second pass. So the rerun case asserts BOTH ends — the first run
 * creates every part and moves the modification time of the two files,
 * and the second creates none, sends no write command and leaves both
 * times where the first left them — and a control rewrites the config
 * with the bytes it already holds and finds the same reading moved, so
 * the reading can fail.
 *
 * Each refusal case asserts that the command it refuses to send was NOT
 * sent, since a refusal reported beside a write that happened anyway is
 * the failure that costs a second Roadmap issue.
 *
 * Two mutations of `setup.ts` were driven on 2026-09-19 over
 * `env -u CLAUDECODE bun test src/tests/board-coupled/board/setup.test.ts`, the module
 * restored from a scratch copy after each and verified with `shasum -c`:
 *
 *  - the `roadmap.issue` read that ranks ahead of the search dropped, so
 *    a rerun resolves the roadmap through `gh issue list` again and
 *    writes the setting a second time: 29 pass, 2 fail — the configured
 *    case and the rerun;
 *  - the check for a template already at the path dropped, so every run
 *    writes one: 27 pass, 4 fail — the rerun and the three cases about
 *    what is at the path.
 *
 * The file reads 31 pass either side of both.
 *
 * The `naming.branch` cases each sit beside a control with the template
 * left out, and two more mutations were driven on 2026-10-17 over
 * `bun test src/tests/board-coupled/board/setup.test.ts`, restored from a scratch copy and
 * checked with `cmp`: `createRoadmapIssue` building the body without its
 * template, 37 pass, 2 fail (the `setUpRoadmap` and `setUpBoard` template
 * cases); `setUpBoard` calling `setUpRoadmap` without `branchTemplate`,
 * 38 pass, 1 fail (the `setUpBoard` case). The file reads 39 pass on
 * either side of both.
 */
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CLAIMED_LABEL, IN_DEVELOPMENT_LABEL } from '@open-tomato/rafa/claims/stale';
import { parseConfigText } from '@open-tomato/rafa/core/config';
import { GITHUB_LABELS } from '@open-tomato/rafa-board/adapters/tracker/github';
import { SPEC_BLOCKED_LABEL } from '@open-tomato/rafa-board/board/blocked';
import { SPEC_NEEDS_WORK_LABEL } from '@open-tomato/rafa-board/board/gate';
import { SPEC_LABEL } from '@open-tomato/rafa-board/board/issue';
import { SPEC_READY_LABEL } from '@open-tomato/rafa-board/board/readiness';
import { parseRoadmapBody, ROADMAP_SETTING, ROADMAP_TITLE } from '@open-tomato/rafa-board/board/roadmap';
import {
  BOARD_LABELS,
  boardChanged,
  boardRefusals,
  missingBoardLabels,
  ROADMAP_LABEL,
  roadmapIssueBody,
  setUpBoard,
  setUpLabels,
  setUpRoadmap,
  SPEC_TEMPLATE_PATH,
  specTemplateSource,
  writeRoadmapSetting,
  writeSpecTemplate,
} from '@open-tomato/rafa-board/board/setup';
import { withRoadmapIssue } from '@open-tomato/rafa-board/board/setup-config';

import { projectConfigText } from '../../../project/scaffold.js';

/** A temporary directory of this file's own, its real path. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-board-setup-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The instant a rerun case sets every path to: 2001-09-09T01:46:40Z. */
const PAST = new Date(1_000_000_000_000);

/** A fresh project root holding the config `rafa init` writes. */
function freshRoot(label: string): string {
  const root = mkdtempSync(join(tempBase, `${label}-`));
  mkdirSync(join(root, '.rafa'));
  writeFileSync(join(root, '.rafa', 'config.yaml'), projectConfigText(), 'utf8');
  return root;
}

/** The `roadmap.issue` the project config under `root` resolves to. */
function settingUnder(root: string): number | null {
  const path = join(root, '.rafa', 'config.yaml');
  return parseConfigText(readFileSync(path, 'utf8'), path).values.roadmapIssue ?? null;
}

/** One open issue the fake repository holds. */
interface FakeIssue {
  readonly number: number;
  readonly title: string;
  /** The label names it carries; none when left out. */
  readonly labels?: readonly string[];
}

/** What a fake repository starts with, and which commands fail on it. */
interface FakeOptions {
  /** The labels it already carries. */
  readonly labels?: readonly string[];
  /** The open issues it already holds. */
  readonly issues?: readonly FakeIssue[];
  /** The command prefixes that fail, each with what the failure writes. */
  readonly fails?: Readonly<Record<string, string>>;
  /** What `gh issue create` writes instead of a URL, when it should write something else. */
  readonly createdUrl?: string;
}

/** The route of the one paginated call that reads every label. */
const LABELS_ROUTE = 'api repos/{owner}/{repo}/labels?per_page=100';

/** A `gh` runner over one imaginary repository; see the module note. */
function fakeBoard(options: FakeOptions = {}): {
  run: GhRunner;
  calls: () => readonly (readonly string[])[];
  labels: () => readonly string[];
  issues: () => readonly FakeIssue[];
  pinned: () => readonly number[];
} {
  const calls: (readonly string[])[] = [];
  const labels: string[] = [...options.labels ?? []];
  let issues: FakeIssue[] = [...options.issues ?? []];
  const pinned: number[] = [];
  const fails = options.fails ?? {};

  const run: GhRunner = (args) => {
    calls.push([...args]);
    const route = args.slice(0, 2).join(' ');
    const failure = fails[route];
    if (failure !== undefined) return Promise.resolve({ ok: false, stdout: '', stderr: failure });

    const ok = (stdout: string): Promise<GhResult> => Promise.resolve({ ok: true, stdout, stderr: '' });

    if (route === LABELS_ROUTE) return ok(labels.map((name) => `${name}\n`).join(''));
    if (route === 'label create') {
      const name = args[2] ?? '';
      if (labels.includes(name)) {
        return Promise.resolve({ ok: false, stdout: '', stderr: `label with name ${name} already exists` });
      }
      labels.push(name);
      return ok('');
    }
    if (route === 'issue list') {
      const wanted = (args.at(-3) ?? '').split(' ')[0] ?? '';
      const found = issues.filter((issue) => issue.title.toLowerCase().includes(wanted.toLowerCase()));
      return ok(JSON.stringify(found.map((issue) => ({
        number: issue.number,
        title: issue.title,
        labels: (issue.labels ?? []).map((name) => ({ name })),
      }))));
    }
    if (route === 'issue create') {
      const number = issues.reduce((highest, issue) => Math.max(highest, issue.number), 0) + 1;
      const label = args.indexOf('--label');
      const labelled = label === -1
        ? []
        : [args[label + 1] ?? ''];
      issues = [...issues, { number, title: args[3] ?? '', labels: labelled }];
      return ok(options.createdUrl ?? `https://github.com/acme/widgets/issues/${String(number)}\n`);
    }
    if (route === 'issue edit') {
      const number = Number.parseInt(args[2] ?? '0', 10);
      const added = args[4] ?? '';
      issues = issues.map((issue) => (issue.number === number
        ? { ...issue, labels: [...issue.labels ?? [], added] }
        : issue));
      return ok(`https://github.com/acme/widgets/issues/${String(number)}\n`);
    }
    if (route === 'issue pin') {
      pinned.push(Number.parseInt(args[2] ?? '0', 10));
      return ok('');
    }
    return Promise.resolve({ ok: false, stdout: '', stderr: `no route for ${route}` });
  };

  return {
    run,
    calls: () => calls,
    labels: () => [...labels],
    issues: () => [...issues],
    pinned: () => [...pinned],
  };
}

/** The paginated `gh api` arguments every run opens with, reading every label. */
const LABEL_LIST_CALL = ['api', 'repos/{owner}/{repo}/labels?per_page=100', '--paginate', '--jq', '.[].name'];

/** Every call of `calls` whose first two words are `route`. */
function callsTo(calls: readonly (readonly string[])[], route: string): readonly (readonly string[])[] {
  return calls.filter((args) => args.slice(0, 2).join(' ') === route);
}

/** The part of `parts` named `name`. */
function partNamed(parts: readonly { name: string }[], name: string): { name: string } | undefined {
  return parts.find((part) => part.name === name);
}

describe('BOARD_LABELS', () => {
  it('names the sixteen labels the workflow files under, each with a description', () => {
    expect(BOARD_LABELS.map((label) => label.name)).toEqual([
      'type:spec',
      'spec:ready',
      'spec:needs-work',
      'spec:blocked',
      'type:bug',
      'needs-triage',
      'module:unassigned',
      'module:cli-gap',
      'type:debt',
      'type:epic',
      'horizon:now',
      'horizon:next',
      'horizon:later',
      'type:roadmap',
      'rafa:claimed',
      'rafa:in-development',
    ]);
    expect(BOARD_LABELS.every((label) => label.description.trim() !== '')).toBe(true);
  });

  it('spells the names the other modules own through those modules', () => {
    expect(BOARD_LABELS.map((label) => label.name)).toContain(SPEC_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(SPEC_READY_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(SPEC_NEEDS_WORK_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(SPEC_BLOCKED_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(GITHUB_LABELS.needsTriage);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(`${GITHUB_LABELS.modulePrefix}unassigned`);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(`${GITHUB_LABELS.typePrefix}debt`);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(`${GITHUB_LABELS.typePrefix}epic`);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(ROADMAP_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(CLAIMED_LABEL);
    expect(BOARD_LABELS.map((label) => label.name)).toContain(IN_DEVELOPMENT_LABEL);
    expect(ROADMAP_LABEL).toBe('type:roadmap');
  });
});

describe('setUpLabels', () => {
  it('lists the labels once and creates only the ones the repository is missing', async () => {
    const gh = fakeBoard({ labels: ['type:bug', 'needs-triage'] });

    const parts = await setUpLabels(gh.run);

    expect(parts.map((part) => [part.name, part.outcome])).toEqual([
      ['type:spec', 'created'],
      ['spec:ready', 'created'],
      ['spec:needs-work', 'created'],
      ['spec:blocked', 'created'],
      ['type:bug', 'present'],
      ['needs-triage', 'present'],
      ['module:unassigned', 'created'],
      ['module:cli-gap', 'created'],
      ['type:debt', 'created'],
      ['type:epic', 'created'],
      ['horizon:now', 'created'],
      ['horizon:next', 'created'],
      ['horizon:later', 'created'],
      ['type:roadmap', 'created'],
      ['rafa:claimed', 'created'],
      ['rafa:in-development', 'created'],
    ]);
    expect(callsTo(gh.calls(), LABELS_ROUTE)).toEqual([LABEL_LIST_CALL]);
    expect(callsTo(gh.calls(), 'label create').map((args) => args[2])).toEqual([
      'type:spec',
      'spec:ready',
      'spec:needs-work',
      'spec:blocked',
      'module:unassigned',
      'module:cli-gap',
      'type:debt',
      'type:epic',
      'horizon:now',
      'horizon:next',
      'horizon:later',
      'type:roadmap',
      'rafa:claimed',
      'rafa:in-development',
    ]);
  });

  it('sends the description of each label it creates', async () => {
    const gh = fakeBoard();

    await setUpLabels(gh.run);

    const created = callsTo(gh.calls(), 'label create');
    expect(created).toHaveLength(BOARD_LABELS.length);
    expect(created.map((args) => args.slice(3))).toEqual(
      BOARD_LABELS.map((label) => ['--description', label.description]),
    );
  });

  it('reads a label the repository spells in another case as one it already carries', async () => {
    const gh = fakeBoard({ labels: ['Needs-Triage', 'TYPE:SPEC'] });

    const parts = await setUpLabels(gh.run);

    expect(parts.filter((part) => part.outcome === 'present').map((part) => part.name))
      .toEqual(['type:spec', 'needs-triage']);
    expect(callsTo(gh.calls(), 'label create').map((args) => args[2]))
      .not.toContain('needs-triage');
  });

  it('refuses every label when the list could not be read, and creates none', async () => {
    const gh = fakeBoard({ fails: { [LABELS_ROUTE]: 'gh: HTTP 401' } });

    const parts = await setUpLabels(gh.run);

    expect(parts).toHaveLength(BOARD_LABELS.length);
    expect(parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(parts[0]?.detail).toContain('gh api repos/{owner}/{repo}/labels');
    expect(parts[0]?.detail).toContain('HTTP 401');
    expect(callsTo(gh.calls(), 'label create')).toEqual([]);
  });

  it('refuses the one label that could not be made and makes the rest', async () => {
    const gh = fakeBoard({ labels: [], fails: { 'label create': 'gh: label create failed' } });

    const parts = await setUpLabels(gh.run);

    expect(parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(parts[0]?.detail).toContain('gh label create type:spec failed');
    expect(callsTo(gh.calls(), 'label create')).toHaveLength(BOARD_LABELS.length);
  });

  it('reads one label a line, with or without a closing newline, and skips a blank line', async () => {
    const gh = fakeBoard();
    const listing: GhRunner = (args) => args[0] === 'api'
      ? Promise.resolve({ ok: true, stdout: 'type:spec\n\nTYPE:BUG\nneeds-triage', stderr: '' })
      : gh.run(args);

    const parts = await setUpLabels(listing);

    expect(parts.filter((part) => part.outcome === 'present').map((part) => part.name))
      .toEqual(['type:spec', 'type:bug', 'needs-triage']);
    expect(callsTo(gh.calls(), 'label create')).toHaveLength(BOARD_LABELS.length - 3);
  });
});

describe('missingBoardLabels', () => {
  it('answers the labels not held, in the order they are made', () => {
    expect(missingBoardLabels(['spec:ready', 'module:unassigned']).map((label) => label.name))
      .toEqual([
        'type:spec',
        'spec:needs-work',
        'spec:blocked',
        'type:bug',
        'needs-triage',
        'module:cli-gap',
        'type:debt',
        'type:epic',
        'horizon:now',
        'horizon:next',
        'horizon:later',
        'type:roadmap',
        'rafa:claimed',
        'rafa:in-development',
      ]);
    expect(missingBoardLabels(BOARD_LABELS.map((label) => label.name))).toEqual([]);
  });

  it('answers type:debt alone missing on a board holding every other label, and nothing on one holding it', () => {
    const names = BOARD_LABELS.map((label) => label.name);

    expect(missingBoardLabels(names.filter((name) => name !== 'type:debt')).map((label) => label.name))
      .toEqual(['type:debt']);
    expect(missingBoardLabels(names)).toEqual([]);
  });
});

describe('writeSpecTemplate', () => {
  it('writes the shipped template when the repository carries none', () => {
    const root = freshRoot('template');

    const part = writeSpecTemplate(root);

    expect(part.outcome).toBe('created');
    expect(part.name).toBe(SPEC_TEMPLATE_PATH);
    expect(readFileSync(join(root, SPEC_TEMPLATE_PATH), 'utf8'))
      .toBe(readFileSync(specTemplateSource(), 'utf8'));
  });

  it('leaves a template the repository already carries byte for byte', () => {
    const root = freshRoot('template-kept');
    const path = join(root, SPEC_TEMPLATE_PATH);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'ours\n', 'utf8');
    utimesSync(path, PAST, PAST);

    const part = writeSpecTemplate(root);

    expect(part.outcome).toBe('present');
    expect(readFileSync(path, 'utf8')).toBe('ours\n');
    expect(lstatSync(path).mtimeMs).toBe(PAST.getTime());
  });

  it('refuses a path holding something that is not a file', () => {
    const root = freshRoot('template-dir');
    mkdirSync(join(root, SPEC_TEMPLATE_PATH), { recursive: true });

    const part = writeSpecTemplate(root);

    expect(part.outcome).toBe('refused');
    expect(part.detail).toContain('is not a file');
  });

  it('refuses a path holding a link that resolves to nothing', () => {
    const root = freshRoot('template-dangling');
    const path = join(root, SPEC_TEMPLATE_PATH);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(join(root, 'nowhere.md'), path);

    const part = writeSpecTemplate(root);

    expect(part.outcome).toBe('refused');
    expect(part.detail).toContain('is a link to nothing');
  });

  it('reads a link that resolves to a file as a template the repository carries', () => {
    const root = freshRoot('template-linked');
    const path = join(root, SPEC_TEMPLATE_PATH);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(join(root, 'ours.md'), 'ours\n', 'utf8');
    symlinkSync(join(root, 'ours.md'), path);

    expect(writeSpecTemplate(root).outcome).toBe('present');
    expect(readFileSync(path, 'utf8')).toBe('ours\n');
  });

  it('refuses, naming the path, when the shipped template is missing', () => {
    const root = freshRoot('template-gone');
    const empty = mkdtempSync(join(tempBase, 'no-templates-'));

    const part = writeSpecTemplate(root, empty);

    expect(part.outcome).toBe('refused');
    expect(part.detail).toContain(specTemplateSource(empty));
  });
});

describe('roadmapIssueBody', () => {
  it('opens with an empty Next, in order list that reads back as no roadmap lines', () => {
    const body = roadmapIssueBody();

    expect(body).toContain('## Next, in order');
    expect(parseRoadmapBody(body)).toEqual([]);
  });

  it('carries the naming paragraph, spelled as the naming module spells it', () => {
    const body = roadmapIssueBody();

    expect(body).toContain('## Naming');
    expect(body).toContain('`feat/rafa-<n>-<slug>`');
  });

  it('names the branch under the naming.branch template it is handed', () => {
    const body = roadmapIssueBody('work/{stub}');

    expect(body).toContain('the branch `work/rafa-<n>-<slug>`');
    expect(body).not.toContain('feat/');
    expect(roadmapIssueBody()).toContain('the branch `feat/rafa-<n>-<slug>`');
  });
});

describe('setUpRoadmap', () => {
  it('reads the issue off the config and asks GitHub nothing', async () => {
    const root = freshRoot('roadmap-configured');
    writeFileSync(join(root, '.rafa', 'config.yaml'), withRoadmapIssue(projectConfigText(), 12), 'utf8');
    const gh = fakeBoard({ issues: [{ number: 4, title: ROADMAP_TITLE }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(12);
    expect(step.parts.map((part) => part.outcome)).toEqual(['present', 'present']);
    expect(gh.calls()).toEqual([]);
  });

  it('names the open Roadmap issue in the config when one is already there, and leaves its label as it is', async () => {
    const root = freshRoot('roadmap-found');
    const gh = fakeBoard({ issues: [{ number: 4, title: 'Roadmap', labels: [ROADMAP_LABEL] }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(4);
    expect(step.parts.map((part) => [part.kind, part.outcome]))
      .toEqual([['issue', 'present'], ['setting', 'created']]);
    expect(settingUnder(root)).toBe(4);
    expect(callsTo(gh.calls(), 'issue create')).toEqual([]);
    expect(callsTo(gh.calls(), 'issue edit')).toEqual([]);
    expect(step.problems).toEqual([]);
  });

  it('adds type:roadmap to an open Roadmap issue it adopts that lacks it, and reports the issue part as written', async () => {
    const root = freshRoot('roadmap-adopt');
    const gh = fakeBoard({ issues: [{ number: 4, title: 'Roadmap', labels: ['pinned-by-hand'] }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(4);
    expect(step.parts.map((part) => [part.kind, part.outcome]))
      .toEqual([['issue', 'created'], ['setting', 'created']]);
    expect(step.parts[0]?.detail).toBe(`issue #4 is open and titled ${ROADMAP_TITLE}, and now carries ${ROADMAP_LABEL}`);
    expect(callsTo(gh.calls(), 'issue edit')).toEqual([['issue', 'edit', '4', '--add-label', ROADMAP_LABEL]]);
    expect(gh.issues()[0]?.labels).toEqual(['pinned-by-hand', ROADMAP_LABEL]);
    expect(callsTo(gh.calls(), 'issue create')).toEqual([]);
    expect(step.problems).toEqual([]);
  });

  it('reads the label on an adopted issue however it is cased, and sends no edit for it', async () => {
    const root = freshRoot('roadmap-adopt-cased');
    const gh = fakeBoard({ issues: [{ number: 4, title: 'Roadmap', labels: ['Type:Roadmap'] }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts[0]?.outcome).toBe('present');
    expect(callsTo(gh.calls(), 'issue edit')).toEqual([]);
  });

  it('reports a label edit that failed as a problem, keeps the issue part present, and still names the issue', async () => {
    const root = freshRoot('roadmap-adopt-failed');
    const gh = fakeBoard({ issues: [{ number: 4, title: 'Roadmap' }], fails: { 'issue edit': 'gh: HTTP 403' } });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts.map((part) => [part.kind, part.outcome]))
      .toEqual([['issue', 'present'], ['setting', 'created']]);
    expect(step.problems).toEqual([
      `issue #4 was adopted but not labelled ${ROADMAP_LABEL}: gh issue edit 4 --add-label ${ROADMAP_LABEL} failed: gh: HTTP 403`,
    ]);
    expect(settingUnder(root)).toBe(4);
  });

  it('refuses both parts when the search answered an issue whose labels are not a list, and edits nothing', async () => {
    const root = freshRoot('roadmap-bad-labels');
    const gh = fakeBoard();
    const broken: GhRunner = (args) => args[0] === 'issue' && args[1] === 'list'
      ? Promise.resolve({ ok: true, stdout: JSON.stringify([{ number: 4, title: 'Roadmap', labels: 'type:roadmap' }]), stderr: '' })
      : gh.run(args);

    const step = await setUpRoadmap(broken, root);

    expect(step.parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(step.parts[0]?.detail).toContain('issue 0.labels as');
    expect(callsTo(gh.calls(), 'issue edit')).toEqual([]);
    expect(settingUnder(root)).toBe(null);
  });

  it('opens the Roadmap issue, pins it and writes the setting when there is none', async () => {
    const root = freshRoot('roadmap-new');
    const gh = fakeBoard({ issues: [{ number: 6, title: 'Something else' }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(7);
    expect(step.parts.map((part) => part.outcome)).toEqual(['created', 'created']);
    expect(callsTo(gh.calls(), 'issue create')).toEqual([
      ['issue', 'create', '--title', ROADMAP_TITLE, '--label', ROADMAP_LABEL, '--body', roadmapIssueBody()],
    ]);
    expect(step.parts[0]?.detail).toBe(`issue #7 opened with ${ROADMAP_LABEL} and pinned`);
    expect(gh.pinned()).toEqual([7]);
    expect(settingUnder(root)).toBe(7);
    expect(step.problems).toEqual([]);
  });

  it('opens the Roadmap issue with a body naming the claim branch under the template it is handed', async () => {
    const root = freshRoot('roadmap-template');
    const gh = fakeBoard();

    const step = await setUpRoadmap(gh.run, root, 'work/{stub}');

    expect(step.issue).toBe(1);
    const body = callsTo(gh.calls(), 'issue create')[0]?.at(-1) ?? '';
    expect(body).toContain('the branch `work/rafa-<n>-<slug>`');
    expect(body).not.toContain('feat/');
  });

  it('opens the Roadmap issue with a body naming feat/rafa-<n>-<slug> when the template is left out', async () => {
    const root = freshRoot('roadmap-template-control');
    const gh = fakeBoard();

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(1);
    const body = callsTo(gh.calls(), 'issue create')[0]?.at(-1) ?? '';
    expect(body).toContain('the branch `feat/rafa-<n>-<slug>`');
    expect(body).not.toContain('work/');
  });

  it('passes over an open issue whose title only looks like the roadmap', async () => {
    const root = freshRoot('roadmap-loose');
    const gh = fakeBoard({ issues: [{ number: 3, title: 'Roadmap for 2026' }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts[0]?.outcome).toBe('created');
    expect(step.issue).toBe(4);
  });

  it('refuses both parts when two open issues are titled Roadmap, and opens none', async () => {
    const root = freshRoot('roadmap-two');
    const gh = fakeBoard({ issues: [{ number: 3, title: 'Roadmap' }, { number: 8, title: 'roadmap' }] });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.issue).toBe(null);
    expect(step.parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(step.parts[0]?.detail).toContain('2 open issues are titled Roadmap (#3, #8)');
    expect(step.parts[0]?.detail).toContain(ROADMAP_SETTING);
    expect(callsTo(gh.calls(), 'issue create')).toEqual([]);
    expect(settingUnder(root)).toBe(null);
  });

  it('refuses both parts when the search failed, and opens no issue', async () => {
    const root = freshRoot('roadmap-search-failed');
    const gh = fakeBoard({ fails: { 'issue list': 'gh: HTTP 403' } });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(step.parts[0]?.detail).toContain('HTTP 403');
    expect(callsTo(gh.calls(), 'issue create')).toEqual([]);
  });

  it('refuses both parts when the create printed no issue URL, and pins nothing', async () => {
    const root = freshRoot('roadmap-no-url');
    const gh = fakeBoard({ createdUrl: 'opened it\n' });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(step.parts[0]?.detail).toContain('printed no issue URL');
    expect(gh.pinned()).toEqual([]);
    expect(settingUnder(root)).toBe(null);
  });

  it('reports a pin that failed as a problem and still names the issue', async () => {
    const root = freshRoot('roadmap-pin-failed');
    const gh = fakeBoard({ fails: { 'issue pin': 'gh: pinned issues limit reached' } });

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts.map((part) => part.outcome)).toEqual(['created', 'created']);
    expect(step.problems).toHaveLength(1);
    expect(step.problems[0]).toContain('not pinned');
    expect(step.problems[0]).toContain('pinned issues limit reached');
    expect(settingUnder(root)).toBe(step.issue);
  });

  it('refuses both parts when the project config could not be read, and asks GitHub nothing', async () => {
    const root = freshRoot('roadmap-broken-config');
    writeFileSync(join(root, '.rafa', 'config.yaml'), 'version: 1\nroadmap:\n  issue: 0\n', 'utf8');
    const gh = fakeBoard();

    const step = await setUpRoadmap(gh.run, root);

    expect(step.parts.every((part) => part.outcome === 'refused')).toBe(true);
    expect(step.parts[0]?.detail).toContain('roadmap.issue is 0');
    expect(gh.calls()).toEqual([]);
  });
});

describe('writeRoadmapSetting', () => {
  it('leaves the file as it was when roadmap is spelled a way the edit does not cover', () => {
    const root = freshRoot('setting-refused');
    const path = join(root, '.rafa', 'config.yaml');
    const reading = { issue: null, text: 'version: 1\nroadmap: {issue: 4}\n', problem: null };

    const part = writeRoadmapSetting(root, 5, reading);

    expect(part.outcome).toBe('refused');
    expect(part.detail).toContain('does not edit');
    expect(readFileSync(path, 'utf8')).toBe(projectConfigText());
  });

  it('leaves the file as it was when the text it would write does not read back as the issue', () => {
    const root = freshRoot('setting-control');
    const path = join(root, '.rafa', 'config.yaml');
    const reading = { issue: null, text: 'version: 1\nroadmap:\n  issue: 4\n', problem: null };

    const part = writeRoadmapSetting(root, 5, reading);

    expect(part.outcome).toBe('refused');
    expect(part.detail).toContain('was left as it was');
    expect(readFileSync(path, 'utf8')).toBe(projectConfigText());
  });
});

describe('setUpBoard', () => {
  it('makes every part on a bare repository and reports each as created', async () => {
    const root = freshRoot('board-fresh');
    const gh = fakeBoard();

    const report = await setUpBoard({ gh: gh.run, root });

    expect(report.parts).toHaveLength(BOARD_LABELS.length + 3);
    expect(report.parts.every((part) => part.outcome === 'created')).toBe(true);
    expect(boardChanged(report)).toBe(true);
    expect(boardRefusals(report)).toEqual([]);
    expect(report.roadmapIssue).toBe(1);
    expect(gh.labels()).toEqual(BOARD_LABELS.map((label) => label.name));
    expect(gh.issues()).toEqual([{ number: 1, title: ROADMAP_TITLE, labels: [ROADMAP_LABEL] }]);
    const sent = gh.calls().map((args) => args.slice(0, 3).join(' '));
    expect(sent.indexOf(`label create ${ROADMAP_LABEL}`)).toBeLessThan(sent.indexOf('issue create --title'));
    expect(partNamed(report.parts, `${ROADMAP_TITLE} issue`)).toBeDefined();
    expect(partNamed(report.parts, ROADMAP_SETTING)).toBeDefined();
  });

  it('creates nothing on a second run and writes neither file again', async () => {
    const root = freshRoot('board-rerun');
    const gh = fakeBoard();
    const config = join(root, '.rafa', 'config.yaml');
    const template = join(root, SPEC_TEMPLATE_PATH);

    const first = await setUpBoard({ gh: gh.run, root });
    expect(boardChanged(first)).toBe(true);
    utimesSync(config, PAST, PAST);
    utimesSync(template, PAST, PAST);
    const before = gh.calls().length;

    const second = await setUpBoard({ gh: gh.run, root });

    expect(second.parts.every((part) => part.outcome === 'present')).toBe(true);
    expect(boardChanged(second)).toBe(false);
    expect(second.roadmapIssue).toBe(first.roadmapIssue);
    expect(gh.calls().slice(before)).toEqual([LABEL_LIST_CALL]);
    expect(lstatSync(config).mtimeMs).toBe(PAST.getTime());
    expect(lstatSync(template).mtimeMs).toBe(PAST.getTime());

    writeFileSync(config, readFileSync(config, 'utf8'), 'utf8');
    expect(lstatSync(config).mtimeMs).not.toBe(PAST.getTime());
  });

  it('hands its branchTemplate to the roadmap step, and the default when it carries none', async () => {
    const configured = fakeBoard();
    const plain = fakeBoard();

    await setUpBoard({ gh: configured.run, root: freshRoot('board-template'), branchTemplate: 'work/{stub}' });
    await setUpBoard({ gh: plain.run, root: freshRoot('board-template-control') });

    expect(callsTo(configured.calls(), 'issue create')[0]?.at(-1)).toContain('the branch `work/rafa-<n>-<slug>`');
    expect(callsTo(plain.calls(), 'issue create')[0]?.at(-1)).toContain('the branch `feat/rafa-<n>-<slug>`');
  });

  it('writes nothing for type:debt held at index 120 of 122 labels (#1702)', async () => {
    const others = BOARD_LABELS.map((label) => label.name).filter((name) => name !== 'type:debt');
    const filler = Array.from({ length: 120 - others.length }, (_, index) => `area:filler-${String(index)}`);
    const labels = [...others, ...filler, 'type:debt', 'area:last'];
    const root = freshRoot('board-many-labels');
    const gh = fakeBoard({ labels });
    await setUpBoard({ gh: gh.run, root });
    const before = gh.calls().length;

    const report = await setUpBoard({ gh: gh.run, root });

    expect([labels.length, labels.indexOf('type:debt')]).toEqual([122, 120]);
    expect(partNamed(report.parts, 'type:debt')).toMatchObject({ kind: 'label', outcome: 'present' });
    expect(boardRefusals(report)).toEqual([]);
    expect(boardChanged(report)).toBe(false);
    expect(gh.calls().slice(before)).toEqual([LABEL_LIST_CALL]);
    expect(gh.labels()).toEqual(labels);
  });

  it('carries on past a part it refuses and reports the rest', async () => {
    const root = freshRoot('board-partial');
    const gh = fakeBoard({ fails: { [LABELS_ROUTE]: 'gh: HTTP 401' } });

    const report = await setUpBoard({ gh: gh.run, root });

    expect(boardRefusals(report)).toHaveLength(BOARD_LABELS.length);
    expect(report.roadmapIssue).toBe(1);
    expect(partNamed(boardRefusals(report), ROADMAP_SETTING)).toBeUndefined();
    expect(boardChanged(report)).toBe(true);
  });
});

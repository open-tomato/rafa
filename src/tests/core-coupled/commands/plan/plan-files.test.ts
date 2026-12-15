/**
 * Tests for what the plan commands share (`plan-files.ts`): where plans
 * sit, the task counts and their phrase, the file a stub names and the
 * stub a file name carries, what is read as a file, one issue as a line,
 * the refusal of a line handing a command the wrong number of arguments,
 * the config a project resolves, the read of a flag taking no value, and
 * where a refused plan is moved aside.
 *
 * The directory cases plant a project of their own and read `plan.dir`
 * back off it: one whose config sets none, which is the `.rafa/plans`
 * default, and one whose config names `docs/plans` on purpose, which is
 * the exemption `default-plan-dirs.sweep.test.ts` carves out for a test. The
 * refusal case plants a config the loader cannot use at all.
 */
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import {
  expectAtMostOneArgument,
  expectNoArgument,
  expectOneArgument,
  readSwitch,
  resolvePlansDir,
  resolveProjectConfig,
} from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit } from '@open-tomato/rafa/core/command';
import {
  checkbox,
  countTasks,
  formatCounts,
  isFile,
  issueLine,
  planFileName,
  plansDirAt,
  plural,
  rejectedPath,
  stubOfPlanFile,
} from '@open-tomato/rafa/core/plan';
import { scopeAt } from '@open-tomato/rafa/project/scope';

import { CONFIG_DEFAULTS } from '../../../../config-registry.js';
import { plantProjectConfig } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-plan-files-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** What `run` threw, as its exit code and message for a `CommandExit`, or undefined when it returned. */
async function exitOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error instanceof CommandExit
      ? { exitCode: error.exitCode, message: error.message }
      : error;
  }
  return undefined;
}

/** A project rooted at a fresh directory under `tempBase`, its config `text` unless it is left out. */
function plantProject(text?: string): ProjectFound {
  const root = mkdtempSync(join(tempBase, 'project-'));
  const home = mkdtempSync(join(tempBase, 'home-'));
  if (text === undefined) plantProjectConfig(root);
  else plantProjectConfig(root, text);
  return { found: true, root, stateRoot: root, home, project: scopeAt(root), user: scopeAt(home) };
}

/** What a resolution warned about, collected. */
function warningsOf(): { warn: (message: string) => void; lines: string[] } {
  const lines: string[] = [];
  return { warn: (message: string) => lines.push(message), lines };
}

describe('where plans sit', () => {
  it('resolves the default directory for a project whose config sets no plan.dir', async () => {
    const project = plantProject();
    const warnings = warningsOf();

    expect(CONFIG_DEFAULTS.planDir).toBe(join('.rafa', 'plans'));
    expect(await resolvePlansDir(project, 'rafa plan list', warnings.warn)).toEqual({
      label: join('.rafa', 'plans'),
      path: join(project.root, '.rafa', 'plans'),
    });
    expect(warnings.lines).toEqual([]);
  });

  it('resolves the directory a config names, which is where the default case would have read none', async () => {
    const project = plantProject('plan:\n  dir: docs/plans\n');
    const warnings = warningsOf();

    expect(await resolvePlansDir(project, 'rafa plan list', warnings.warn)).toEqual({
      label: 'docs/plans',
      path: join(project.root, 'docs', 'plans'),
    });
    expect(warnings.lines).toEqual([]);
  });

  it('resolves an absolute plan.dir as itself, the project root unread', async () => {
    const project = plantProject('plan:\n  dir: /tmp/rafa-plans-elsewhere\n');

    expect(await resolvePlansDir(project, 'rafa plan list', () => undefined))
      .toEqual({ label: '/tmp/rafa-plans-elsewhere', path: '/tmp/rafa-plans-elsewhere' });
  });

  it('refuses a config the loader will not give with exit code 1, naming the command and the problem', async () => {
    const project = plantProject('plan:\n  dir: ""\n');

    expect(await exitOf(() => resolvePlansDir(project, 'rafa plan show', () => undefined))).toEqual({
      exitCode: 1,
      message: [
        '❌ rafa plan show: the config cannot be used:',
        `   ${join(project.root, '.rafa', 'config.yaml')}: plan.dir is "", expected a directory path`,
      ].join('\n'),
    });
  });

  it('resolves the whole config for a project, and refuses one the loader will not give as the directory reading does', async () => {
    const named = plantProject('plan:\n  dir: docs/plans\n');
    const refused = plantProject('plan:\n  dir: ""\n');

    expect((await resolveProjectConfig(named, 'rafa plan risk', () => undefined)).planDir).toBe('docs/plans');
    expect(await exitOf(() => resolveProjectConfig(refused, 'rafa plan risk', () => undefined))).toEqual({
      exitCode: 1,
      message: [
        '❌ rafa plan risk: the config cannot be used:',
        `   ${join(refused.root, '.rafa', 'config.yaml')}: plan.dir is "", expected a directory path`,
      ].join('\n'),
    });
  });

  it('carries both spellings of a directory, the path resolved against the project root', () => {
    expect(plansDirAt('/project', 'plans')).toEqual({ label: 'plans', path: '/project/plans' });
  });
});

describe('the task counts', () => {
  it('counts each checkbox, the open tasks being the rest', () => {
    const statuses = ['done', 'unchecked', 'blocked', 'done', 'unchecked', 'unchecked'] as const;

    expect(countTasks(statuses.map((status) => ({ status })))).toEqual({ total: 6, done: 2, blocked: 1, open: 3 });
    expect(countTasks([])).toEqual({ total: 0, done: 0, blocked: 0, open: 0 });
  });

  it('phrases the counts as done out of the total, then blocked and open', () => {
    expect(formatCounts({ total: 6, done: 2, blocked: 1, open: 3 })).toBe('2/6 done, 1 blocked, 3 open');
  });

  it('writes each checkbox as the checklist does', () => {
    expect([checkbox('unchecked'), checkbox('blocked'), checkbox('done')]).toEqual(['[ ]', '[BLOCKED]', '[x]']);
  });
});

describe('the plan files', () => {
  it('names the plan and the tracker of a stub', () => {
    expect([planFileName('my-plan', false), planFileName('my-plan', true)])
      .toEqual(['PLAN-my-plan.md', 'PLAN_TRACKER-my-plan.md']);
  });

  it.each([
    ['PLAN-my-plan.md', 'my-plan'],
    ['PLAN-phase-1.v2_b.md', 'phase-1.v2_b'],
    ['PLAN_TRACKER-my-plan.md', null],
    ['PLAN.md', null],
    ['PLAN-.md', null],
    ['PLAN-my plan.md', null],
    ['PLAN-my-plan.md.bak', null],
    ['notes.md', null],
  ])('reads the stub of %s as %j', (name, stub) => {
    expect(stubOfPlanFile(name)).toBe(stub);
  });

  it('reads a file and a link to one as files, and a directory, a link to one and a missing path as none', () => {
    const dir = mkdtempSync(join(tempBase, 'files-'));
    writeFileSync(join(dir, 'plan.md'), '- [ ] a\n', 'utf8');
    mkdirSync(join(dir, 'folder.md'));
    symlinkSync(join(dir, 'plan.md'), join(dir, 'link.md'));
    symlinkSync(join(dir, 'folder.md'), join(dir, 'folder-link.md'));

    expect(['plan.md', 'link.md', 'folder.md', 'folder-link.md', 'missing.md'].map((name) => isFile(join(dir, name))))
      .toEqual([true, true, false, false, false]);
  });

  it('places a rejected path under rejected/ beside the file, parent directory included', () => {
    expect(rejectedPath('.rafa/plans/PLAN-rafa-20.md')).toBe('.rafa/plans/rejected/PLAN-rafa-20.md');
  });

  it('places a rejected path with no parent directory under rejected/ alone', () => {
    expect(rejectedPath('PLAN-rafa-20.md')).toBe('rejected/PLAN-rafa-20.md');
  });
});

describe('issues and counts in prose', () => {
  it('writes an issue as the file, the line, the reason and the text', () => {
    expect(issueLine('.rafa/plans/PLAN-a.md', { reason: 'unclosed-block', line: 9, text: 'never closed' }))
      .toBe('.rafa/plans/PLAN-a.md:9: unclosed-block: never closed');
  });

  it('adds an s to the noun unless the count is one', () => {
    expect([plural(0, 'issue'), plural(1, 'issue'), plural(2, 'issue')]).toEqual(['0 issues', '1 issue', '2 issues']);
  });
});

describe('the argument refusals', () => {
  it('passes a command reading no argument a line handing none, and refuses one handing any', async () => {
    expect(await exitOf(() => expectNoArgument([], 'rafa plan list'))).toBeUndefined();
    expect(await exitOf(() => expectNoArgument(['a', 'b'], 'rafa plan list'))).toEqual({
      exitCode: 1,
      message: '❌ Expected no argument, got 2: a b\nUsage: rafa plan list',
    });
  });

  it('answers the one argument of a line handing exactly one, and refuses a line handing none or two', async () => {
    expect(expectOneArgument(['my-plan'], 'rafa plan show <stub>')).toBe('my-plan');
    expect(await exitOf(() => expectOneArgument([], 'rafa plan show <stub>'))).toEqual({
      exitCode: 1,
      message: '❌ Expected one argument, got none\nUsage: rafa plan show <stub>',
    });
    expect(await exitOf(() => expectOneArgument(['a', 'b'], 'rafa plan show <stub>'))).toEqual({
      exitCode: 1,
      message: '❌ Expected one argument, got 2: a b\nUsage: rafa plan show <stub>',
    });
  });

  it('answers the argument of a line handing one, null for none, and refuses a line handing two', async () => {
    expect(expectAtMostOneArgument(['plan.md'], 'rafa plan risk [<plan>]')).toBe('plan.md');
    expect(expectAtMostOneArgument([], 'rafa plan risk [<plan>]')).toBeNull();
    expect(await exitOf(() => expectAtMostOneArgument(['a', 'b'], 'rafa plan risk [<plan>]'))).toEqual({
      exitCode: 1,
      message: '❌ Expected at most one argument, got 2: a b\nUsage: rafa plan risk [<plan>]',
    });
  });
});

describe('a flag taking no value', () => {
  it('reads an absent flag as unset and a bare one as set, the two spellings of each included', () => {
    expect([undefined, false, 'false'].map((value) => readSwitch('strict', value, 'hint'))).toEqual([false, false, false]);
    expect([true, 'true'].map((value) => readSwitch('strict', value, 'hint'))).toEqual([true, true]);
  });

  it('refuses a word the parser read as its value, naming the flag, the word and the hint', async () => {
    expect(await exitOf(() => readSwitch('strict', 'plan.md', 'Type the plan first.'))).toEqual({
      exitCode: 1,
      message: '❌ --strict takes no value, and read "plan.md" as one. Type the plan first.',
    });
  });
});

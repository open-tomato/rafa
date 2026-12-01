/**
 * The `[start]` steps of `rafa stretch item`, over fixture plans: each
 * case plants a project whose `plan.dir` holds a plan of #812 and a
 * `PREREQUISITES-<stub>.md` beside it, then dispatches the command with
 * every process behind a fake. The probe runner answers from a queue per
 * probe, so a case picks whether a probe fails, passes, or passes only
 * after the copy.
 *
 * Under `--wait` the fake launch answers null, so an item whose `[start]`
 * steps all pass ends at the loop step with exit code 2: a launch
 * recorded there proves the steps let the loop start, and none recorded
 * proves they stopped it.
 */
import type { StretchItemSeams } from './item.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { MarkdownPrerequisite } from '@open-tomato/rafa/preflight/prerequisites-md';
import type { ProbeOptions, ProbeRun } from '@open-tomato/rafa/preflight/run';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { parsePrerequisites } from '@open-tomato/rafa/preflight/prerequisites-md';

import { dispatchInProject, plantProject } from '../../tests/cli-capture.js';

import { copyArgv, startStepOf, startStepsIn } from './item-start-steps.js';
import { createStretchItemCommand } from './item.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-start-steps-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The subject the command sits under, declared for the registry the test dispatches over. */
const STRETCH_SUBJECT = { name: 'stretch', summary: 'stretches' };

/** A config pointing `pr.base` at stretch 4. */
const STRETCH_CONFIG = 'version: 1\npr:\n  base: stretch/4\n';

/** The plan of #812, kept by the item, so no plan create runs. */
const PLAN = '.rafa/plans/PLAN-rafa-812-pit-readings.md';

/** The PREREQUISITES file beside it. */
const PREREQUISITES = '.rafa/plans/PREREQUISITES-rafa-812-pit-readings.md';

/** A probe that answers whether the scratch copy is there. */
const COPY_PROBE = 'test -d .rafa/scratch/rafa-812-effort';

/** A `[start]` item in the `rafa` copy form, written in backticks. */
const RAFA_COPY_ITEM = '- [ ] A scratch copy of the store exists, made with `rafa effort copy --to=.rafa/scratch/rafa-812-effort`:'
  + ` \`${COPY_PROBE}\``;

/** A `[start]` item in the `bun` copy form, written plain over two lines as a planner wraps it. */
const BUN_COPY_ITEM = '- [ ] A scratch copy of the live store exists, made once from the checkout root with bun src/rafa.ts effort copy\n'
  + `  --to=.rafa/scratch/rafa-812-effort before the first dispatch: \`${COPY_PROBE}\``;

/** A `[start]` item no rafa line makes. */
const UNKNOWN_ITEM = '- [ ] The sibling checkout is clean, after git stash in ../rafa-twin: `git -C ../rafa-twin diff --quiet`';

/** A `[start]` item copying the store outside `.rafa/scratch/`. */
const OUTSIDE_ITEM = '- [ ] A copy of the store exists, made with rafa effort copy --to=/tmp/rafa-812-effort: `test -d /tmp/rafa-812-effort`';

/** A PREREQUISITES file: an `[auto]` item, which the steps never touch, then `startItems` under a `[start]` heading. */
function prerequisites(...startItems: readonly string[]): string {
  return ['# Prerequisites', '', '## Effort store [auto]', '- [ ] The store reads: `rafa effort schema --check`', '',
    '## Initial setup [start]', ...startItems, '', '## After the merge [human]', '- [ ] Run `rafa self-update`.', ''].join('\n');
}

/** A probe run that passed or failed. */
function probeRun(exitCode: number): ProbeRun {
  return { exitCode, stderr: exitCode === 0
    ? ''
    : 'not there\n', timedOut: false };
}

/** What a case plants and how its fakes answer. */
interface CaseOptions {
  /** The PREREQUISITES file's text; none written when left out. */
  readonly prerequisites?: string;
  /** The exit codes each probe answers in turn, the last one repeated; 1 for a probe left out. */
  readonly probes?: Readonly<Record<string, readonly number[]>>;
  /** The exit code a copy answers; 0 when left out. */
  readonly copyExit?: number | null;
}

/** A planted project and the fakes one case runs with. */
interface Case {
  readonly project: PlantedProject;
  readonly rafaCalls: string[][];
  readonly probeCalls: { probe: string; options: ProbeOptions }[];
  readonly launches: string[][];
  readonly seams: StretchItemSeams;
}

/** A project holding the plan of #812 and, when the case gives one, its PREREQUISITES file. */
function plant(options: CaseOptions = {}): Case {
  const caseDir = realpathSync(mkdtempSync(join(scope, 'case-')));
  const project = plantProject(caseDir, STRETCH_CONFIG);
  mkdirSync(join(project.root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(project.root, PLAN), '# Plan\n\n- [ ] a task\n');
  if (options.prerequisites !== undefined) writeFileSync(join(project.root, PREREQUISITES), options.prerequisites);
  const rafaCalls: string[][] = [];
  const probeCalls: Case['probeCalls'] = [];
  const launches: string[][] = [];
  const seams: StretchItemSeams = {
    runRafa: async (argv) => {
      rafaCalls.push([...argv]);
      return Promise.resolve(options.copyExit === undefined
        ? 0
        : options.copyExit);
    },
    runProbe: async (probe, probeOptions) => {
      const answers = options.probes?.[probe] ?? [1];
      const asked = probeCalls.filter((call) => call.probe === probe).length;
      probeCalls.push({ probe, options: probeOptions });
      return Promise.resolve(probeRun(answers[Math.min(asked, answers.length - 1)] ?? 1));
    },
    launch: (argv) => {
      launches.push([...argv]);
      return null;
    },
    isAlive: () => false,
    gh: () => async () => Promise.reject(new Error('fake gh: not modelled')),
    tracker: () => ({
      kind: 'github',
      get: () => Promise.reject(new Error('fake tracker: not modelled')),
      openIssues: async () => Promise.resolve([]),
      filedIssues: async () => Promise.resolve([]),
    }),
    readDashboard: () => Promise.reject(new Error('fake effort dashboard: not modelled')),
    recheck: () => Promise.reject(new Error('fake recheck: not modelled')),
    git: () => () => ({ ok: false, stdout: '', stderr: 'fake git: not modelled' }),
    sleep: async () => Promise.resolve(),
    now: () => new Date('2026-11-30T09:00:00.000Z'),
    rafa: ['rafa'],
  };
  return { project, rafaCalls, probeCalls, launches, seams };
}

/** Dispatches `stretch item 812` with `flags` in the case's project. */
async function run(planted: Case, flags: readonly string[]): Promise<CapturedRun> {
  const command = createStretchItemCommand(planted.seams);
  return dispatchInProject(['stretch', 'item', '812', ...flags], [STRETCH_SUBJECT], [command], planted.project, { PATH: '/fake/bin' });
}

/** The one `[start]` item of a file holding `item`, parsed. */
function startItem(item: string): MarkdownPrerequisite {
  const [parsed] = parsePrerequisites(prerequisites(item)).filter((entry) => entry.tag === 'start');
  if (parsed === undefined) throw new Error(`no [start] item in ${item}`);
  return parsed;
}

describe('startStepOf', () => {
  it('reads the rafa form in backticks as a copy into .rafa/scratch/, its text without the probe', () => {
    const step = startStepOf(startItem(RAFA_COPY_ITEM));

    expect(step.copy).toEqual({ form: 'rafa', to: '.rafa/scratch/rafa-812-effort' });
    expect(step.why).toBeNull();
    expect(step.probe).toBe(COPY_PROBE);
    expect(step.text).toBe('A scratch copy of the store exists, made with `rafa effort copy --to=.rafa/scratch/rafa-812-effort`');
    expect(copyArgv(step.copy ?? { form: 'bun', to: '' }, ['rafa'])).toEqual(['rafa', 'effort', 'copy', '--to=.rafa/scratch/rafa-812-effort']);
  });

  it('reads the bun form written plain over two lines, and runs it as written', () => {
    const step = startStepOf(startItem(BUN_COPY_ITEM));

    expect(step.copy).toEqual({ form: 'bun', to: '.rafa/scratch/rafa-812-effort' });
    expect(copyArgv(step.copy ?? { form: 'rafa', to: '' }, ['rafa'])).toEqual(['bun', 'src/rafa.ts', 'effort', 'copy', '--to=.rafa/scratch/rafa-812-effort']);
  });

  it('drops a full stop after the path', () => {
    const step = startStepOf(startItem('- [ ] Copied by rafa effort copy --to=.rafa/scratch/s118. Done: `test -d .rafa/scratch/s118`'));

    expect(step.copy).toEqual({ form: 'rafa', to: '.rafa/scratch/s118' });
  });

  it('reads no copy for a path outside .rafa/scratch/, a deeper one, one climbing out, or none named', () => {
    const outside = (to: string): string | null => startStepOf(startItem(`- [ ] Copied: rafa effort copy --to=${to} first: \`true\``)).why;

    expect(outside('/tmp/rafa-812-effort')).toBe('its copy goes to /tmp/rafa-812-effort, outside .rafa/scratch/');
    expect(outside('.rafa/scratch/a/b')).toBe('its copy goes to .rafa/scratch/a/b, outside .rafa/scratch/');
    expect(outside('.rafa/scratch/../store')).toBe('its copy goes to .rafa/scratch/../store, outside .rafa/scratch/');
    expect(outside('.rafa/scratch/')).toBe('its copy goes to .rafa/scratch/, outside .rafa/scratch/');
    expect(startStepOf(startItem(UNKNOWN_ITEM))).toMatchObject({ copy: null, why: 'it names no rafa effort copy' });
  });

  it('reads no copy for an item naming two, or a third form', () => {
    const two = '- [ ] Both: rafa effort copy --to=.rafa/scratch/a and rafa effort copy --to=.rafa/scratch/b: `true`';
    const third = '- [ ] Copied: npx rafa-cli effort copy --to=.rafa/scratch/a, or ./rafa effort copy --to=.rafa/scratch/a: `true`';

    expect(startStepOf(startItem(two))).toMatchObject({ copy: null, why: 'it names 2 copies, and a step runs one' });
    expect(startStepOf(startItem(third)).copy).toBeNull();
  });

  it('reads only the [start] items of a file, in file order', () => {
    const steps = startStepsIn(prerequisites(RAFA_COPY_ITEM, UNKNOWN_ITEM));

    expect(steps.map((step) => step.line)).toEqual([7, 8]);
    expect(steps.map((step) => step.copy?.form ?? null)).toEqual(['rafa', null]);
  });
});

describe('rafa stretch item --dry-run, the [start] steps', () => {
  it('lists each [start] line with its probe before the loop step, and runs nothing, the probes included', async () => {
    const planted = plant({ prerequisites: prerequisites(RAFA_COPY_ITEM, UNKNOWN_ITEM) });

    const outcome = await run(planted, ['--dry-run', '--wait']);

    expect(outcome.exitCode).toBe(0);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.probeCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    const lines = [
      `[start] line 7 of ${PREREQUISITES}: A scratch copy of the store exists`,
      `  probe: ${COPY_PROBE}`,
      '  with --wait, when the probe fails: runs rafa effort copy --to=.rafa/scratch/rafa-812-effort, then the probe again',
      `[start] line 8 of ${PREREQUISITES}: The sibling checkout is clean, after git stash in ../rafa-twin`,
      '  probe: git -C ../rafa-twin diff --quiet',
      '  with --wait, when the probe fails: stops the item, running nothing, as it names no rafa effort copy',
      'RAFA_OUTPUT=events rafa loop start',
    ];
    const at = lines.map((line) => outcome.stdout.indexOf(line));
    expect(at.every((position) => position >= 0), outcome.stdout).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(outcome.stdout).not.toContain('rafa effort schema --check');
  });

  it('says so for a plan with no PREREQUISITES file, and for one with no [start] item', async () => {
    const none = await run(plant(), ['--dry-run']);
    const noStart = await run(plant({ prerequisites: prerequisites() }), ['--dry-run']);

    expect(none.stdout).toContain(`[start] steps: none, as ${PREREQUISITES} is not there`);
    expect(noStart.stdout).toContain(`[start] steps: none in ${PREREQUISITES}`);
  });
});

describe('rafa stretch item --wait, the [start] steps', () => {
  it('runs the rafa copy form when its probe fails, probes again, then reaches the loop', async () => {
    const planted = plant({ prerequisites: prerequisites(RAFA_COPY_ITEM), probes: { [COPY_PROBE]: [1, 0] } });

    const outcome = await run(planted, ['--wait']);

    expect(planted.rafaCalls).toEqual([['rafa', 'effort', 'copy', '--to=.rafa/scratch/rafa-812-effort']]);
    expect(planted.probeCalls.map((call) => [call.probe, call.options.cwd])).toEqual([
      [COPY_PROBE, planted.project.root],
      [COPY_PROBE, planted.project.root],
    ]);
    expect(planted.launches).toHaveLength(1);
    expect(outcome.stdout).toContain(`[start] line 7: probe ${COPY_PROBE} passed`);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('the loop could not start');
  });

  it('runs the bun copy form as written when its probe fails', async () => {
    const planted = plant({ prerequisites: prerequisites(BUN_COPY_ITEM), probes: { [COPY_PROBE]: [1, 0] } });

    await run(planted, ['--wait']);

    expect(planted.rafaCalls).toEqual([['bun', 'src/rafa.ts', 'effort', 'copy', '--to=.rafa/scratch/rafa-812-effort']]);
    expect(planted.launches).toHaveLength(1);
  });

  it('runs nothing for a copy whose probe passes already, and reaches the loop', async () => {
    const planted = plant({ prerequisites: prerequisites(RAFA_COPY_ITEM), probes: { [COPY_PROBE]: [0] } });

    const outcome = await run(planted, ['--wait']);

    expect(planted.rafaCalls).toEqual([]);
    expect(planted.probeCalls).toHaveLength(1);
    expect(planted.launches).toHaveLength(1);
    expect(outcome.stdout).toContain(`[start] line 7: probe ${COPY_PROBE} passed; nothing to run`);
  });

  it('stops the item with exit 2 on a probe still failing after the copy, starting no loop', async () => {
    const planted = plant({ prerequisites: prerequisites(RAFA_COPY_ITEM), probes: { [COPY_PROBE]: [1] } });

    const outcome = await run(planted, ['--wait']);

    expect(outcome.exitCode).toBe(2);
    expect(planted.rafaCalls).toHaveLength(1);
    expect(planted.probeCalls).toHaveLength(2);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain(`the [start] line 7 of ${PREREQUISITES} still fails its probe ${COPY_PROBE}`
      + ' after rafa effort copy --to=.rafa/scratch/rafa-812-effort: exited 1: not there. No loop was started.');
  });

  it('stops the item with exit 2 on a copy that ends non-zero, probing no second time', async () => {
    const planted = plant({ prerequisites: prerequisites(RAFA_COPY_ITEM), copyExit: 3 });

    const outcome = await run(planted, ['--wait']);

    expect(outcome.exitCode).toBe(2);
    expect(planted.probeCalls).toHaveLength(1);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain('ended with exit code 3. No loop was started.');
  });

  it('stops the item with exit 1 on an unknown step whose probe fails, printing it and running nothing', async () => {
    const planted = plant({ prerequisites: prerequisites(UNKNOWN_ITEM, RAFA_COPY_ITEM) });

    const outcome = await run(planted, ['--wait']);

    expect(outcome.exitCode).toBe(1);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.probeCalls.map((call) => call.probe)).toEqual(['git -C ../rafa-twin diff --quiet']);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain(`the [start] line 7 of ${PREREQUISITES} fails its probe git -C ../rafa-twin diff --quiet`
      + ' (exited 1: not there), and it names no rafa effort copy, so it is not run:\n'
      + '  The sibling checkout is clean, after git stash in ../rafa-twin\n'
      + 'Run it by hand, then this line again. Nothing was run and no loop was started.');
  });

  it('stops the item with exit 1 on a copy to a path outside .rafa/scratch/, running nothing', async () => {
    const planted = plant({ prerequisites: prerequisites(OUTSIDE_ITEM) });

    const outcome = await run(planted, ['--wait']);

    expect(outcome.exitCode).toBe(1);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain('its copy goes to /tmp/rafa-812-effort, outside .rafa/scratch/, so it is not run');
  });

  it('lets an unknown step whose probe passes through, running nothing for it', async () => {
    const planted = plant({ prerequisites: prerequisites(UNKNOWN_ITEM), probes: { 'git -C ../rafa-twin diff --quiet': [0] } });

    await run(planted, ['--wait']);

    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toHaveLength(1);
  });

  it('stops the item with exit 1 on a [start] item with no probe, probing nothing', async () => {
    const planted = plant({ prerequisites: prerequisites('- [ ] Copy the store with rafa effort copy --to=.rafa/scratch/x first') });

    const outcome = await run(planted, ['--wait']);

    expect(outcome.exitCode).toBe(1);
    expect(planted.probeCalls).toEqual([]);
    expect(planted.rafaCalls).toEqual([]);
    expect(planted.launches).toEqual([]);
    expect(outcome.stderr).toContain(`${PREREQUISITES} holds 1 malformed [auto] or [start] item(s)`);
  });

  it('reads no [start] step without --wait or --dry-run, leaving them to the loop\'s preflight', async () => {
    const planted = plant({ prerequisites: prerequisites(UNKNOWN_ITEM) });

    await run(planted, []);

    expect(planted.probeCalls).toEqual([]);
    expect(planted.launches).toHaveLength(1);
  });
});

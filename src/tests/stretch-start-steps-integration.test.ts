/**
 * An integration test for the `[start]` steps of `rafa stretch item`
 * (#1663) and the help of the flags and action added beside them, every
 * line dispatched over the core roster. The help lines go through
 * `dispatch` over `CORE_REGISTRY` with `renderHelp` handed in, as
 * `src/rafa.ts` does.
 *
 * The fixture is a planted project holding a plan of #812 and its
 * `PREREQUISITES-<stub>.md`, with one `[start]` line naming a scratch
 * store copy and one naming no rafa line.
 *
 *  - `--dry-run` runs the registered command with its real seams. Each
 *    probe writes a marker file through a shell builtin before it fails,
 *    so a probe the dry run ran would leave its marker; the control runs
 *    one through `runShellProbe` and finds it.
 *  - The same line under `--wait`, over fake processes, is the control for
 *    the stop the listing names: the copy runs, and the unknown line stops
 *    the item before the loop. The real command is not driven here, as it
 *    would start `rafa` and a loop on a regression.
 */
import type { CapturedRun, PlantedProject } from './cli-capture.js';
import type { StretchItemSeams } from '../commands/stretch/item.js';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { PROBE_TIMEOUT_MS, runShellProbe } from '@open-tomato/rafa/preflight/run';

import { dispatch } from '../cli/dispatch.js';
import { renderHelp } from '../cli/help.js';
import { CORE_COMMANDS, CORE_REGISTRY, CORE_SUBJECTS } from '../commands/index.js';
import { createStretchItemCommand, defaultStretchItemSeams } from '../commands/stretch/item.js';

import { dispatchInProject, expectExit, plantProject } from './cli-capture.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-start-integration-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** A config pointing `pr.base` at stretch 4. */
const STRETCH_CONFIG = 'version: 1\npr:\n  base: stretch/4\n';

/** The plan of #812, kept by the item, so no plan create runs. */
const PLAN = '.rafa/plans/PLAN-rafa-812-pit-readings.md';

/** The PREREQUISITES file beside it. */
const PREREQUISITES = '.rafa/plans/PREREQUISITES-rafa-812-pit-readings.md';

/** The marker each probe writes when it runs, under the project root. */
const COPY_MARKER = 'copy-probed';
const UNKNOWN_MARKER = 'unknown-probed';

const COPY_PROBE = `: > ${COPY_MARKER}; test -d .rafa/scratch/rafa-812-effort`;
const UNKNOWN_PROBE = `: > ${UNKNOWN_MARKER}; test -f sibling-is-clean`;

const COPY_TEXT = 'A scratch copy of the store exists, made with `rafa effort copy --to=.rafa/scratch/rafa-812-effort`';
const UNKNOWN_TEXT = 'The sibling checkout is clean, after git stash in ../rafa-twin';

/** The fixture file: the two `[start]` lines are its lines 7 and 8, between an `[auto]` and a `[human]` item. */
const PREREQUISITES_TEXT = [
  '# Prerequisites',
  '',
  '## Effort store [auto]',
  '- [ ] The store reads: `rafa effort schema --check`',
  '',
  '## Initial setup [start]',
  `- [ ] ${COPY_TEXT}: \`${COPY_PROBE}\``,
  `- [ ] ${UNKNOWN_TEXT}: \`${UNKNOWN_PROBE}\``,
  '',
  '## After the merge [human]',
  '- [ ] Run `rafa self-update`.',
  '',
].join('\n');

/** A project holding the plan of #812 and its PREREQUISITES file. */
function plant(): PlantedProject {
  const project = plantProject(realpathSync(mkdtempSync(join(scope, 'case-'))), STRETCH_CONFIG);
  mkdirSync(join(project.root, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(project.root, PLAN), '# Plan\n\n- [ ] a task\n');
  writeFileSync(join(project.root, PREREQUISITES), PREREQUISITES_TEXT);
  return project;
}

/** What `<words> --help` prints, the renderer `src/rafa.ts` hands the dispatcher among the options. */
async function helpOf(...words: readonly string[]): Promise<CapturedRun> {
  const out: string[] = [];
  const err: string[] = [];
  const { exitCode } = await dispatch([...words, '--help'], {
    registry: CORE_REGISTRY,
    renderHelp,
    env: {},
    stdout: { write: (chunk) => out.push(chunk) > 0 },
    stderr: { write: (chunk) => err.push(chunk) > 0 },
  });
  return { exitCode, stdout: out.join(''), stderr: err.join('') };
}

/** The lines of one headed block of a help text, up to the next blank line. */
function helpBlock(help: string, heading: string): string[] {
  const lines = help.split('\n');
  const at = lines.indexOf(heading);
  expect(at, `help holds the ${heading} block`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(at + 1);
  const end = rest.indexOf('');
  return end === -1
    ? rest
    : rest.slice(0, end);
}

/** The name and type of each flag a help text lists under `Flags:`. */
function listedFlags(help: string): string[] {
  return helpBlock(help, 'Flags:')
    .map((line) => /^ {2}(--[\w-]+) +(\w+)$/.exec(line))
    .flatMap((match) => match === null
      ? []
      : [`${match[1] ?? ''} ${match[2] ?? ''}`]);
}

describe('rafa stretch item --dry-run over a plan with [start] lines', () => {
  it('lists the scratch copy line and the unknown line before the loop step, naming the stop, and runs neither', async () => {
    const project = plant();

    const outcome = await dispatchInProject(
      ['stretch', 'item', '812', '--dry-run'],
      CORE_SUBJECTS,
      CORE_COMMANDS,
      project,
      { PATH: '/fake/bin' },
    );

    expectExit(outcome, 0);
    const expected = [
      `keep ${PLAN}, written by an earlier plan create`,
      `[start] line 7 of ${PREREQUISITES}: ${COPY_TEXT}`,
      `  probe: ${COPY_PROBE}`,
      '  with --wait, when the probe fails: runs rafa effort copy --to=.rafa/scratch/rafa-812-effort, then the probe again',
      `[start] line 8 of ${PREREQUISITES}: ${UNKNOWN_TEXT}`,
      `  probe: ${UNKNOWN_PROBE}`,
      '  with --wait, when the probe fails: stops the item, running nothing, as it names no rafa effort copy',
      `RAFA_OUTPUT=events rafa loop start --plan=${PLAN}`,
      'dry run: would start the loop of #812 for stretch/4; nothing was run',
    ];
    const at = expected.map((line) => outcome.stdout.indexOf(line));
    expect(at.filter((position) => position < 0), outcome.stdout).toEqual([]);
    expect(at).toEqual([...at].sort((left, right) => left - right));
    expect(outcome.stdout.match(/\[start\] line /g)).toHaveLength(2);
    expect(existsSync(join(project.root, COPY_MARKER))).toBe(false);
    expect(existsSync(join(project.root, UNKNOWN_MARKER))).toBe(false);
    expect(existsSync(join(project.root, '.rafa', 'scratch'))).toBe(false);
    expect(existsSync(join(project.root, '.rafa', 'stretch'))).toBe(false);
  });

  it('would leave a marker for a probe that ran, the control of the reading above', async () => {
    const project = plant();

    const probed = await runShellProbe(COPY_PROBE, { cwd: project.root, env: { PATH: '/usr/bin:/bin' }, timeoutMs: PROBE_TIMEOUT_MS });

    expect(probed.exitCode).toBe(1);
    expect(existsSync(join(project.root, COPY_MARKER))).toBe(true);
  });

  it('stops under --wait at the unknown line, after the scratch copy, starting no loop', async () => {
    const project = plant();
    const ran: string[][] = [];
    const probed: string[] = [];
    const launched: string[][] = [];
    const seams: StretchItemSeams = {
      ...defaultStretchItemSeams(),
      runRafa: async (argv) => {
        ran.push([...argv]);
        return Promise.resolve(0);
      },
      // The copy's probe passes once the copy has run; the unknown line's never does.
      runProbe: async (probe) => {
        probed.push(probe);
        const exitCode = probe === COPY_PROBE && ran.length > 0
          ? 0
          : 1;
        return Promise.resolve({ exitCode, stderr: '', timedOut: false });
      },
      launch: (argv) => {
        launched.push([...argv]);
        return null;
      },
    };

    const outcome = await dispatchInProject(
      ['stretch', 'item', '812', '--wait'],
      CORE_SUBJECTS,
      [createStretchItemCommand(seams)],
      project,
      { PATH: '/fake/bin' },
    );

    expectExit(outcome, 1);
    expect(ran).toEqual([['rafa', 'effort', 'copy', '--to=.rafa/scratch/rafa-812-effort']]);
    expect(probed).toEqual([COPY_PROBE, COPY_PROBE, UNKNOWN_PROBE]);
    expect(launched).toEqual([]);
    expect(outcome.stderr).toContain(`the [start] line 8 of ${PREREQUISITES} fails its probe ${UNKNOWN_PROBE}`);
    expect(outcome.stderr).toContain(`so it is not run:\n  ${UNKNOWN_TEXT}\n`);
    expect(outcome.stderr).toContain('Nothing was run and no loop was started.');
  });
});

describe('the help of the stretch item and ci flags', () => {
  it('lists --refresh and --checks-wait under rafa stretch item --help', async () => {
    const outcome = await helpOf('stretch', 'item');

    expectExit(outcome, 0);
    const flags = listedFlags(outcome.stdout);
    expect(flags).toContain('--refresh boolean');
    expect(flags).toContain('--checks-wait string');
  });

  it('lists rerun among the actions of rafa ci --help', async () => {
    const outcome = await helpOf('ci');

    expectExit(outcome, 0);
    const actions = helpBlock(outcome.stdout, 'Actions:').flatMap((line) => /^ {2}([\w-]+) /.exec(line)?.[1] ?? []);
    expect(actions).toEqual(['status', 'rerun']);
  });

  it('lists --wait and --timeout under rafa ci status --help', async () => {
    const outcome = await helpOf('ci', 'status');

    expectExit(outcome, 0);
    const flags = listedFlags(outcome.stdout);
    expect(flags).toContain('--wait boolean');
    expect(flags).toContain('--timeout string');
  });
});

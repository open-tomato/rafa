/**
 * Tests for the route a `plan create` run resolves its spec through
 * (`src/commands/plan/spec-route.ts`): the candidate rule `--spec`
 * looks a file up with, the refusal a line naming no source gets, and
 * what the resolution is handed.
 *
 * The routes themselves are driven elsewhere and this file drives none
 * of them again: `packages/rafa-board/src/board/spec-source-roadmap.test.ts` walks the
 * roadmap and `packages/rafa-board/src/board/plan-spec.test.ts` runs the board checks over
 * planted `gh` and `git` runners. What is measured here is the half that is the
 * COMMAND's — that the words reach `readSpecSourceFlags`, that the
 * `findSpec` handed over is this module's candidate rule and not the
 * bare path, and that both offers are handed over rather than left out,
 * which is the difference between an unlabelled issue being offered the
 * label and being refused.
 *
 * The resolution is a seam ({@link SpecRouteSeams}), so those cases
 * read the options a route was built with instead of reaching GitHub.
 * The control for the seam is the `--spec` case beside them, which runs
 * the REAL `resolvePlanSpec` over a planted file: it answers the spec,
 * which no stub could have done, and it spawns nothing, because the
 * file route calls neither runner.
 *
 * Two mutations of the module were driven on 2026-09-21, each restored
 * from a scratch copy and verified with `shasum -c`, against 14 pass
 * and 0 fail either side:
 *
 *  - `findSpec` handed over as the path typed, rather than the
 *    candidate rule: 12 pass and 2 fail, the wiring case and the
 *    `--spec` control, which then looked for the spec at the root
 *    alone.
 *  - `offerReady` handed over as null, as a run with no terminal gets:
 *    13 pass and 1 fail, the offers case alone.
 */
import type { SpecRouteSeams } from './spec-route.js';
import type { AlternativeOffer } from '@open-tomato/rafa-board/board/blocked-line';
import type { PlanSpecOptions, PlanSpecResolution, ReadyOffer } from '@open-tomato/rafa-board/board/plan-spec';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { noSourceMessage, SOURCE_REFUSAL_EXIT } from '@open-tomato/rafa-board/board/spec-source';

import { findSpec, handedPath, resolveCreateSpec, specCandidates, usageRefusal } from './spec-route.js';

/** A scratch directory of this file's own. */
const tempRoot = mkdtempSync(join(tmpdir(), 'rafa-spec-route-'));

/** Where snapshots live and where a `--spec` file is looked for, as a project configures it. */
const SPECS_DIR = join('.rafa', 'specs');

/** A spec body the planner is never handed here; only its presence is read. */
const SPEC = '# Spec: a route probe\n\nNothing to build.\n';

let planted = 0;

/** Plants a project root holding a spec at each of `paths`, relative to the root. */
function plant(...paths: readonly string[]): string {
  planted += 1;
  const repoRoot = join(tempRoot, `run-${String(planted)}`);
  mkdirSync(join(repoRoot, SPECS_DIR), { recursive: true });
  for (const path of paths) writeFileSync(join(repoRoot, path), SPEC, 'utf8');
  return repoRoot;
}

/** What a thrown `CommandExit` carried. */
async function refusal(run: () => Promise<unknown>): Promise<CommandExit> {
  try {
    await run();
  } catch (error) {
    if (error instanceof CommandExit) return error;
    throw error;
  }
  throw new Error('expected a CommandExit, and the call answered instead');
}

/** A resolution that records what it was asked and answers a stopped run. */
function recording(): { seams: SpecRouteSeams; asked: () => PlanSpecOptions } {
  let taken: PlanSpecOptions | null = null;
  const stopped: PlanSpecResolution = { outcome: 'stopped', reason: 'dry-run' };
  const offerReady: ReadyOffer = () => Promise.resolve(true);
  const offerAlternative: AlternativeOffer = () => Promise.resolve(true);

  return {
    seams: {
      resolve: (options) => {
        taken = options;
        return Promise.resolve(stopped);
      },
      makeReadyOffer: () => offerReady,
      makeAlternativeOffer: () => offerAlternative,
    },
    asked: () => {
      if (taken === null) throw new Error('the resolution was never asked');
      return taken;
    },
  };
}

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('where --spec looks for its file', () => {
  it('reads a relative name against the root, then under the specs directory', () => {
    expect(specCandidates('my-feature.md', SPECS_DIR))
      .toEqual(['my-feature.md', join(SPECS_DIR, 'my-feature.md')]);
  });

  it('gives an absolute name its one candidate', () => {
    expect(specCandidates('/repo/specs/my-feature.md', SPECS_DIR)).toEqual(['/repo/specs/my-feature.md']);
  });

  it('drops a second candidate spelled as the first, which a specs directory of the root itself makes', () => {
    expect(specCandidates('my-feature.md', '.')).toEqual(['my-feature.md']);
  });

  it('keeps the path written from the root first, so it reads as it did before specs.dir was read', () => {
    expect(specCandidates(join(SPECS_DIR, 'my-feature.md'), SPECS_DIR))
      .toEqual([join(SPECS_DIR, 'my-feature.md'), join(SPECS_DIR, SPECS_DIR, 'my-feature.md')]);
  });

  it('answers the file at the root as it was typed', () => {
    const repoRoot = plant('my-feature.md');

    expect(findSpec(repoRoot, 'my-feature.md', SPECS_DIR)).toBe('my-feature.md');
  });

  it('answers the one under the specs directory when the root holds none', () => {
    const repoRoot = plant(join(SPECS_DIR, 'my-feature.md'));

    expect(findSpec(repoRoot, 'my-feature.md', SPECS_DIR)).toBe(join(SPECS_DIR, 'my-feature.md'));
  });

  it('refuses a spec in neither, naming both paths it looked at', () => {
    const repoRoot = plant();

    try {
      findSpec(repoRoot, 'missing.md', SPECS_DIR);
      throw new Error('expected a CommandExit, and the call answered instead');
    } catch (error) {
      expect(error).toBeInstanceOf(CommandExit);
      expect((error as CommandExit).exitCode).toBe(1);
      expect((error as CommandExit).message).toBe(
        `❌ Spec file not found: ${resolve(repoRoot, 'missing.md')}, or ${resolve(repoRoot, SPECS_DIR, 'missing.md')}`,
      );
    }
  });
});

describe('where --spec looks when the checkout defers its state to another folder', () => {
  it('answers a file under the specs directory absolute, under the state root, over the checkout\'s own copy', () => {
    const repoRoot = plant(join(SPECS_DIR, 'my-feature.md'));
    const stateRoot = plant(join(SPECS_DIR, 'my-feature.md'));
    const found = join(stateRoot, SPECS_DIR, 'my-feature.md');

    expect(findSpec(repoRoot, 'my-feature.md', SPECS_DIR, stateRoot)).toBe(found);
    expect(findSpec(repoRoot, join(SPECS_DIR, 'my-feature.md'), SPECS_DIR, stateRoot)).toBe(found);
    // The specs directory as `plan create` and `plan needs` hand it, placed already.
    expect(findSpec(repoRoot, 'my-feature.md', join(stateRoot, SPECS_DIR), stateRoot)).toBe(found);
  });

  it('answers a file outside .rafa/ as it was typed, off the checkout and never off the state root', () => {
    const repoRoot = plant('my-feature.md');
    const stateRoot = plant('my-feature.md', 'other.md');

    expect(findSpec(repoRoot, 'my-feature.md', SPECS_DIR, stateRoot)).toBe('my-feature.md');
    expect(() => findSpec(repoRoot, 'other.md', SPECS_DIR, stateRoot)).toThrow(
      `❌ Spec file not found: ${resolve(repoRoot, 'other.md')}, or ${resolve(stateRoot, SPECS_DIR, 'other.md')}`,
    );
  });

  it('answers the same relative path as with no state root when the two are one folder, as in an island', () => {
    const repoRoot = plant(join(SPECS_DIR, 'my-feature.md'));

    expect(findSpec(repoRoot, 'my-feature.md', SPECS_DIR, repoRoot)).toBe(join(SPECS_DIR, 'my-feature.md'));
  });

  it('hands a path on as written unless the two roots place it apart', () => {
    const roots = { root: '/checkout', stateRoot: '/main' };

    expect(handedPath(roots, '.rafa/specs')).toBe('/main/.rafa/specs');
    expect(handedPath(roots, 'specs')).toBe('specs');
    expect(handedPath(roots, '/elsewhere/specs')).toBe('/elsewhere/specs');
    expect(handedPath({ root: '/main', stateRoot: '/main' }, './.rafa/specs')).toBe('./.rafa/specs');
  });

  it('hands the resolution both roots and a findSpec over them, the checkout alone when no state root is named', async () => {
    const repoRoot = plant();
    const stateRoot = plant(join(SPECS_DIR, 'my-feature.md'));
    const options = { args: ['--next'], repoRoot, specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [] };
    const deferring = recording();
    const unset = recording();

    await resolveCreateSpec({ ...options, stateRoot }, deferring.seams);
    await resolveCreateSpec(options, unset.seams);

    expect(deferring.asked()).toMatchObject({ repoRoot, stateRoot });
    expect(deferring.asked().findSpec('my-feature.md')).toBe(join(stateRoot, SPECS_DIR, 'my-feature.md'));
    expect(unset.asked()).toMatchObject({ repoRoot, stateRoot: repoRoot });
  });
});

describe('the refusal a line naming no source gets', () => {
  it('carries the usage, its flags and where a --spec file is looked for', () => {
    expect(usageRefusal(SPECS_DIR)).toBe([
      'Usage: rafa plan create (--spec=<file>.md | --issue=<n> | --next[=<roadmap-issue>])',
      '  [--stub=<name>] [--no-progress] [--refresh] [--dry-run] [--skip-review] [--no-comment] [--accept-refs]',
      noSourceMessage(SPECS_DIR),
    ].join('\n'));
  });

  it('is thrown before any resolution when the line names no source', async () => {
    const { seams } = recording();

    const thrown = await refusal(() => resolveCreateSpec({
      args: ['--stub=rafa-63'],
      repoRoot: plant(),
      specsDir: SPECS_DIR,
      roadmapIssue: null,
      trustedAuthors: [],
    }, seams));

    expect(thrown.exitCode).toBe(SOURCE_REFUSAL_EXIT);
    expect(thrown.message).toBe(usageRefusal(SPECS_DIR));
  });
});

describe('what the resolution is handed', () => {
  it('carries the source the line named with its two flags, and the config the run resolved', async () => {
    const repoRoot = plant();
    const { seams, asked } = recording();

    const answer = await resolveCreateSpec({
      args: ['--issue=63', '--refresh', '--dry-run'],
      repoRoot,
      specsDir: SPECS_DIR,
      roadmapIssue: 31,
      trustedAuthors: ['octocat'],
    }, seams);

    expect(answer.outcome).toBe('stopped');
    expect(asked().request).toEqual({ kind: 'issue', issue: 63 });
    expect([asked().refresh, asked().dryRun]).toEqual([true, true]);
    expect([asked().repoRoot, asked().specsDir]).toEqual([repoRoot, SPECS_DIR]);
    expect([asked().roadmapIssue, asked().trustedAuthors]).toEqual([31, ['octocat']]);
  });

  it('hands over board.relationships as the config resolved it, and leaves the key out when none was given', async () => {
    const native = recording();
    const unset = recording();
    const options = { args: ['--next', '--dry-run'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: 31, trustedAuthors: [] };

    await resolveCreateSpec({ ...options, relationships: 'native' }, native.seams);
    await resolveCreateSpec(options, unset.seams);

    expect(native.asked().relationships).toBe('native');
    // `toEqual` ignores a key set to undefined, so the key itself is looked for.
    expect(Object.keys(unset.asked())).not.toContain('relationships');
  });

  it('hands over the trust.linkHosts lists as the config resolved them, and leaves the key out when none were given', async () => {
    const listed = recording();
    const unset = recording();
    const options = { args: ['--next', '--dry-run'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: 31, trustedAuthors: [] };
    const linkHosts = { own: ['github.com'], wellKnown: ['bun.sh'], private: ['lab.example'] };

    await resolveCreateSpec({ ...options, linkHosts }, listed.seams);
    await resolveCreateSpec(options, unset.seams);

    expect(listed.asked().linkHosts).toEqual(linkHosts);
    expect(Object.keys(unset.asked())).not.toContain('linkHosts');
  });

  it('hands over the candidate rule as findSpec, not the path as typed', async () => {
    const repoRoot = plant(join(SPECS_DIR, 'my-feature.md'));
    const { seams, asked } = recording();

    await resolveCreateSpec({
      args: ['--spec=my-feature.md'],
      repoRoot,
      specsDir: SPECS_DIR,
      roadmapIssue: null,
      trustedAuthors: [],
    }, seams);

    expect(asked().findSpec('my-feature.md')).toBe(join(SPECS_DIR, 'my-feature.md'));
    expect(() => asked().findSpec('missing.md')).toThrow(CommandExit);
  });

  it('hands over both offers, so an unlabelled issue is offered the label', async () => {
    const { seams, asked } = recording();

    await resolveCreateSpec({
      args: ['--next'],
      repoRoot: plant(),
      specsDir: SPECS_DIR,
      roadmapIssue: null,
      trustedAuthors: [],
    }, seams);

    expect(asked().offerReady).toBeFunction();
    expect(asked().offerAlternative).toBeFunction();
  });

  it('hands over the null a run with no terminal makes, rather than leaving the offer out', async () => {
    const { seams, asked } = recording();
    const unasked: SpecRouteSeams = { ...seams, makeReadyOffer: () => null, makeAlternativeOffer: () => null };

    await resolveCreateSpec({
      args: ['--next'],
      repoRoot: plant(),
      specsDir: SPECS_DIR,
      roadmapIssue: null,
      trustedAuthors: [],
    }, unasked);

    expect(asked().offerReady).toBeNull();
    expect(asked().offerAlternative).toBeNull();
  });
});

describe('the issues a --next walk passes over', () => {
  it('hands them to the resolution as given', async () => {
    const route = recording();
    const passOver = new Map([[20, 'feat/rafa-20-x']]);

    await resolveCreateSpec({ args: ['--next'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [], passOver }, route.seams);

    expect(route.asked().passOver).toBe(passOver);
  });

  it('leaves the key out for a run that passes nothing over', async () => {
    const route = recording();

    await resolveCreateSpec({ args: ['--next'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [] }, route.seams);

    expect(Object.keys(route.asked())).not.toContain('passOver');
  });
});

describe('the branch template a --next walk reads claims under', () => {
  it('hands naming.branch to the resolution as given', async () => {
    const route = recording();

    await resolveCreateSpec({ args: ['--next'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [], branchTemplate: 'work/{stub}' }, route.seams);

    expect(route.asked().branchTemplate).toBe('work/{stub}');
  });

  it('leaves the key out for a run given no template, the control for the case above', async () => {
    const route = recording();

    await resolveCreateSpec({ args: ['--next'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [] }, route.seams);

    expect(Object.keys(route.asked())).not.toContain('branchTemplate');
  });
});

describe('the stretch rules a board route appends', () => {
  /** The rules file as the reader answers it. */
  const RULES = { path: '.rafa/stretch/112/rules.md', text: '- one rule\n' };

  it('reads the rules on --issue and hands them to the resolution', async () => {
    const route = recording();
    let reads = 0;
    const readRules = (): typeof RULES => {
      reads += 1;
      return RULES;
    };

    await resolveCreateSpec({ args: ['--issue=63'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [], readRules }, route.seams);

    expect(route.asked().rules).toBe(RULES);
    expect(reads).toBe(1);
  });

  it('never reads the rules on --spec, which writes no snapshot', async () => {
    const route = recording();
    const readRules = (): never => {
      throw new Error('the --spec route read the rules');
    };

    await resolveCreateSpec({ args: ['--spec=x.md'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [], readRules }, route.seams);

    expect(Object.keys(route.asked())).not.toContain('rules');
  });

  it('leaves the key out when the reader answers none, or none was handed, the control', async () => {
    const none = recording();
    const unset = recording();
    const options = { args: ['--next'], repoRoot: plant(), specsDir: SPECS_DIR, roadmapIssue: null, trustedAuthors: [] };

    await resolveCreateSpec({ ...options, readRules: () => null }, none.seams);
    await resolveCreateSpec(options, unset.seams);

    expect(Object.keys(none.asked())).not.toContain('rules');
    expect(Object.keys(unset.asked())).not.toContain('rules');
  });
});

describe('the --spec route through the resolution the command uses', () => {
  it('answers the spec found under the specs directory, with no issue to publish on', async () => {
    const repoRoot = plant(join(SPECS_DIR, 'my-feature.md'));

    const answer = await resolveCreateSpec({
      args: ['--spec=my-feature.md'],
      repoRoot,
      specsDir: SPECS_DIR,
      roadmapIssue: null,
      trustedAuthors: [],
    });

    expect(answer.outcome).toBe('spec');
    if (answer.outcome !== 'spec') throw new Error('expected a resolved spec');
    expect(answer.spec.path).toBe(join(SPECS_DIR, 'my-feature.md'));
    expect(answer.spec.issue).toBeNull();
    expect(answer.gate).toBeNull();
  });
});

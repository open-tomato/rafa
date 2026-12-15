import type { ReleaseStep, ReleaseStepEntry } from './step-cases.js';
import type { UnitDecision } from './tag-units.js';
import type { ReleaseTagUnit, TagInputs } from './tag.js';

import { describe, expect, it } from 'bun:test';

import { RELEASE_TAG_USAGE, refusal, renderNothingToTag } from './tag-output.js';

/** The step of a tagged refusal, placed at the project root. */
const STATUS_STEP: ReleaseStep = {
  command: 'rafa release status',
  why: 'shows the version file, the changelog and the tags side by side',
  case: 'tag-tagged',
};

/** A step no refusal reason gave. */
const WORKSPACES_STEP: ReleaseStep = {
  command: 'check the workspaces field of package.json',
  why: 'the packages are read from it',
  case: null,
};

describe('the refusal of rafa release tag', () => {
  it('prints each sentence, the steps under Next:, and the usage, with no skill line by default', () => {
    expect(refusal(['v1.2.0 already names 1.2.0'], [STATUS_STEP]).message).toBe([
      '❌ v1.2.0 already names 1.2.0',
      'Next:',
      '  rafa release status — shows the version file, the changelog and the tags side by side',
      `Usage: ${RELEASE_TAG_USAGE}`,
    ].join('\n'));
  });

  it('follows a step with a case by its skill line under hints.skills, and a step with none by nothing', () => {
    expect(refusal(['refused'], [STATUS_STEP, WORKSPACES_STEP], true).message).toBe([
      '❌ refused',
      'Next:',
      '  rafa release status — shows the version file, the changelog and the tags side by side',
      '    skill: rafa-release › tag-tagged',
      '  check the workspaces field of package.json — the packages are read from it',
      `Usage: ${RELEASE_TAG_USAGE}`,
    ].join('\n'));
  });

  it('prints a step two refused units gave once, and no Next: heading over no steps', () => {
    const twice = refusal(['a', 'a', 'b'], [STATUS_STEP, STATUS_STEP], true).message.split('\n');

    expect(twice.filter((line) => line.startsWith('  rafa release status'))).toHaveLength(1);
    expect(twice.filter((line) => line.startsWith('❌'))).toEqual(['❌ a', '❌ b']);
    expect(refusal(['refused']).message).toBe(`❌ refused\nUsage: ${RELEASE_TAG_USAGE}`);
  });

  it('exits 1', () => {
    expect(refusal(['refused']).exitCode).toBe(1);
  });
});

describe('the lines of a run with nothing to tag', () => {
  /** A unit whose decision is `decision`; the readings are never read by the rendering. */
  function unit(name: string | null, decision: UnitDecision): ReleaseTagUnit {
    return { package: name, dir: null, inputs: {} as TagInputs, decision, followUps: [] };
  }

  /** The root, a tag already naming its version. */
  const ROOT = unit(null, { kind: 'skipped', reason: 'tagged', message: 'v1.0.0 already names 1.0.0, so there is nothing to tag' });

  /** A package, a tag already naming its version. */
  const PLUGIN = unit('@scope/plugin', {
    kind: 'skipped',
    reason: 'tagged',
    message: '@scope/plugin@0.2.0 already names 0.2.0, so there is nothing to tag',
  });

  /** A package never released. */
  const UI = unit('@scope/ui', { kind: 'skipped', reason: 'unreleased', message: '@scope/ui has never been released' });

  /** The step of the tagged case as json mode carries it, with no skill line. */
  const STATUS_ENTRY: ReleaseStepEntry = { ...STATUS_STEP, skill: null };

  it('prints no ❌ line and no usage line', () => {
    const lines = renderNothingToTag([ROOT, PLUGIN], [STATUS_ENTRY]);

    expect(lines.filter((line) => line.startsWith('❌'))).toEqual([]);
    expect(lines.filter((line) => line.includes('Usage:'))).toEqual([]);
  });

  it('prints one Tagged line per unit a tag holds, then the step under Next:', () => {
    expect(renderNothingToTag([ROOT, PLUGIN], [STATUS_ENTRY])).toEqual([
      'Tagged: v1.0.0 already names 1.0.0, so there is nothing to tag.',
      'Tagged: @scope/plugin@0.2.0 already names 0.2.0, so there is nothing to tag.',
      'Next:',
      '  rafa release status — shows the version file, the changelog and the tags side by side',
    ]);
  });

  it('names a unit never released as Skipped, not Tagged', () => {
    expect(renderNothingToTag([ROOT, UI], [])).toEqual([
      'Tagged: v1.0.0 already names 1.0.0, so there is nothing to tag.',
      'Skipped: @scope/ui has never been released.',
    ]);
  });

  it('follows the step by the skill line its entry names, and by none when it names none', () => {
    const skilled: ReleaseStepEntry = { ...STATUS_STEP, skill: 'rafa-release › tag-tagged' };

    expect(renderNothingToTag([ROOT], [skilled]).slice(1)).toEqual([
      'Next:',
      '  rafa release status — shows the version file, the changelog and the tags side by side',
      '    skill: rafa-release › tag-tagged',
    ]);
    expect(renderNothingToTag([ROOT], [STATUS_ENTRY]).filter((line) => line.includes('skill:'))).toEqual([]);
  });
});

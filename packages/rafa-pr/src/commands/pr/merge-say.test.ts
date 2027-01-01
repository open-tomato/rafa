/**
 * Tests for where the lines of `rafa pr merge` go (`merge-say.ts`), and for
 * the helpers that report through it: handed a `say`, each gives it the
 * typed message and leaves `info` alone. What each writes through `info`
 * alone is held by the helper's own file.
 */
import type { MergeReport } from './merge-say.js';
import type { GitResult, GitRunner, PullRequests } from '../../pr/index.js';
import type { Message, Output } from '@open-tomato/rafa/ports';

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { prMerged, prNotMerged } from '../../output/messages.js';
import { readUnchecked } from '../../pr/unchecked.js';

import { cleanUpAfterMerge, reportFollowUps } from './merge-cleanup.js';
import { reportTo, sayMerge } from './merge-say.js';
import { commentIfUnchecked } from './merge-unchecked.js';

const scratch = mkdtempSync(join(tmpdir(), 'rafa-merge-say-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A report keeping what each of its two ways was handed. */
function kept(): { readonly report: MergeReport; readonly infos: string[]; readonly said: Message[] } {
  const infos: string[] = [];
  const said: Message[] = [];
  return {
    infos,
    said,
    report: {
      info: (message) => void infos.push(message),
      say: (message) => void said.push(message),
    },
  };
}

/** Each message's name beside its summary. */
function named(said: readonly Message[]): readonly (readonly string[])[] {
  return said.map(({ name, summary }) => [name, summary]);
}

/** Refuses a warning: no case here earns one. */
function warn(message: string): never {
  throw new Error(`an unexpected warning: ${message}`);
}

describe('sayMerge', () => {
  it('says the message through say, and leaves info alone', () => {
    const { report, infos, said } = kept();
    const message = prNotMerged();

    sayMerge(report, message);

    expect(said).toEqual([message]);
    expect(infos).toEqual([]);
  });

  it('hands info the summary where there is no say', () => {
    const { report: { info }, infos } = kept();

    sayMerge({ info }, prMerged({ number: 41, base: 'main', method: 'squash' }));

    expect(infos).toEqual(['Merged #41 into main (squash).']);
  });
});

describe('reportTo', () => {
  /** An output keeping its `info`, `warn` and `say` calls, that refuses every other. */
  class KeptOutput {
    readonly calls: string[] = [];

    info(message: string): void {
      this.calls.push(`info ${message}`);
    }

    warn(message: string): void {
      this.calls.push(`warn ${message}`);
    }
  }

  it('writes a message as its summary on an output that has no say, and warns beside it', () => {
    const output = new KeptOutput();
    const { info, say, warn: warned } = reportTo(output as unknown as Output);

    say(prNotMerged());
    info('a line');
    warned('a warning');

    expect(output.calls).toEqual(['info Nothing was merged.', 'info a line', 'warn a warning']);
  });

  it('hands the message whole to an output that has one', () => {
    const output = new KeptOutput();
    const said: Message[] = [];
    const message = prNotMerged();

    reportTo(Object.assign(output, { say: (each: Message) => void said.push(each) }) as unknown as Output).say(message);

    expect(said).toEqual([message]);
    expect(output.calls).toEqual([]);
  });
});

describe('the helpers, handed a say', () => {
  const ok = (stdout = ''): GitResult => ({ ok: true, stdout, stderr: '' });
  const merged = { number: 41, headRefName: 'feat/x', baseRefName: 'main' };

  /** Git holding the branch on origin and not here, whose first pull needs its one retry. */
  function retriedGit(): GitRunner {
    let pulls = 0;
    return (args) => {
      if (args[0] === 'ls-remote') return ok('abc\trefs/heads/feat/x\n');
      if (args[0] === 'show-ref') return { ok: false, stdout: '', stderr: '' };
      if (args[0] !== 'pull') return ok();
      pulls += 1;
      return pulls === 1
        ? { ok: false, stdout: '', stderr: 'fatal: Cannot fast-forward to multiple branches.' }
        : ok();
    };
  }

  it('says each clean-up step and what is ready', () => {
    const { report, infos, said } = kept();

    cleanUpAfterMerge(retriedGit(), merged, { base: null, keep: [], keepBranch: false }, { ...report, warn });

    expect(said.map(({ name }) => name)).toEqual([
      'pr.step-done',
      'pr.step-retried',
      'pr.step-done',
      'pr.step-skipped',
      'pr.step-done',
      'pr.step-done',
      'pr.ready-on-base',
    ]);
    expect(said.at(-1)?.data).toEqual({
      base: 'main',
      branch: 'feat/x',
      remote: 'origin',
      local: false,
      onRemote: true,
      heldAt: null,
    });
    expect(infos).toEqual([]);
  });

  it('says why a branch is kept', () => {
    const { report, infos, said } = kept();

    cleanUpAfterMerge(() => ok(), merged, { base: null, keep: [], keepBranch: true }, { ...report, warn });

    expect(named(said).at(-1)).toEqual([
      'pr.branch-kept',
      'main is checked out and pulled; feat/x is kept locally and on origin, since --keep-branch was given.',
    ]);
    expect(infos).toEqual([]);
  });

  it('says the heading and one message for each follow-up', () => {
    writeFileSync(join(scratch, 'package.json'), JSON.stringify({ name: '@open-tomato/rafa', version: '1.2.3' }));
    const { report, infos, said } = kept();

    reportFollowUps({
      root: scratch,
      home: scratch,
      base: 'main',
      release: {
        releaseEnabled: false,
        releaseVersionFile: 'package.json',
        releaseChangelog: 'CHANGELOG.md',
        releaseFragments: '.changes',
        releaseStrategy: 'semver-by-level',
        releaseHeading: '## {version}',
        prVersionCollision: 'report',
        dangerousAcceptVersionCollision: false,
        releasePackageFragments: 'allow',
        releaseMoveLock: false,
      },
    }, () => ok(), report.info, report.say);

    expect(named(said)).toEqual([
      ['pr.follow-ups', 'Follow-ups:'],
      ['pr.follow-up', '   rafa self-update — 1.2.3 is not installed as this machine\'s rafa runtime'],
    ]);
    expect(infos).toEqual([]);
  });

  it('says the comment it posted, with its url', async () => {
    const { report, infos, said } = kept();
    const url = 'https://github.com/o/r/pull/41#issuecomment-1';
    const pulls = { comment: () => Promise.resolve({ url }) } as unknown as PullRequests;
    const unchecked = { workflowCount: 0, baseWorkflows: null, reading: readUnchecked(41, 0, null), yes: true };

    expect(await commentIfUnchecked(pulls, 41, unchecked, { ...report, warn })).toBe(url);

    expect(said.map(({ name, data }) => [name, data])).toEqual([['pr.commented', { number: 41, url }]]);
    expect(infos).toEqual([]);
  });
});

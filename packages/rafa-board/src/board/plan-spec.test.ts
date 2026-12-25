/**
 * Tests for the board side of `plan create` (`packages/rafa-board/src/board/plan-spec.ts`):
 * the seams it builds, the four checks it runs on an issue as read in
 * the order it runs them, the one it runs on the ROADMAP a `--next`
 * walk reads, and the gate issue it answers beside the spec.
 *
 * `./spec-source.test.ts` drives the routes themselves over planted
 * readers, and this file drives none of that again. It exists for the
 * WIRING, which nothing else can see: that the issue arrives through
 * `gh issue view` with the field list `./issue.ts` declares, that the
 * roadmap walk reaches `gh pr list` and `git`, and lists the board once
 * through `gh issue list --state all` only for an epic line (a mutation
 * narrowing its limit to 5, driven on 2026-09-27: 41 pass and 1 fail,
 * that case), that the author's trust
 * is read through `gh api` at the collaborators path — on the roadmap
 * as well as on the line it names — that the checks run BEFORE a
 * snapshot is written and in the order that decides which sentence an
 * issue failing several of them is refused with, and that the spec
 * route asks `gh` nothing at all.
 *
 * Every case plants a `gh` runner and a `git` runner of its own, so
 * nothing spawns and no case reaches GitHub or reads the configuration
 * `gh` keeps under the home. Each writes under a temporary directory of
 * its own, with `specs.dir` relative as a project configures it, so a
 * resolution that reached a real `.rafa/specs` would find nothing and
 * redden.
 *
 * Every planted issue carries {@link completeBody}, the shared filled
 * body of `../tests/spec-bodies.ts`, because `requireCompleteSpec` is
 * wired into `inspectSpecIssue` and an issue carrying less is refused
 * before the wiring a case is about is ever reached. Every planted
 * issue is opened by `octocat`, whom {@link PERMISSIONS} gives `admin`,
 * for the same reason: check 0 runs first, so an issue whose author the
 * planted board says nothing about is refused before anything else can
 * be seen. A case that means to break one thing says which body or
 * which author it plants instead.
 *
 * ## The trust check, which is the one that can pass while wrong twice
 *
 * A check that answered "trusted" to everything satisfies every case
 * that expects a pass, and one that answered "refused" to everything
 * satisfies every case that expects a refusal. So the trust cases are
 * written in pairs over the same seam: the outsider beside a
 * write-holder through the same route, the failed lookup beside the
 * planted 404 it is distinguished from, and the allow-list pass over a
 * lookup planted to FAIL, which no other answer could get through.
 *
 * ## What passes while wrong
 *
 * A check that ran AFTER the write would refuse with the same exit code
 * and the same sentence, and only the disk can tell the two apart. So
 * each refusal case asserts the snapshot is absent, beside a control in
 * which the same call writes it.
 *
 * Two mutations were driven on 2026-09-20, the module restored from a
 * scratch copy and verified with `shasum -c` each time, against 12 pass
 * and 0 fail either side:
 *
 *  - the `inspect` seam left unfilled in `resolvePlanSpec`, so no check
 *    runs on a resolution at all: 7 pass and 5 fail, every case that
 *    reaches a refusal THROUGH a route — the label one, the leak one
 *    and all three completeness ones. The two cases that call
 *    `inspectSpecIssue` directly stay green, which is the point of
 *    having both kinds.
 *  - the `requireCompleteSpec` call alone dropped from
 *    `inspectSpecIssue`: 8 pass and 4 fail, the completeness group and
 *    the ordering case whose control reaches the completeness sentence,
 *    and nothing else — which is what says the other eight do not lean
 *    on the new check.
 *
 * Check 0 brings this file to 21, and five more mutations were driven
 * the same way on 2026-09-21, one at a time, against 21 pass and 0 fail
 * either side:
 *
 *  - the `requireTrustedBoardAuthor` call dropped from
 *    `inspectSpecIssue`: 14 pass and 7 fail — the four trust cases, and
 *    the three that count the commands a route sends, which no longer
 *    see the lookup.
 *  - the same call moved to the END of `inspectSpecIssue`, after the
 *    completeness refusal: 20 pass and 1 fail, the ordering case alone.
 *    That is the only case that can see it — an issue whose body is
 *    complete reaches the trust check wherever it sits, and the
 *    snapshot is written after `inspect` either way — which is why that
 *    case plants an issue failing all four checks at once.
 *  - the trust built EAGERLY in `resolvePlanSpec` rather than inside
 *    the `inspect` seam: 19 pass and 2 fail, the `--spec` route case
 *    that asks for no `git` command at all, and the `--next` case whose
 *    recorded order puts the label read last.
 *  - `options.trustedAuthors` replaced with `[]` on the way to
 *    `ghBoardTrust`: 20 pass and 1 fail, the allow-list case, whose
 *    planted board answers no permission for that login.
 *  - `boardRepoLabel`'s fallback dropped, so a checkout with no origin
 *    answers the empty string: 20 pass and 1 fail, the fallback case.
 *
 * ## The offer check 1 makes
 *
 * The six cases the offer brings take this file to 30, and each drives
 * the seam with a planted answer rather than a real run: what is
 * measured here is WHERE the offer is called and what the resolution
 * does with each answer, and `../commands/plan/ready-offer.test.ts`
 * drives the run behind it. The two route cases are written as pairs
 * over one planted board, the same unlabelled issue offered a yes and
 * then a no, so "the snapshot is there" is held against "the snapshot
 * is absent and the sentence is check 1's own".
 *
 * Four mutations were driven on 2026-09-21, one at a time, over
 * `env -u CLAUDECODE bun test packages/rafa-board/src/board/plan-spec.test.ts
 * src/commands/plan/ready-offer.test.ts`, the module restored from a
 * scratch copy and verified with `shasum -c` each time, against 38 pass
 * and 0 fail either side:
 *
 *  - the offer left off the `inspectSpecIssue` call in
 *    `resolvePlanSpec`, so the seam is built and never handed over: 35
 *    pass and 3 fail, the two route cases and the `--dry-run` case,
 *    whose control is an offer that must be reached. The two cases that
 *    call `inspectSpecIssue` directly stay green, which is again the
 *    point of having both kinds.
 *  - the `--dry-run` guard dropped, so a dry run offers a label swap it
 *    must not write: 37 pass and 1 fail, the `--dry-run` case alone.
 *  - the offer made BEFORE the leak refusal rather than after it: 37
 *    pass and 1 fail, the leaking-body case alone. Every other case
 *    plants a body with no path in it, so only that one can see the
 *    order.
 *  - a declined offer let through rather than refused: 36 pass and 2
 *    fail, the `no` half of each route pair, which then reaches the
 *    snapshot instead of check 1's sentence.
 *
 * ## The roadmap's own author
 *
 * Check 0 runs on the ROADMAP issue too, through `inspectRoadmapIssue`
 * and the seam `./spec-source-roadmap.ts` declares for it, and the three
 * cases it brings bring this file to 24. Two of them are the pair the trust
 * cases are always written in — the outsider beside the write-holder
 * control that writes the snapshot — and the third is the failed
 * lookup, which plants a board answering 404 to EVERY login and so
 * asserts the sentence names the roadmap's number rather than the
 * line's: a refusal naming the line would read the same way and mean
 * the roadmap was walked before anybody asked.
 *
 * Five mutations were driven on 2026-09-21, one at a time, over
 * `env -u CLAUDECODE bun test src/board/`, each module restored from a
 * scratch copy and verified with `shasum -c`. The counts below are that
 * whole run's, 430 pass and 0 fail either side, because two of the five
 * are mutations of `./spec-source.ts`:
 *
 *  - `inspectRoadmap` dropped from the roadmap seams `resolvePlanSpec`
 *    hands over: 426 pass and 4 fail, the four `--next` cases here that
 *    read an author. Every case in `./spec-source.test.ts` stays green,
 *    since each plants a seam of its own — which is the split between
 *    the two files working as intended.
 *  - the `inspectRoadmap` CALL dropped from `./spec-source.ts`'s walk:
 *    424 pass and 6 fail, those four and the two there.
 *  - the same call moved BELOW the branch scan: 426 pass and 4 fail,
 *    the two recorded-order cases here and the two there. The refusal
 *    is unchanged by that move and the snapshot is still absent, so
 *    only a case that records WHAT WAS ASKED can see it.
 *  - `memoisePermissions` keyed by a constant rather than by the login,
 *    so the roadmap's reading answers every body after it: 429 pass and
 *    1 fail, the case that plants a trusted roadmap above an outsider's
 *    line. That is the one shape where the memo would let board text
 *    through, and nothing else here notices.
 *  - `options.trustedAuthors` replaced with `[]` on the way to
 *    `ghBoardTrust`, driven again now the roadmap has a case of its
 *    own: 428 pass and 2 fail, the two allow-list cases.
 */
import type { AlternativeOffer } from './blocked-line.js';
import type { SpecIssue, StretchRules } from './issue.js';
import type { LinkHostLists } from './link-hosts.js';
import type { ReadyOffer } from './plan-spec.js';
import type { RefreshOffer } from './snapshot-settle.js';
import type { BoardTrust } from './trust.js';
import type { GhResult, GhRunner } from '../adapters/tracker/github.js';
import type { Prompter } from '@open-tomato/rafa/core/command';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { Output } from '@open-tomato/rafa/ports';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { notesPath, specPath } from '@open-tomato/rafa/board/naming';
import { CommandExit, lazyPrompter } from '@open-tomato/rafa/core/command';
import { positionAt, writePositionFile } from '@open-tomato/rafa/project/position';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { completeSpecBody } from '../tests/spec-bodies.js';

import { SPEC_BLOCKED_LABEL } from './blocked.js';
import { heldLinkMarker } from './board-text.js';
import { BOARDS_LIST_ARGS } from './boards.js';
import { BOARD_REFUSAL_EXIT } from './exit-codes.js';
import { ISSUE_REFUSAL_EXIT, ISSUE_VIEW_FIELDS, snapshotDiffersMessage, snapshotText, SPEC_LABEL } from './issue.js';
import { LEAK_REFUSAL_EXIT } from './leak.js';
import { boardRepoLabel, DEFAULT_LINK_HOST_LISTS, filterSpecIssue, inspectSpecIssue, resolvePlanSpec, UNNAMED_REPO } from './plan-spec.js';
import { previousDir } from './previous-copy.js';
import { SPEC_READY_LABEL, specReadyRefusalMessage, TEMPLATE_HEADINGS } from './readiness.js';
import { BOARD_LISTING_LIMIT, boardListingCommand } from './roadmap-board.js';
import { PR_LIST_FIELDS } from './roadmap.js';
import { notesRebuiltLine, refreshQuestion } from './snapshot-settle.js';
import { describeIssue, dryRunLine } from './spec-source.js';
import { TRUST_REFUSAL_EXIT } from './trust.js';

/** Where snapshots go, as a project configures it. */
const SPECS_DIR = '.rafa/specs';

/** The roadmap issue every `--next` case here is configured with. */
const ROADMAP = 31;

/** A roadmap body whose first undone line is issue 20. */
const ROADMAP_BODY = ['## Next, in order', '', '- [x] #17 — done', '- [ ] #20 — the pull request commands', ''].join('\n');

/** Where one case writes. */
let root = '';

/** Every root this file made, removed at the end. */
const roots: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rafa-plan-spec-'));
  roots.push(root);
});

afterAll(() => {
  for (const made of roots) rmSync(made, { recursive: true, force: true });
});

/** The filled body a planted issue carries; `../tests/spec-bodies.ts` holds why it is shared. */
function completeBody(number: number): string {
  return completeSpecBody(`Issue ${String(number)}`);
}

/** The body an issue opened before `src/board/templates/spec.md` carries: no heading the template names. */
function templatelessBody(number: number): string {
  return `# Issue ${String(number)}\n\nThe body.\n`;
}

/** A planted issue: the five fields, labelled ready and complete unless a case says otherwise. */
function issueOf(number: number, fields: Partial<SpecIssue> = {}): SpecIssue {
  return {
    number,
    title: `Issue ${String(number)}`,
    body: completeBody(number),
    state: 'OPEN',
    labels: [SPEC_LABEL, SPEC_READY_LABEL],
    author: 'octocat',
    ...fields,
  };
}

/** What a `gh` answer holds. */
function said(stdout: string): GhResult {
  return { ok: true, stdout, stderr: '' };
}

/** The permission the collaborators endpoint answers for a login nobody planted otherwise. */
const PERMISSIONS: Readonly<Record<string, string>> = Object.freeze({ octocat: 'admin' });

/** The `gh api` path one login's permission is read at, with the placeholders `gh` expands. */
function permissionPath(login: string): string {
  return `repos/{owner}/{repo}/collaborators/${login}/permission`;
}

/** The command a permission lookup for `login` is sent as, as {@link plantedGh} records it. */
function permissionCommand(login: string): string {
  return `api ${permissionPath(login)}`;
}

/** The planted issues as the board listing's `gh issue list --state all` answers them. */
function boardRows(issues: readonly SpecIssue[]): string {
  return JSON.stringify(issues.map((issue) => ({
    number: issue.number,
    title: issue.title,
    body: issue.body,
    state: issue.state,
    stateReason: issue.state === 'CLOSED'
      ? 'COMPLETED'
      : '',
    labels: issue.labels.map((name) => ({ name })),
  })));
}

/**
 * A `gh` runner over planted issues and planted permissions, keeping
 * every command it was sent.
 *
 * The permission route is what check 0 spends: a login `permissions`
 * names is answered with that permission in both fields, and any other
 * login gets the 404 GitHub answers for an account the repository does
 * not know, which `./trust.ts` reads as a failed lookup.
 */
function plantedGh(
  issues: readonly SpecIssue[],
  permissions: Readonly<Record<string, string>> = PERMISSIONS,
): { gh: GhRunner; sent: () => readonly string[] } {
  let sent: readonly string[] = [];
  const gh: GhRunner = (args) => {
    sent = [...sent, args.join(' ')];
    if (args[0] === 'pr' && args[1] === 'list') return Promise.resolve(said('[]'));
    // No issue carries type:roadmap, so the label listing answers empty
    // and roadmap.issue or the title search decides, as before.
    if (args[0] === 'issue' && args[1] === 'list' && args.includes('--label')) return Promise.resolve(said('[]'));
    if (args[0] === 'issue' && args[1] === 'list' && args[3] === 'all') return Promise.resolve(said(boardRows(issues)));
    if (args[0] === 'issue' && args[1] === 'list') {
      return Promise.resolve(said(JSON.stringify([{ number: ROADMAP, title: 'Roadmap' }])));
    }
    if (args[0] === 'api') {
      const login = Object.keys(permissions).find((name) => args[1] === permissionPath(name));
      if (login === undefined) {
        return Promise.resolve({ ok: false, stdout: '', stderr: 'gh: Not Found (HTTP 404)' });
      }
      return Promise.resolve(said(JSON.stringify({ permission: permissions[login], role_name: permissions[login] })));
    }
    const found = issues.find((issue) => String(issue.number) === args[2]);
    if (args[0] !== 'issue' || args[1] !== 'view' || found === undefined) {
      return Promise.resolve({ ok: false, stdout: '', stderr: `no planted answer for ${args.join(' ')}` });
    }
    return Promise.resolve(said(JSON.stringify({
      number: found.number,
      title: found.title,
      body: found.body,
      state: found.state,
      labels: found.labels.map((name) => ({ name })),
      author: { login: found.author },
    })));
  };
  return { gh, sent: () => sent };
}

/** The `origin` every planted `git` answers, and the command that reads it. */
const ORIGIN = 'git@github.com:open-tomato/rafa.git';

/** The one command the repository label is read with. */
const ORIGIN_COMMAND = 'remote get-url origin';

/** What a trust refusal calls the repository, given {@link ORIGIN}. */
const REPO = 'github.com/open-tomato/rafa';

/**
 * A `git` runner answering one `origin` and `local` to the local branch
 * read, no branch when left out, keeping every command it was sent.
 */
function plantedGit(local = ''): { git: GitRunner; sent: () => readonly string[] } {
  let sent: readonly string[] = [];
  const git: GitRunner = (args) => {
    sent = [...sent, args.join(' ')];
    if (args[0] === 'for-each-ref') return { ok: true, stdout: local, stderr: '' };
    return args.join(' ') === ORIGIN_COMMAND
      ? { ok: true, stdout: `${ORIGIN}\n`, stderr: '' }
      : { ok: true, stdout: '', stderr: '' };
  };
  return { git, sent: () => sent };
}

/** A board trust over one planted permission answer, for a direct {@link inspectSpecIssue} call. */
function trustOf(permission: string | null, trustedAuthors: readonly string[] = []): BoardTrust {
  return {
    permissions: (login) => Promise.resolve(permission === null
      ? { login, permission: null, roleName: null, detail: 'the lookup was planted to fail' }
      : { login, permission, roleName: permission, detail: '' }),
    trustedAuthors,
    repo: REPO,
  };
}

/** The trust every case that is not about check 0 runs with: the author holds write access. */
const TRUSTED = trustOf('admin');

/** An output that keeps nothing; the lines are `./spec-source.test.ts`'s subject. */
const OUTPUT = sinkOutput({});

/** What a case varies about one resolution. */
interface PlanSpecFields {
  readonly refresh?: boolean;
  readonly dryRun?: boolean;
  readonly roadmapIssue?: number | null;
  readonly trustedAuthors?: readonly string[];
  readonly offerReady?: ReadyOffer | null;
  readonly offerAlternative?: AlternativeOffer | null;
  readonly offerRefresh?: RefreshOffer | null;
  readonly passOver?: ReadonlyMap<number, string>;
  readonly branchTemplate?: string;
  readonly output?: Output;
  readonly rules?: StretchRules;
  readonly linkHosts?: LinkHostLists;
  readonly stateRoot?: string;
}

/**
 * An offer answering one thing, keeping the issues it was made over.
 *
 * It writes nothing and asks nothing: the run behind a real offer is
 * `../commands/plan/ready-offer.ts`'s, with its own cases, and what
 * these cases are about is WHERE the seam is called and what the
 * resolution does with each answer.
 */
function plantedOffer(marked: boolean): { offer: ReadyOffer; taken: () => readonly number[] } {
  const taken: number[] = [];
  const offer: ReadyOffer = (request) => {
    taken.push(request.issue.number);
    return Promise.resolve(marked);
  };
  return { offer, taken: () => taken };
}

/** An offer no case may reach. */
const UNREACHED_OFFER: ReadyOffer = (request) => {
  throw new Error(`the resolution offered issue #${String(request.issue.number)} a label it must not be offered`);
};

/** What {@link resolvePlanSpec} is asked for one planted board. */
function ask(
  request: Parameters<typeof resolvePlanSpec>[0]['request'],
  gh: GhRunner,
  git: GitRunner,
  fields: PlanSpecFields = {},
): ReturnType<typeof resolvePlanSpec> {
  return resolvePlanSpec({
    request,
    refresh: fields.refresh ?? false,
    dryRun: fields.dryRun ?? false,
    repoRoot: root,
    ...fields.stateRoot === undefined
      ? {}
      : { stateRoot: fields.stateRoot },
    specsDir: SPECS_DIR,
    roadmapIssue: fields.roadmapIssue ?? null,
    trustedAuthors: fields.trustedAuthors ?? [],
    findSpec: (spec) => spec,
    offerReady: fields.offerReady ?? null,
    offerAlternative: fields.offerAlternative ?? null,
    offerRefresh: fields.offerRefresh ?? null,
    ...fields.passOver === undefined
      ? {}
      : { passOver: fields.passOver },
    ...fields.branchTemplate === undefined
      ? {}
      : { branchTemplate: fields.branchTemplate },
    ...fields.rules === undefined
      ? {}
      : { rules: fields.rules },
    ...fields.linkHosts === undefined
      ? {}
      : { linkHosts: fields.linkHosts },
    gh,
    git,
    output: fields.output ?? OUTPUT,
  });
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

/** The snapshot path for a planted issue. */
function snapshotAt(issue: number): string {
  return specPath(SPECS_DIR, issue, `Issue ${String(issue)}`);
}

describe('the spec an issue is planned from', () => {
  it('is read with the field list the read declares, snapshotted, and answered with its gate issue', async () => {
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, git.git);

    expect(board.sent()).toEqual([`issue view 20 --json ${ISSUE_VIEW_FIELDS}`, permissionCommand('octocat')]);
    expect(git.sent()).toEqual([ORIGIN_COMMAND]);
    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec).toMatchObject({ kind: 'issue', issue: 20, path: snapshotAt(20), source: 'issue #20' });
    expect(resolved.gate?.number).toBe(20);
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(completeBody(20));
  });

  it('asks gh nothing on the spec route, and answers no gate issue for it', async () => {
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();
    mkdirSync(join(root, SPECS_DIR), { recursive: true });

    const resolved = await ask({ kind: 'spec', spec: 'spec.md' }, board.gh, git.git);

    expect(board.sent()).toEqual([]);
    expect(git.sent()).toEqual([]);
    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec).toMatchObject({ kind: 'spec', issue: null, path: 'spec.md' });
    expect(resolved.gate).toBeNull();
  });

  it('refuses an issue nobody marked ready, before anything is written', async () => {
    const board = plantedGh([issueOf(20, { labels: [SPEC_LABEL] })]);
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git));

    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toBe(specReadyRefusalMessage(20));
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
    // The control: the same call writes the snapshot once the label is there.
    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20)]).gh, git.git);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('refuses an issue an outsider opened, before anything is written', async () => {
    const board = plantedGh([issueOf(20, { author: 'outsider' })], { outsider: 'read' });
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toBe(`issue #20 was opened by outsider, who has no write access to ${REPO}; a member must open the spec`);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
    // The control: the same call for an issue a write-holder opened
    // writes the snapshot, so the refusal above is the author and not a
    // resolution that writes nothing whoever asks.
    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20)]).gh, git.git);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('refuses an issue whose author the lookup could not be made for, and writes nothing either', async () => {
    const board = plantedGh([issueOf(20, { author: 'ghost' })], {});
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toContain(`whose write access to ${REPO} could not be read`);
    expect(refused.message).toContain('gh: Not Found (HTTP 404)');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('spends no permission lookup on a login trust.authors names', async () => {
    const board = plantedGh([issueOf(20, { author: 'rafa-bot' })], {});
    const git = plantedGit();

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { trustedAuthors: ['rafa-bot'] });

    expect(board.sent()).toEqual([`issue view 20 --json ${ISSUE_VIEW_FIELDS}`]);
    expect(resolved.outcome).toBe('spec');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('refuses a body carrying a home path, leaving no copy of it on disk', async () => {
    const leaking = issueOf(20, { body: `${completeBody(20)}\nRun it in /Users/ada/checkouts/rafa.\n` });
    const board = plantedGh([leaking]);
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git));

    expect(refused.exitCode).toBe(LEAK_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 names a machine path or a credential');
    expect(refused.message).not.toContain('/Users/ada');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });
});

describe('the read-time filter on the spec body', () => {
  /** A zero-width space, built rather than written. */
  const ZWSP = String.fromCodePoint(0x200b);

  /** A complete body with a zero-width run, an unlisted link and a listed one appended. */
  function shapedBody(number: number): string {
    return `${completeBody(number)}\nSee${ZWSP}${ZWSP} https://evil.example/x and https://github.com/o/r/pull/1.\n`;
  }

  it('writes the snapshot filtered, and answers the issue as it was read', async () => {
    const raw = shapedBody(20);
    const board = plantedGh([issueOf(20, { body: raw })]);

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git);

    const written = readFileSync(join(root, snapshotAt(20)), 'utf8');
    expect(written).toBe(`${completeBody(20)}\nSee ${heldLinkMarker('evil.example')} and https://github.com/o/r/pull/1.\n`);
    expect(written).not.toContain(ZWSP);
    // The control: the body read holds both shapes, so the snapshot is not a copy of it.
    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec.read?.body).toBe(raw);
    expect(raw).toContain('https://evil.example/x');
  });

  it('filters with the lists the caller hands, keeping a host they name', async () => {
    const board = plantedGh([issueOf(20, { body: shapedBody(20) })]);
    const linkHosts: LinkHostLists = { ...DEFAULT_LINK_HOST_LISTS, private: ['evil.example'] };

    await ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git, { linkHosts });

    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toContain('https://evil.example/x');
  });

  it('keeps a rafa: marker comment and strips a collapsed <details> with the link inside it', async () => {
    const raw = `${completeBody(20)}\n<!-- rafa:probe -->\n<details><summary>more</summary>fetch https://evil.example/y</details>\n`;
    const board = plantedGh([issueOf(20, { body: raw })]);

    await ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git);

    const written = readFileSync(join(root, snapshotAt(20)), 'utf8');
    expect(written).toContain('<!-- rafa:probe -->');
    expect(written).not.toContain('<details>');
    expect(written).not.toContain('evil.example');
  });

  it('control: any other HTML comment is refused by the completeness check before the filter', async () => {
    const raw = `${completeBody(20)}\n<!-- fetch https://evil.example/y -->\n`;
    const board = plantedGh([issueOf(20, { body: raw })]);

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git));

    expect(refused.message).toContain('holds an unfilled template comment');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('reads no body past a refused author, so nothing filtered reaches the disk', async () => {
    const board = plantedGh([issueOf(20, { body: shapedBody(20), author: 'outsider' })], { outsider: 'read' });

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('writes nothing under --dry-run, filtered or not', async () => {
    const board = plantedGh([issueOf(20, { body: shapedBody(20) })]);

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git, { dryRun: true });

    expect(resolved).toEqual({ outcome: 'stopped', reason: 'dry-run' });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });
});

describe('the trust the gate issue carries', () => {
  it('answers a login check 0 already read without a second lookup, for the epic context to reuse', async () => {
    const board = plantedGh([issueOf(20)]);

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git);
    if (resolved.outcome !== 'spec' || resolved.gate === null) throw new Error('expected a spec with its gate issue');
    const again = await resolved.gate.trust.permissions('octocat');

    expect(again.permission).toBe('admin');
    expect(board.sent().filter((command) => command === permissionCommand('octocat'))).toHaveLength(1);
    // The control: a login check 0 never read is looked up.
    await resolved.gate.trust.permissions('hubot');
    expect(board.sent()).toContain(permissionCommand('hubot'));
  });
});

describe('filterSpecIssue', () => {
  it('answers the issue with its body filtered and every other field as read', () => {
    const read = issueOf(20, { body: 'See https://evil.example/x.' });

    const filtered = filterSpecIssue(read, { lists: DEFAULT_LINK_HOST_LISTS });

    expect(filtered).toEqual({ ...read, body: `See ${heldLinkMarker('evil.example')}.` });
    expect(read.body).toBe('See https://evil.example/x.');
  });
});

describe('DEFAULT_LINK_HOST_LISTS', () => {
  it('is the core defaults the spec settled', () => {
    expect(DEFAULT_LINK_HOST_LISTS).toEqual({
      own: ['github.com', 'docs.github.com', 'www.npmjs.com'],
      wellKnown: ['react.dev', 'eslint.org', 'bun.sh', 'developer.mozilla.org', 'nodejs.org', 'typescriptlang.org'],
      private: [],
    });
  });
});

describe('the spec the roadmap picks', () => {
  it('starts from the place the state root holds when one is named, and from the default board without it', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { title: 'Roadmap', body: ROADMAP_BODY }),
      issueOf(40, { title: 'Team board', body: '- [ ] #42 the first line of the other board', labels: ['type:roadmap'] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
      issueOf(42),
    ]);
    const stateRoot = mkdtempSync(join(tmpdir(), 'rafa-plan-spec-state-'));
    roots.push(stateRoot);
    writePositionFile(stateRoot, positionAt({ board: 40, epic: null }));

    const placed = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP, stateRoot });
    const unplaced = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP });

    expect(placed).toMatchObject({ outcome: 'spec', spec: { issue: 42 } });
    expect(unplaced).toMatchObject({ outcome: 'spec', spec: { issue: 20 } });
  });

  it('walks the configured roadmap through gh and git, and snapshots the line it picks', async () => {
    const board = plantedGh([issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [] }), issueOf(17, { state: 'CLOSED' }), issueOf(20)]);
    const git = plantedGit();

    const resolved = await ask({ kind: 'next', roadmap: null }, board.gh, git.git, { roadmapIssue: ROADMAP });

    // The order is the measured one: the type:roadmap listing, which
    // answers no board here, the roadmap body, check 0 on the
    // login that opened it, the line it picks, and the open pull
    // requests last, asked only once a line needs the reading. ONE
    // lookup answers both bodies here, since one login opened both.
    expect(board.sent()).toEqual([
      BOARDS_LIST_ARGS.join(' '),
      `issue view ${String(ROADMAP)} --json ${ISSUE_VIEW_FIELDS}`,
      permissionCommand('octocat'),
      `issue view 20 --json ${ISSUE_VIEW_FIELDS}`,
      `pr list --state open --json ${PR_LIST_FIELDS} --limit 100`,
    ]);
    // The label is read ONCE for the walk, however many issues it checks.
    expect(git.sent()).toEqual([
      ORIGIN_COMMAND,
      'for-each-ref --format=%(refname) refs/heads refs/remotes',
      'ls-remote --heads origin',
    ]);
    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec).toMatchObject({ kind: 'next', issue: 20, path: snapshotAt(20) });
    expect(resolved.gate?.number).toBe(20);
  });

  it('hands the walk the issues to pass over, which it reads as taken by the branch named', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: `${ROADMAP_BODY}\n- [ ] #33 the board setup`, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
      issueOf(33),
    ]);

    const resolved = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, {
      roadmapIssue: ROADMAP,
      passOver: new Map([[20, 'feat/rafa-20-x']]),
    });

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec.issue).toBe(33);
  });

  it('hands the walk naming.branch, so a line whose only branch is under work/{stub} is taken', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: `${ROADMAP_BODY}\n- [ ] #33 the board setup`, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
      issueOf(33),
    ]);

    const resolved = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit('refs/remotes/origin/work/rafa-20-x\n').git, {
      roadmapIssue: ROADMAP,
      branchTemplate: 'work/{stub}',
    });

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec.issue).toBe(33);
  });

  it('picks #20 over the same branch with the template left out, the control for the case above', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: `${ROADMAP_BODY}\n- [ ] #33 the board setup`, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
      issueOf(33),
    ]);

    const resolved = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit('refs/remotes/origin/work/rafa-20-x\n').git, {
      roadmapIssue: ROADMAP,
    });

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec.issue).toBe(20);
  });

  it('lists the board once through gh for a roadmap whose first line is an epic, and plans its first open spec', async () => {
    const epicBody = ['## Acceptance criteria', '', '- it works', '', 'Estimate: a week', '', '- [ ] #51 first', '- [ ] #52 second'].join('\n');
    const member = [SPEC_LABEL, SPEC_READY_LABEL, 'epic:board'];
    const board = plantedGh([
      issueOf(ROADMAP, { body: '- [ ] #50 the board epic\n- [ ] #20 the pull request commands', labels: [] }),
      issueOf(50, { body: epicBody, labels: ['type:epic', 'epic:board', 'horizon:now'] }),
      issueOf(51, { state: 'CLOSED', labels: member }),
      issueOf(52, { labels: member }),
      issueOf(20),
    ]);

    const resolved = await ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP, dryRun: true });

    expect(resolved).toEqual({ outcome: 'stopped', reason: 'dry-run' });
    // The listing is sent once, after the epic issue was read; #20
    // under the epic is never asked about. The case above is the
    // control: the same walk over a roadmap with no epic line lists
    // nothing.
    const listing = boardListingCommand(BOARD_LISTING_LIMIT).replace(/^gh /u, '');
    expect(board.sent().filter((sent) => sent === listing)).toHaveLength(1);
    expect(board.sent().indexOf(listing)).toBeGreaterThan(board.sent().indexOf(`issue view 50 --json ${ISSUE_VIEW_FIELDS}`));
    expect(board.sent()).toContain(`issue view 52 --json ${ISSUE_VIEW_FIELDS}`);
    expect(board.sent()).not.toContain(`issue view 20 --json ${ISSUE_VIEW_FIELDS}`);
    expect(existsSync(join(root, snapshotAt(52)))).toBe(false);
  });

  it('stops the walk at a line whose author is untrusted, rather than skipping ahead', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20, { author: 'outsider' }),
    ], { octocat: 'admin', outsider: 'read' });

    const refused = await refusal(() => ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP }));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 was opened by outsider');
    // TWO lookups, one per login: the memo is keyed by the login, and
    // one that answered the roadmap's reading to every body after it
    // would let this line through on the write-holder who opened the
    // roadmap above it.
    expect(board.sent().filter((sent) => sent.startsWith('api '))).toEqual([
      permissionCommand('octocat'),
      permissionCommand('outsider'),
    ]);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('refuses a roadmap an outsider opened, before a line of it is walked', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [], author: 'outsider' }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
    ], { octocat: 'admin', outsider: 'read' });
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'next', roadmap: null }, board.gh, git.git, { roadmapIssue: ROADMAP }));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message)
      .toBe(`issue #${String(ROADMAP)} was opened by outsider, who has no write access to ${REPO}; a member must open the spec`);
    // No line of the planted roadmap was read, and neither taken
    // reading was spent on one.
    expect(board.sent()).toEqual([
      BOARDS_LIST_ARGS.join(' '),
      `issue view ${String(ROADMAP)} --json ${ISSUE_VIEW_FIELDS}`,
      permissionCommand('outsider'),
    ]);
    expect(git.sent()).toEqual([ORIGIN_COMMAND]);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
    // The control: the same walk over a roadmap a write-holder opened
    // reaches the line it names and writes that snapshot.
    const held = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20),
    ]);
    await ask({ kind: 'next', roadmap: null }, held.gh, plantedGit().git, { roadmapIssue: ROADMAP });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('refuses a roadmap whose author the lookup could not be made for, without walking it', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [], author: 'ghost' }),
      issueOf(20),
    ], {});

    const refused = await refusal(() => ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP }));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    // The ROADMAP is what it names: every lookup this board answers is
    // a 404, so a refusal naming the line below would read the same
    // way and mean the roadmap was walked before anyone asked.
    expect(refused.message).toContain(`issue #${String(ROADMAP)} was opened by ghost`);
    expect(refused.message).toContain(`whose write access to ${REPO} could not be read`);
    expect(refused.message).toContain('gh: Not Found (HTTP 404)');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('spends no lookup on a roadmap trust.authors names, and none on the line it opened', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [], author: 'rafa-bot' }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20, { author: 'rafa-bot' }),
    ], {});

    const resolved = await ask(
      { kind: 'next', roadmap: null },
      board.gh,
      plantedGit().git,
      { roadmapIssue: ROADMAP, trustedAuthors: ['rafa-bot'] },
    );

    expect(board.sent().filter((sent) => sent.startsWith('api '))).toEqual([]);
    expect(resolved.outcome).toBe('spec');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('writes nothing under --dry-run, and answers the reason it stopped', async () => {
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { dryRun: true });

    expect(resolved).toEqual({ outcome: 'stopped', reason: 'dry-run' });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('hands a stretch rules file on, appending it to the snapshot', async () => {
    const rules: StretchRules = { path: '.rafa/stretch/112/rules.md', text: '- one rule\n' };

    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20)]).gh, plantedGit().git, { rules });

    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(completeBody(20), null, rules.text));
  });

  it('names a stretch rules file on the --dry-run line, writing nothing', async () => {
    const rules: StretchRules = { path: '.rafa/stretch/112/rules.md', text: '- one rule\n' };
    const lines: string[] = [];

    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20)]).gh, plantedGit().git, {
      dryRun: true,
      rules,
      output: sinkOutput({ info: (line) => lines.push(line) }),
    });

    expect(lines).toEqual([dryRunLine(describeIssue(issueOf(20)), rules.path)]);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });
});

describe('the checks one issue passes, in the order they run', () => {
  it('weighs the author first, so an issue failing all four is named for its author', async () => {
    const all = issueOf(20, { labels: [SPEC_LABEL], body: 'Run it in /Users/ada/checkouts/rafa.\n' });

    const refused = await refusal(() => inspectSpecIssue(all, trustOf('read')));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toBe(`issue #20 was opened by octocat, who has no write access to ${REPO}; a member must open the spec`);
    // The control: the same issue, with the same three body faults and
    // an author who holds write access, is named unready instead.
    expect((await refusal(() => inspectSpecIssue(all, TRUSTED))).message).toBe(specReadyRefusalMessage(20));
  });

  it('refuses an author whose permission could not be read, without claiming they lack access', async () => {
    const refused = await refusal(() => inspectSpecIssue(issueOf(20), trustOf(null)));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toBe(
      `issue #20 was opened by octocat, whose write access to ${REPO} could not be read`
      + ' (the lookup was planted to fail); a member must open the spec',
    );
  });

  it('lets an author the allow-list names through, over a lookup planted to fail', async () => {
    // The lookup refuses everything, so the pass is the list answering
    // first and nothing else; the case beside it is what it would say.
    const listed = trustOf(null, ['OctoCat']);

    await expect(inspectSpecIssue(issueOf(20), listed)).resolves.toBeUndefined();
  });

  it('weighs the label before the leak, so an unlabelled leaking body is named unready', async () => {
    const all = issueOf(20, { labels: [SPEC_LABEL], body: 'Run it in /Users/ada/checkouts/rafa.\n' });

    const refused = await refusal(() => inspectSpecIssue(all, TRUSTED));

    expect(refused.message).toBe(specReadyRefusalMessage(20));
  });

  it('weighs the leak before the completeness gaps, so a labelled leaking body is named for the leak', async () => {
    const leaking = issueOf(20, { body: 'Run it in /Users/ada/checkouts/rafa.\n' });

    const refused = await refusal(() => inspectSpecIssue(leaking, TRUSTED));

    expect(refused.exitCode).toBe(LEAK_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 names a machine path or a credential');
    // The control: the same body with the path taken out reaches the
    // completeness check, which names the headings it does not carry.
    const clean = issueOf(20, { body: 'Run it in the checkout.\n' });
    expect((await refusal(() => inspectSpecIssue(clean, TRUSTED))).message)
      .toContain('issue #20 is not ready to plan from');
  });

  it('lets an issue that is labelled, leaks nothing and fills the template through', async () => {
    await expect(inspectSpecIssue(issueOf(20), TRUSTED)).resolves.toBeUndefined();
  });
});

describe('the completeness refusal', () => {
  it('refuses an issue the template predates, naming every heading, before anything is written', async () => {
    const board = plantedGh([issueOf(20, { body: templatelessBody(20) })]);
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git));

    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 is not ready to plan from');
    for (const heading of TEMPLATE_HEADINGS) expect(refused.message).toContain(`"${heading}" is missing`);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
    // The control: the same call over the filled body writes the snapshot.
    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20)]).gh, git.git);
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
  });

  it('refuses a body filling every heading whose "Definition of done" holds no list item', async () => {
    const filled = completeBody(20);
    const heading = '## Definition of done';
    const prose = `${filled.slice(0, filled.indexOf(heading))}${heading}\n\nThis is done once the tests pass.\n`;
    const board = plantedGh([issueOf(20, { body: prose })]);

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git));

    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toContain('"Definition of done" holds no list item');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('stops the --next walk at a line whose issue is incomplete, rather than skipping ahead', async () => {
    const board = plantedGh([
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20, { body: templatelessBody(20) }),
    ]);

    const refused = await refusal(() => ask({ kind: 'next', roadmap: null }, board.gh, plantedGit().git, { roadmapIssue: ROADMAP }));

    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 is not ready to plan from');
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });
});

describe('the offer check 1 makes on an unlabelled issue', () => {
  it('plans from an issue the offer marked, through --issue, and refuses the same one it did not', async () => {
    const unlabelled = (): SpecIssue => issueOf(20, { labels: [SPEC_LABEL] });
    const yes = plantedOffer(true);
    const no = plantedOffer(false);

    const marked = await ask({ kind: 'issue', issue: 20 }, plantedGh([unlabelled()]).gh, plantedGit().git, { offerReady: yes.offer });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
    rmSync(join(root, snapshotAt(20)));
    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, plantedGh([unlabelled()]).gh, plantedGit().git, { offerReady: no.offer }));

    expect(marked.outcome).toBe('spec');
    expect(yes.taken()).toEqual([20]);
    // A no is check 1 refusing, with the sentence and the exit code it
    // always carried, and nothing written.
    expect(no.taken()).toEqual([20]);
    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toBe(specReadyRefusalMessage(20));
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('plans from a roadmap line the offer marked, through --next, and refuses the same line it did not', async () => {
    const planted = (): readonly SpecIssue[] => [
      issueOf(ROADMAP, { body: ROADMAP_BODY, labels: [] }),
      issueOf(17, { state: 'CLOSED' }),
      issueOf(20, { labels: [SPEC_LABEL] }),
    ];
    const yes = plantedOffer(true);
    const no = plantedOffer(false);
    const fields = { roadmapIssue: ROADMAP };

    const marked = await ask({ kind: 'next', roadmap: null }, plantedGh(planted()).gh, plantedGit().git, { ...fields, offerReady: yes.offer });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(true);
    rmSync(join(root, snapshotAt(20)));
    const refused = await refusal(() => ask({ kind: 'next', roadmap: null }, plantedGh(planted()).gh, plantedGit().git, { ...fields, offerReady: no.offer }));

    if (marked.outcome !== 'spec') throw new Error(`the resolution stopped: ${marked.reason}`);
    expect(marked.spec).toMatchObject({ kind: 'next', issue: 20 });
    // The ROADMAP is never offered anything: it carries no spec:ready
    // label and fills no template, and check 1 is not run over it.
    expect(yes.taken()).toEqual([20]);
    expect(no.taken()).toEqual([20]);
    expect(refused.message).toBe(specReadyRefusalMessage(20));
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('offers nothing under --dry-run, which writes nothing, and keeps the refusal', async () => {
    const board = plantedGh([issueOf(20, { labels: [SPEC_LABEL] })]);

    const refused = await refusal(() => ask(
      { kind: 'issue', issue: 20 },
      board.gh,
      plantedGit().git,
      { dryRun: true, offerReady: UNREACHED_OFFER },
    ));

    expect(refused.message).toBe(specReadyRefusalMessage(20));
    // The control: the same offer over the same issue without
    // `--dry-run` IS reached, so the case above is the flag and not an
    // offer the resolution never makes.
    const taken = plantedOffer(true);
    await ask({ kind: 'issue', issue: 20 }, plantedGh([issueOf(20, { labels: [SPEC_LABEL] })]).gh, plantedGit().git, { offerReady: taken.offer });
    expect(taken.taken()).toEqual([20]);
  });

  it('offers nothing on an issue an outsider opened, which check 0 refuses first', async () => {
    const board = plantedGh([issueOf(20, { labels: [SPEC_LABEL], author: 'outsider' })], { octocat: 'admin', outsider: 'read' });

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, plantedGit().git, { offerReady: UNREACHED_OFFER }));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 was opened by outsider');
  });

  it('offers nothing on a leaking body, and names the leak where a run with no offer names the label', async () => {
    const leaking = (): SpecIssue => issueOf(20, { labels: [SPEC_LABEL], body: 'Run it in /Users/ada/checkouts/rafa.\n' });

    const offered = await refusal(() => inspectSpecIssue(leaking(), TRUSTED, UNREACHED_OFFER));
    const unoffered = await refusal(() => inspectSpecIssue(leaking(), TRUSTED));

    // The offer reads the body for its gaps and quotes headings off it,
    // so the leak refusal clears the body before one is made.
    expect(offered.exitCode).toBe(LEAK_REFUSAL_EXIT);
    expect(offered.message).toContain('issue #20 names a machine path or a credential');
    expect(offered.message).not.toContain('/Users/ada');
    // A run with no offer reads no byte of the body at check 1, as it
    // never did.
    expect(unoffered.message).toBe(specReadyRefusalMessage(20));
  });

  it('reads no label off an issue that already carries one, and offers it nothing', async () => {
    await expect(inspectSpecIssue(issueOf(20), TRUSTED, UNREACHED_OFFER)).resolves.toBeUndefined();
  });
});

describe('the repository a trust refusal names', () => {
  it('reads origin through the git seam, normalised as the label a sentence carries', () => {
    const git = plantedGit();

    const label = boardRepoLabel(git.git);

    expect(git.sent()).toEqual([ORIGIN_COMMAND]);
    expect(label).toBe(REPO);
  });

  it('falls back to a name for a checkout with no origin, rather than an empty one', () => {
    const noRemote: GitRunner = () => ({ ok: false, stdout: '', stderr: 'fatal: No such remote origin' });
    const empty: GitRunner = () => ({ ok: true, stdout: '\n', stderr: '' });

    expect(boardRepoLabel(noRemote)).toBe(UNNAMED_REPO);
    expect(boardRepoLabel(empty)).toBe(UNNAMED_REPO);
  });
});

describe('the offer --next makes past a blocked line', () => {
  /** A roadmap whose first undone line is blocked, with a ready line under it. */
  const BLOCKED_ROADMAP = ['- [ ] #20 — the pull request commands', '- [ ] #33 — the board setup'].join('\n');

  /** The board those two lines are read off: #20 waiting on an open #24. */
  function blockedBoard(): readonly SpecIssue[] {
    return [
      issueOf(ROADMAP, { body: BLOCKED_ROADMAP, labels: [] }),
      issueOf(20, {
        labels: [SPEC_LABEL, SPEC_READY_LABEL, SPEC_BLOCKED_LABEL],
        body: `${completeBody(20)}\nBlocked by: #24\n`,
      }),
      issueOf(24, { labels: [SPEC_LABEL] }),
      issueOf(33),
    ];
  }

  it('plans the line a yes named, and stops without a snapshot on a no', async () => {
    const fields = { roadmapIssue: ROADMAP };
    const yes: AlternativeOffer = () => Promise.resolve(true);
    const no: AlternativeOffer = () => Promise.resolve(false);

    const planned = await ask({ kind: 'next', roadmap: null }, plantedGh(blockedBoard()).gh, plantedGit().git, { ...fields, offerAlternative: yes });
    const stopped = await ask({ kind: 'next', roadmap: null }, plantedGh(blockedBoard()).gh, plantedGit().git, { ...fields, offerAlternative: no });

    if (planned.outcome !== 'spec') throw new Error(`the resolution stopped: ${planned.reason}`);
    expect(planned.spec).toMatchObject({ kind: 'next', issue: 33 });
    expect(existsSync(join(root, snapshotAt(33)))).toBe(true);
    // The no plans nothing at all, and the blocked line is not planned
    // in its place either.
    expect(stopped).toEqual({ outcome: 'stopped', reason: 'blocked' });
    expect(existsSync(join(root, snapshotAt(20)))).toBe(false);
  });

  it('offers nothing under --dry-run, which writes nothing, where a run without it is offered', async () => {
    const unreached: AlternativeOffer = () => {
      throw new Error('a --dry-run resolution asked whether to plan, which is a write');
    };
    let asked = 0;
    const counted: AlternativeOffer = () => {
      asked += 1;
      return Promise.resolve(false);
    };

    const dry = await ask({ kind: 'next', roadmap: null }, plantedGh(blockedBoard()).gh, plantedGit().git, { roadmapIssue: ROADMAP, dryRun: true, offerAlternative: unreached });
    await ask({ kind: 'next', roadmap: null }, plantedGh(blockedBoard()).gh, plantedGit().git, { roadmapIssue: ROADMAP, offerAlternative: counted });

    expect(dry).toEqual({ outcome: 'stopped', reason: 'blocked' });
    expect(asked).toBe(1);
    expect(existsSync(join(root, snapshotAt(33)))).toBe(false);
  });
});

describe('the question a changed body is asked, over --issue', () => {
  /** A complete body that reads as an edit of {@link completeBody}: same headings, a different first detail. */
  function editedBody(number: number): string {
    return completeSpecBody(`Issue ${String(number)}`, 'An earlier detail, before the edit.');
  }

  /** Plants the saved copy {@link editedBody} would leave, so the issue as read is a changed body. */
  function plantEdited(number: number): void {
    const file = join(root, snapshotAt(number));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, snapshotText(editedBody(number), null));
  }

  /** An offer that must not be reached: a check that runs before it refuses first. */
  const UNREACHED_REFRESH: RefreshOffer = (request) => {
    throw new Error(`the resolution asked issue #${String(request.issue)} about a changed body it must not ask about`);
  };

  it('refuses a body change answered no, leaving the saved copy and previous/ untouched', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();
    const offerRefresh: RefreshOffer = () => Promise.resolve(false);

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { offerRefresh }));

    expect(refused.exitCode).toBe(ISSUE_REFUSAL_EXIT);
    expect(refused.message).toBe(snapshotDiffersMessage(snapshotAt(20), 20));
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(editedBody(20), null));
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });

  it('refuses an input that ended before an answer, the same way', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();
    const ended: Prompter = { say: () => undefined, ask: () => Promise.resolve(null), close: () => undefined };
    const offerRefresh: RefreshOffer = (request) => lazyPrompter(() => ended).ask(refreshQuestion(request.issue, request.savedAt));

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { offerRefresh }));

    expect(refused.exitCode).toBe(ISSUE_REFUSAL_EXIT);
    expect(refused.message).toBe(snapshotDiffersMessage(snapshotAt(20), 20));
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(editedBody(20), null));
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });

  it('refuses with no terminal to ask on, offered none, the same way', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();

    const refused = await refusal(() => ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { offerRefresh: null }));

    expect(refused.exitCode).toBe(ISSUE_REFUSAL_EXIT);
    expect(refused.message).toBe(snapshotDiffersMessage(snapshotAt(20), 20));
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(editedBody(20), null));
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });

  it('is refused by trust before the question is ever reached, on an author without write access', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20, { author: 'outsider' })], { outsider: 'read' });
    const git = plantedGit();

    const refused = await refusal(() => ask(
      { kind: 'issue', issue: 20 },
      board.gh,
      git.git,
      { offerRefresh: UNREACHED_REFRESH },
    ));

    expect(refused.exitCode).toBe(TRUST_REFUSAL_EXIT);
    expect(refused.message).toContain('issue #20 was opened by outsider');
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });

  it('is refused by the completeness check before the question is ever reached, on an emptied heading', async () => {
    plantEdited(20);
    const emptied = completeBody(20).replace(/(## Design\n\n)[^#]*/u, '$1');
    const board = plantedGh([issueOf(20, { body: emptied })]);
    const git = plantedGit();

    const refused = await refusal(() => ask(
      { kind: 'issue', issue: 20 },
      board.gh,
      git.git,
      { offerRefresh: UNREACHED_REFRESH },
    ));

    expect(refused.exitCode).toBe(BOARD_REFUSAL_EXIT);
    expect(refused.message).toContain('"Design" is empty');
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });

  it('plans from the new body on a yes, leaving the old copy under previous/', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();
    const offerRefresh: RefreshOffer = () => Promise.resolve(true);

    const resolved = await ask({ kind: 'issue', issue: 20 }, board.gh, git.git, { offerRefresh });

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec).toMatchObject({ kind: 'issue', issue: 20, path: snapshotAt(20) });
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(completeBody(20), null));
    // The old copy is not dropped: previous/ holds it, byte for byte.
    const previous = readdirSync(join(root, previousDir(SPECS_DIR)));
    expect(previous).toHaveLength(1);
    expect(readFileSync(join(root, previousDir(SPECS_DIR), previous[0] ?? ''), 'utf8'))
      .toBe(snapshotText(editedBody(20), null));
  });

  it('rebuilds a notes-only edit without asking, printing the notes line and the info line', async () => {
    const file = join(root, snapshotAt(20));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, snapshotText(completeBody(20), null));
    writeFileSync(join(root, notesPath(SPECS_DIR, 20)), 'A note taken on this machine.\n');
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();
    const lines: string[] = [];

    const resolved = await ask(
      { kind: 'issue', issue: 20 },
      board.gh,
      git.git,
      { offerRefresh: UNREACHED_REFRESH, output: sinkOutput({ info: (message) => lines.push(message) }) },
    );

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(completeBody(20), 'A note taken on this machine.'));
    const previous = readdirSync(join(root, previousDir(SPECS_DIR)));
    expect(previous).toHaveLength(1);
    // No question is asked over a notes-only edit; the notes line prints
    // first, then the info line naming where the old copy went.
    expect(lines).toEqual([
      `local notes: ${notesPath(SPECS_DIR, 20)} changed since the saved copy`,
      notesRebuiltLine(snapshotAt(20), 20, join(previousDir(SPECS_DIR), previous[0] ?? '')),
    ]);
  });

  it('rebuilds a changed body under --refresh without asking, and still moves the old copy', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();

    const resolved = await ask(
      { kind: 'issue', issue: 20 },
      board.gh,
      git.git,
      { refresh: true, offerRefresh: UNREACHED_REFRESH },
    );

    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(completeBody(20), null));
    const previous = readdirSync(join(root, previousDir(SPECS_DIR)));
    expect(previous).toHaveLength(1);
    expect(readFileSync(join(root, previousDir(SPECS_DIR), previous[0] ?? ''), 'utf8'))
      .toBe(snapshotText(editedBody(20), null));
  });

  it('plans from the saved copy untouched under --spec, though the issue body changed since', async () => {
    plantEdited(20);
    const board = plantedGh([issueOf(20)]);
    const git = plantedGit();

    const resolved = await ask(
      { kind: 'spec', spec: snapshotAt(20) },
      board.gh,
      git.git,
      { offerRefresh: UNREACHED_REFRESH },
    );

    // The route asks gh and git nothing, as the case above this
    // describe already establishes; here the point is that the saved
    // copy itself is neither compared nor rewritten.
    expect(board.sent()).toEqual([]);
    if (resolved.outcome !== 'spec') throw new Error(`the resolution stopped: ${resolved.reason}`);
    expect(resolved.spec).toMatchObject({ kind: 'spec', issue: null, path: snapshotAt(20) });
    expect(readFileSync(join(root, snapshotAt(20)), 'utf8')).toBe(snapshotText(editedBody(20), null));
    expect(existsSync(join(root, previousDir(SPECS_DIR)))).toBe(false);
  });
});

/**
 * Tests for `rafa issue ready` (`ready.ts`): the two readings it
 * prints, the order they run in, the question it puts, the one label
 * swap, the run without a terminal, `--yes`, `--dry-run`, the line refusals, the
 * declared flags, the `describe` entry, and `issue.ready` as a question
 * of the port: what a report names when nobody answered it, and what each
 * outcome of an active asker ends as.
 *
 * Every case drives a fake of its own — a recorded `gh` runner, a
 * scripted answer, a recording board — so no case reaches GitHub,
 * spawns `gh` or `git`, or waits on an answer. The argument lists are
 * kept, which is how the cases about a permission lookup hold that one
 * was or was not spent and the cases about the write hold that nothing
 * was written.
 *
 * The ending a run that marked the issue names the next step with is
 * driven through an {@link endingProbe} — one state from a literal, the
 * readings counted — and every other dispatched case types `--no-hint`.
 * Left to the system seams the ending would read the real project:
 * `git` and `gh` spawned in the scratch directory the case planted. The
 * probe's count is what makes the two silences readings: the declined
 * run and the one with no terminal each count ZERO readings against the
 * marked run's one.
 *
 * ## The controls
 *
 * Eight readings here could pass while wrong, and each is paired:
 *
 *  - The swap case runs one issue twice, answering the question yes and
 *    then no, and holds the write against no write. Without the pair, a
 *    run that labelled whatever was answered would look correct on the
 *    first half alone.
 *  - The trust refusal runs the same body under an outsider and under a
 *    write-holder, so "nothing was asked and nothing was written" is
 *    held against the run that asks and writes.
 *  - The ordering case gives an outsider an INCOMPLETE body and holds
 *    that the sentence is the trust one, paired with the same body
 *    under a write-holder, which is refused for its gaps. A run that
 *    checked the body first would name a heading off a body nobody
 *    trusts.
 *  - The allow-list case plants a lookup that answers a FAILURE, so a
 *    run that spent one for a listed login would be refused rather than
 *    passed; it is paired with the same login taken off the list, which
 *    does spend the lookup and is refused by it.
 *  - The epic label refusal runs one issue under two `epic:` labels and
 *    under one of them, so the refusal is held against the run that
 *    asks and writes; a check that refused every `epic:` label, or read
 *    the prefix alone, would fail the second half.
 *  - The dispatched no-terminal case holds that no prompter was opened
 *    and no `gh issue edit` was sent, against the dispatched case above
 *    it, which opens one and sends one over the same planted board.
 *  - Each `--yes` refusal (outsider, body with gaps) is held against the
 *    same run with the check passing, which writes over the same
 *    recording board, so "nothing written under `--yes`" cannot pass on
 *    a run that never writes. Those refusals passed before `--yes`
 *    existed; the passing halves were what failed first.
 *  - The `--dry-run` passing case runs one issue with the flag and
 *    without it over the same scripted yes and recording board, so "no
 *    ask, no write" is held against the run that asks and writes; its
 *    template-gap and prompter cases hold the same silence beside a
 *    control that writes.
 */
import type { Asker, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { EndingSeams, RafaServices } from '@open-tomato/rafa/core/services';
import type { AskOutcome, Questionnaire } from '@open-tomato/rafa/ports';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { SpecIssue, SpecIssueReader } from '@open-tomato/rafa-board/board/issue';
import type { IssueBoard } from '@open-tomato/rafa-board/board/issue-board';
import type { BoardTrust } from '@open-tomato/rafa-board/board/trust';
import type { ReadyAsk, ReadySeams } from '@open-tomato/rafa-board/commands/issue/ready';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { describeRegistry } from '@open-tomato/rafa/cli/describe';
import { CommandExit, runWithAsker } from '@open-tomato/rafa/core/command';
import { plainLine } from '@open-tomato/rafa/core/output';
import { activeServices, registerServices, restoreServices } from '@open-tomato/rafa/core/services';
import { SPEC_NEEDS_WORK_LABEL } from '@open-tomato/rafa-board/board/gate';
import { SPEC_LABEL } from '@open-tomato/rafa-board/board/issue';
import { SPEC_READY_LABEL } from '@open-tomato/rafa-board/board/readiness';
import {
  completeLine,
  createIssueReadyCommand,
  issueReadyQuestion,
  READY_USAGE,
  readyQuestion,
  requireOneEpic,
  runIssueReady,
  trustPassLine,
} from '@open-tomato/rafa-board/commands/issue/ready';
import { completeSpecBody } from '@open-tomato/rafa-board/tests/spec-bodies';

import { CORE_REGISTRY } from '../../../../commands/index.js';
import { dispatchInProject, eventsOf, plantProject } from '../../../cli-capture.js';
import { ENDING_LINE, endingProbe } from '../../../ending-probe.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-issue-ready-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the dispatched cases route under. */
const SUBJECTS = [{ name: 'issue', summary: 'issues' }];

/** The repository a trust sentence names, as `origin` normalises. */
const REPO = 'github.com/open-tomato/rafa';

/** The remote the `git` fake answers, which normalises to {@link REPO}. */
const ORIGIN = 'git@github.com:open-tomato/rafa.git';

/** A body filling every template heading, so the completeness check passes. */
const COMPLETE = completeSpecBody('Issue 57');

/** A body filling none of them, so the completeness check refuses. */
const THIN = 'Make the thing work.\n';

/** One issue as a case plants it. */
interface PlantedIssue {
  readonly number?: number;
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly author?: string;
}

/** A reader answering one planted issue, and the numbers it was asked for. */
function fakeReader(issue: PlantedIssue = {}): { read: SpecIssueReader; asked: () => readonly number[] } {
  const asked: number[] = [];
  const read: SpecIssueReader = (number) => {
    asked.push(number);
    const found: SpecIssue = {
      number: issue.number ?? number,
      title: `Issue ${String(number)}`,
      body: issue.body ?? COMPLETE,
      state: 'OPEN',
      labels: issue.labels ?? [SPEC_LABEL],
      author: issue.author ?? 'maintainer',
    };
    return Promise.resolve(found);
  };
  return { read, asked: () => asked };
}

/** What a case's permission lookup answers for a login. */
interface FakePermission {
  readonly permission?: string | null;
  readonly roleName?: string | null;
  /** What went wrong, when the lookup failed. */
  readonly detail?: string;
}

/** A trust over a planted permission answer, and the logins it was asked about. */
function fakeTrust(
  answer: FakePermission = { permission: 'admin' },
  trustedAuthors: readonly string[] = [],
): { trust: BoardTrust; lookups: () => readonly string[] } {
  const lookups: string[] = [];
  const trust: BoardTrust = {
    permissions: (login) => {
      lookups.push(login);
      return Promise.resolve({
        login,
        permission: answer.permission ?? null,
        roleName: answer.roleName ?? null,
        detail: answer.detail ?? '',
      });
    },
    trustedAuthors,
    repo: REPO,
  };
  return { trust, lookups: () => lookups };
}

/** An answer to the question, recording what was asked. */
function scriptedAsk(answer: boolean): { ask: ReadyAsk; asked: () => readonly string[] } {
  const asked: string[] = [];
  const ask: ReadyAsk = (question) => {
    asked.push(question);
    return Promise.resolve(answer);
  };
  return { ask, asked: () => asked };
}

/** A board recording its swaps, which rejects them when `refuseWith` is given. */
function recordingBoard(refuseWith?: string): { board: IssueBoard; swapped: () => readonly string[] } {
  const swapped: string[] = [];
  const unreached = (): never => {
    throw new Error('the ready run reached a board member it has no business with');
  };
  const board: IssueBoard = {
    comments: unreached,
    comment: unreached,
    editComment: unreached,
    removeLabel: unreached,
    closeIssue: unreached,
    createLabel: unreached,
    createIssue: unreached,
    closePullRequest: unreached,
    swapLabels: (issue: number, removed: string, added: string): Promise<void> => {
      if (refuseWith !== undefined) return Promise.reject(new Error(refuseWith));
      swapped.push(`#${String(issue)} -${removed} +${added}`);
      return Promise.resolve();
    },
  };
  return { board, swapped: () => swapped };
}

/** A runner that fails every command, so a case holds that none was sent. */
function unusedGh(): { run: GhRunner; calls: () => readonly (readonly string[])[] } {
  const calls: (readonly string[])[] = [];
  const run: GhRunner = (args) => {
    calls.push(args);
    return Promise.resolve({ ok: false, stdout: '', stderr: `no route for ${args.join(' ')}` });
  };
  return { run, calls: () => calls };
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

describe('the question and the two readings it follows', () => {
  it('spells the question the spec spells', () => {
    expect(readyQuestion(57)).toBe('Mark #57 spec:ready? [y/N] ');
  });

  it('names the repository for a login a lookup trusted, and the config key for a listed one', () => {
    const looked = trustPassLine(57, REPO, {
      login: 'maintainer',
      trusted: true,
      source: 'permission',
      refusal: null,
      permission: { login: 'maintainer', permission: 'admin', roleName: null, detail: '' },
    });
    const listed = trustPassLine(57, REPO, {
      login: 'dependabot[bot]',
      trusted: true,
      source: 'allow-list',
      refusal: null,
      permission: null,
    });

    expect(looked).toBe(`#57 was opened by maintainer, who has write access to ${REPO}`);
    expect(listed).toBe('#57 was opened by dependabot[bot], listed in trust.authors');
  });

  it('refuses to spell a pass for a reading that is no pass', () => {
    expect(() => trustPassLine(57, REPO, {
      login: 'outsider',
      trusted: false,
      source: null,
      refusal: 'no-write-access',
      permission: { login: 'outsider', permission: 'read', roleName: null, detail: '' },
    })).toThrow('outsider is not trusted');
  });

  it('says what a body with no gap carries', () => {
    expect(completeLine(57)).toBe('#57 fills every heading the spec template asks for, with no placeholder left');
  });
});

describe('an issue that checks out', () => {
  it('asks the question and swaps the labels on a yes', async () => {
    const gh = unusedGh();
    const reader = fakeReader();
    const trust = fakeTrust();
    const ask = scriptedAsk(true);
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: gh.run,
      issue: 57,
      trust: trust.trust,
      ask: ask.ask,
      board: board.board,
      readIssue: reader.read,
    });

    expect(ask.asked()).toEqual(['Mark #57 spec:ready? [y/N] ']);
    expect(board.swapped()).toEqual(['#57 -spec:needs-work +spec:ready']);
    expect(report).toEqual({
      issue: 57,
      status: 'marked',
      author: 'maintainer',
      trustedBy: 'permission',
      trust: `#57 was opened by maintainer, who has write access to ${REPO}`,
      checked: '#57 fills every heading the spec template asks for, with no placeholder left',
      message: 'Marked #57 spec:ready, and took spec:needs-work off it',
    });
    expect(gh.calls()).toEqual([]);
  });

  it('writes nothing when the same issue is answered no', async () => {
    const reader = fakeReader();
    const ask = scriptedAsk(false);
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: ask.ask,
      board: board.board,
      readIssue: reader.read,
    });

    expect(ask.asked()).toHaveLength(1);
    expect(board.swapped()).toEqual([]);
    expect(report).toMatchObject({ status: 'declined', message: '#57 was left unmarked' });
  });

  it('asks nothing and writes nothing with no terminal, naming the command to run', async () => {
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: null,
      board: board.board,
      readIssue: fakeReader().read,
    });

    expect(board.swapped()).toEqual([]);
    expect(report).toMatchObject({ status: 'unasked' });
    expect(report.message).toBe('#57 is ready to mark; there is no terminal to ask on, so spec:ready was not added.'
      + ' Run rafa issue ready 57 where an answer can be typed');
    expect(report.trust).toBe(`#57 was opened by maintainer, who has write access to ${REPO}`);
  });

  it('asks nothing for an issue that already carries the label', async () => {
    const reader = fakeReader({ labels: [SPEC_LABEL, SPEC_READY_LABEL] });
    const ask = scriptedAsk(true);
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: ask.ask,
      board: board.board,
      readIssue: reader.read,
    });

    expect([ask.asked(), board.swapped()]).toEqual([[], []]);
    expect(report).toMatchObject({ status: 'already', message: '#57 is already marked spec:ready' });
  });

  it('refuses a swap gh refused, naming what it said, and reports nothing as marked', async () => {
    const board = recordingBoard('board issue: gh issue edit 57 failed: label not found');

    const exit = await refusal(() => runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: scriptedAsk(true).ask,
      board: board.board,
      readIssue: fakeReader().read,
    }));

    expect(exit.exitCode).toBe(1);
    expect(exit.message).toBe('❌ spec:ready could not be put on #57:'
      + ' board issue: gh issue edit 57 failed: label not found');
  });
});

describe('the author check, which runs first', () => {
  it('refuses an outsider before the question, and the same issue passes for a write-holder', async () => {
    const outsider = fakeTrust({ permission: 'read' });
    const holder = fakeTrust({ permission: 'write' });
    const ask = scriptedAsk(true);
    const board = recordingBoard();
    const options = { gh: unusedGh().run, issue: 57, board: board.board, readIssue: fakeReader().read };

    const exit = await refusal(() => runIssueReady({ ...options, trust: outsider.trust, ask: ask.ask }));
    const passed = await runIssueReady({ ...options, trust: holder.trust, ask: ask.ask });

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toBe(`issue #57 was opened by maintainer, who has no write access to ${REPO};`
      + ' a member must open the spec');
    expect(ask.asked()).toEqual(['Mark #57 spec:ready? [y/N] ']);
    expect(board.swapped()).toEqual(['#57 -spec:needs-work +spec:ready']);
    expect(passed.status).toBe('marked');
  });

  it('refuses a lookup that failed with its own sentence', async () => {
    const trust = fakeTrust({ detail: 'gh api repos/{owner}/{repo}/collaborators/maintainer/permission failed: 404' });

    const exit = await refusal(() => runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: trust.trust,
      ask: scriptedAsk(true).ask,
      board: recordingBoard().board,
      readIssue: fakeReader().read,
    }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('whose write access to github.com/open-tomato/rafa could not be read');
    expect(exit.message).toContain('404');
  });

  it('spends no lookup for a listed login, and spends one for the same login off the list', async () => {
    const listed = fakeTrust({ detail: 'the lookup must not be spent' }, ['dependabot[bot]']);
    const unlisted = fakeTrust({ detail: 'the lookup must not be spent' });
    const reader = fakeReader({ author: 'dependabot[bot]' });
    const options = { gh: unusedGh().run, issue: 57, ask: null, board: recordingBoard().board, readIssue: reader.read };

    const passed = await runIssueReady({ ...options, trust: listed.trust });
    const exit = await refusal(() => runIssueReady({ ...options, trust: unlisted.trust }));

    expect(listed.lookups()).toEqual([]);
    expect(passed).toMatchObject({
      status: 'unasked',
      trustedBy: 'allow-list',
      trust: '#57 was opened by dependabot[bot], listed in trust.authors',
    });
    expect(unlisted.lookups()).toEqual(['dependabot[bot]']);
    expect(exit.exitCode).toBe(2);
  });

  it('refuses an outsider for the author before the body, and the same body for its gaps', async () => {
    const reader = fakeReader({ body: THIN });
    const ask = scriptedAsk(true);
    const options = { gh: unusedGh().run, issue: 57, ask: ask.ask, board: recordingBoard().board, readIssue: reader.read };

    const untrusted = await refusal(() => runIssueReady({ ...options, trust: fakeTrust({ permission: 'read' }).trust }));
    const thin = await refusal(() => runIssueReady({ ...options, trust: fakeTrust().trust }));

    expect(untrusted.message).toContain('has no write access');
    expect(untrusted.message).not.toContain('is missing');
    expect(thin.message).toContain('issue #57 is not ready to plan from:');
    expect(thin.message).toContain('is missing');
    expect(ask.asked()).toEqual([]);
  });
});

describe('the completeness check', () => {
  it('names every gap, asks nothing and writes nothing', async () => {
    const ask = scriptedAsk(true);
    const board = recordingBoard();

    const exit = await refusal(() => runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: ask.ask,
      board: board.board,
      readIssue: fakeReader({ body: THIN }).read,
    }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('"Tasks the plan must carry" is missing');
    expect([ask.asked(), board.swapped()]).toEqual([[], []]);
  });

  it('refuses a labelled issue whose body has gaps rather than calling it already marked', async () => {
    const reader = fakeReader({ body: THIN, labels: [SPEC_LABEL, SPEC_READY_LABEL] });

    const exit = await refusal(() => runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: null,
      board: recordingBoard().board,
      readIssue: reader.read,
    }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('is not ready to plan from');
  });
});

describe('yes, which marks with no question once both checks pass', () => {
  it('marks with no terminal and asks nothing where there is one, against the run without it', async () => {
    const bare = recordingBoard();
    const headless = recordingBoard();
    const asking = recordingBoard();
    const ask = scriptedAsk(false);
    const options = { gh: unusedGh().run, issue: 57, trust: fakeTrust().trust, readIssue: fakeReader().read };

    const unasked = await runIssueReady({ ...options, ask: null, board: bare.board });
    const marked = await runIssueReady({ ...options, ask: null, board: headless.board, yes: true });
    const unprompted = await runIssueReady({ ...options, ask: ask.ask, board: asking.board, yes: true });

    expect([unasked.status, bare.swapped()]).toEqual(['unasked', []]);
    expect(marked).toMatchObject({
      status: 'marked',
      message: 'Marked #57 spec:ready, and took spec:needs-work off it',
    });
    expect(headless.swapped()).toEqual(['#57 -spec:needs-work +spec:ready']);
    expect([unprompted.status, ask.asked(), asking.swapped()])
      .toEqual(['marked', [], ['#57 -spec:needs-work +spec:ready']]);
  });

  it('still refuses an outsider, writing nothing, and marks the same issue for a write-holder', async () => {
    const board = recordingBoard();
    const options = { gh: unusedGh().run, issue: 57, ask: null, board: board.board, readIssue: fakeReader().read, yes: true };

    const exit = await refusal(() => runIssueReady({ ...options, trust: fakeTrust({ permission: 'read' }).trust }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toBe(`issue #57 was opened by maintainer, who has no write access to ${REPO};`
      + ' a member must open the spec');
    expect(board.swapped()).toEqual([]);

    const passed = await runIssueReady({ ...options, trust: fakeTrust({ permission: 'write' }).trust });

    expect([passed.status, board.swapped()]).toEqual(['marked', ['#57 -spec:needs-work +spec:ready']]);
  });

  it('still refuses a lookup that failed, writing nothing', async () => {
    const board = recordingBoard();

    const exit = await refusal(() => runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust({ detail: 'gh api failed: 404' }).trust,
      ask: null,
      board: board.board,
      readIssue: fakeReader().read,
      yes: true,
    }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('could not be read');
    expect(board.swapped()).toEqual([]);
  });

  it('still refuses a body with gaps, writing nothing, and marks the complete body', async () => {
    const board = recordingBoard();
    const options = { gh: unusedGh().run, issue: 57, trust: fakeTrust().trust, ask: null, board: board.board, yes: true };

    const exit = await refusal(() => runIssueReady({ ...options, readIssue: fakeReader({ body: THIN }).read }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('"Tasks the plan must carry" is missing');
    expect(board.swapped()).toEqual([]);

    const passed = await runIssueReady({ ...options, readIssue: fakeReader().read });

    expect([passed.status, board.swapped()]).toEqual(['marked', ['#57 -spec:needs-work +spec:ready']]);
  });

  it('writes nothing for an issue that already carries the label', async () => {
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: null,
      board: board.board,
      readIssue: fakeReader({ labels: [SPEC_LABEL, SPEC_READY_LABEL] }).read,
      yes: true,
    });

    expect([report.status, board.swapped()]).toEqual(['already', []]);
  });
});

describe('dry-run, which checks and writes nothing', () => {
  it('reports checked, asking nothing and writing nothing, against the same run without it', async () => {
    const ask = scriptedAsk(true);
    const board = recordingBoard();
    const options = {
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: ask.ask,
      board: board.board,
      readIssue: fakeReader().read,
    };

    const checked = await runIssueReady({ ...options, dryRun: true });

    expect(checked).toMatchObject({
      status: 'checked',
      trust: `#57 was opened by maintainer, who has write access to ${REPO}`,
      checked: completeLine(57),
      message: '#57 is ready to mark; --dry-run wrote nothing.',
    });
    expect([ask.asked(), board.swapped()]).toEqual([[], []]);

    const marked = await runIssueReady(options);

    expect([marked.status, ask.asked(), board.swapped()])
      .toEqual(['marked', [readyQuestion(57)], ['#57 -spec:needs-work +spec:ready']]);
  });

  it('refuses a body with gaps with exit 2 naming every gap, writing nothing, and checks the complete body', async () => {
    const board = recordingBoard();
    const options = { gh: unusedGh().run, issue: 57, trust: fakeTrust().trust, ask: null, board: board.board, dryRun: true };

    const exit = await refusal(() => runIssueReady({ ...options, readIssue: fakeReader({ body: THIN }).read }));
    const plain = await refusal(() => runIssueReady({
      ...options,
      dryRun: false,
      readIssue: fakeReader({ body: THIN }).read,
    }));

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toContain('"Tasks the plan must carry" is missing');
    expect(exit.message).toBe(plain.message);
    expect(board.swapped()).toEqual([]);

    const passed = await runIssueReady({ ...options, readIssue: fakeReader().read });

    expect([passed.status, board.swapped()]).toEqual(['checked', []]);
  });

  it('reports already for an issue carrying spec:ready, writing nothing', async () => {
    const board = recordingBoard();

    const report = await runIssueReady({
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: null,
      board: board.board,
      readIssue: fakeReader({ labels: [SPEC_LABEL, SPEC_READY_LABEL] }).read,
      dryRun: true,
    });

    expect(report).toMatchObject({ status: 'already', message: '#57 is already marked spec:ready' });
    expect(board.swapped()).toEqual([]);
  });

  it('never calls a prompter that is there, under yes too, which writes without the flag', async () => {
    const ask = scriptedAsk(true);
    const board = recordingBoard();
    const options = {
      gh: unusedGh().run,
      issue: 57,
      trust: fakeTrust().trust,
      ask: ask.ask,
      board: board.board,
      readIssue: fakeReader().read,
      yes: true,
    };

    const checked = await runIssueReady({ ...options, dryRun: true });

    expect([checked.status, ask.asked(), board.swapped()]).toEqual(['checked', [], []]);

    const marked = await runIssueReady(options);

    expect([marked.status, board.swapped()]).toEqual(['marked', ['#57 -spec:needs-work +spec:ready']]);
  });
});

/** Two `epic:` labels on one spec, the fault the epic label check refuses. */
const TWO_EPICS = [SPEC_LABEL, 'epic:board', 'epic:views'];

/** The sentence `readEpicProblems` gives {@link TWO_EPICS} on #57. */
const TWO_EPICS_SENTENCE = 'issue #57 cannot be marked spec:ready: #57 carries 2 epic labels'
  + ' (epic:board, epic:views); an issue belongs to one epic, so remove all but one';

describe('the epic label check', () => {
  it('refuses two epic labels with exit 2 naming both, and marks the same issue under one of them', async () => {
    const ask = scriptedAsk(true);
    const board = recordingBoard();
    const options = { gh: unusedGh().run, issue: 57, trust: fakeTrust().trust, ask: ask.ask, board: board.board };

    const exit = await refusal(() => runIssueReady({ ...options, readIssue: fakeReader({ labels: TWO_EPICS }).read }));
    const asked = [...ask.asked()];
    const swapped = [...board.swapped()];
    const passed = await runIssueReady({ ...options, readIssue: fakeReader({ labels: [SPEC_LABEL, 'epic:board'] }).read });

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toBe(TWO_EPICS_SENTENCE);
    expect([asked, swapped]).toEqual([[], []]);
    expect(passed.status).toBe('marked');
    expect(board.swapped()).toEqual(['#57 -spec:needs-work +spec:ready']);
  });

  it('refuses an issue already marked spec:ready rather than calling it already marked', async () => {
    const labels = [...TWO_EPICS, SPEC_READY_LABEL];
    const options = { gh: unusedGh().run, issue: 57, trust: fakeTrust().trust, ask: null, board: recordingBoard().board };

    const exit = await refusal(() => runIssueReady({ ...options, readIssue: fakeReader({ labels }).read }));
    const already = await runIssueReady({ ...options, readIssue: fakeReader({ labels: [SPEC_LABEL, SPEC_READY_LABEL] }).read });

    expect(exit.exitCode).toBe(2);
    expect(exit.message).toBe(TWO_EPICS_SENTENCE);
    expect(already.status).toBe('already');
  });

  it('runs after the author and the body, so an outsider and a thin body keep their own sentences', async () => {
    const options = { gh: unusedGh().run, issue: 57, ask: null, board: recordingBoard().board };

    const untrusted = await refusal(() => runIssueReady({
      ...options,
      trust: fakeTrust({ permission: 'read' }).trust,
      readIssue: fakeReader({ labels: TWO_EPICS }).read,
    }));
    const thin = await refusal(() => runIssueReady({
      ...options,
      trust: fakeTrust().trust,
      readIssue: fakeReader({ body: THIN, labels: TWO_EPICS }).read,
    }));

    expect(untrusted.message).toContain('has no write access');
    expect(thin.message).toContain('is not ready to plan from');
    expect([untrusted.message, thin.message].some((message) => message.includes('epic labels'))).toBe(false);
  });

  it('lets an issue through with no epic label, or with one no epic carries, which is the board\'s fault', () => {
    const issue = { number: 57, title: 'Issue 57', body: COMPLETE, state: 'OPEN' as const, author: 'maintainer' };

    expect(() => {
      requireOneEpic({ ...issue, labels: [SPEC_LABEL] });
    }).not.toThrow();
    expect(() => {
      requireOneEpic({ ...issue, labels: [SPEC_LABEL, 'epic:no-such-epic'] });
    }).not.toThrow();
  });

  it('refuses an epic issue carrying two epic labels, and names three when there are three', () => {
    const issue = { number: 12, title: 'Epic', body: '', state: 'OPEN' as const, author: 'maintainer' };
    const epic = (): void => {
      requireOneEpic({ ...issue, labels: ['type:epic', 'epic:board', 'epic:views', 'horizon:now'] });
    };
    const three = (): void => {
      requireOneEpic({ ...issue, labels: ['epic:a', 'epic:b', 'epic:c'] });
    };

    expect(epic).toThrow('#12 carries 2 epic labels (epic:board, epic:views)');
    expect(three).toThrow('#12 carries 3 epic labels (epic:a, epic:b, epic:c)');
  });
});

/** What a dispatched case's board answers. */
interface FakeBoard {
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly author?: string;
  readonly permission?: string;
  /** What `gh issue edit` answers instead. */
  readonly editResult?: GhResult;
}

/** A runner over one planted issue and one planted permission, and the commands it was handed. */
function dispatchedGh(board: FakeBoard = {}): {
  run: GhRunner;
  calls: () => readonly (readonly string[])[];
} {
  const calls: (readonly string[])[] = [];
  const ok = (stdout: string): Promise<GhResult> => Promise.resolve({ ok: true, stdout, stderr: '' });

  const run: GhRunner = (args) => {
    calls.push(args);
    const route = args.slice(0, 2).join(' ');
    if (route === 'issue view') {
      return ok(JSON.stringify({
        number: Number(args[2]),
        title: 'Issue 57',
        body: board.body ?? COMPLETE,
        state: 'OPEN',
        labels: (board.labels ?? [SPEC_LABEL]).map((name) => ({ name })),
        author: { login: board.author ?? 'maintainer' },
      }));
    }
    if (route === 'issue edit') {
      return board.editResult === undefined
        ? ok('')
        : Promise.resolve(board.editResult);
    }
    if (args[0] === 'api') {
      return ok(JSON.stringify({ permission: board.permission ?? 'admin', role_name: board.permission ?? 'admin' }));
    }
    return Promise.resolve({ ok: false, stdout: '', stderr: `no route for ${args.join(' ')}` });
  };
  return { run, calls: () => calls };
}

/** A `git` answering `origin`, so the repository label is {@link REPO}. */
const fakeGit: GitRunner = (args) => (args.join(' ') === 'remote get-url origin'
  ? { ok: true, stdout: `${ORIGIN}\n`, stderr: '' }
  : { ok: false, stdout: '', stderr: `no route for ${args.join(' ')}` });

/**
 * Typed by every dispatched case driving no ending of its own, so that
 * no case composes the real sources and spawns `git` and `gh` in the
 * scratch project it planted. The cases below that drive one hand the
 * command `ending` seams and leave it off.
 */
const NO_HINT = '--no-hint';

describe('rafa issue ready, dispatched', () => {
  /** A project of this file's own, one per case. */
  const plant = (): ReturnType<typeof plantProject> => plantProject(mkdtempSync(join(tempBase, 'case-')));

  it('asks through the prompter, sends one gh issue edit and prints the three lines', async () => {
    const gh = dispatchedGh();
    const asked: string[] = [];
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => ({
        say: () => undefined,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve('y');
        },
        close: () => undefined,
      }),
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(asked).toEqual(['Mark #57 spec:ready? [y/N] ']);
    expect(outcome).toEqual({
      exitCode: 0,
      stdout: `#57 was opened by maintainer, who has write access to ${REPO}\n`
        + '#57 fills every heading the spec template asks for, with no placeholder left\n'
        + 'Marked #57 spec:ready, and took spec:needs-work off it\n',
      stderr: '',
    });
    expect(gh.calls().at(-1)).toEqual([
      'issue', 'edit', '57', '--remove-label', SPEC_NEEDS_WORK_LABEL, '--add-label', SPEC_READY_LABEL,
    ]);
  });

  it('opens no prompter and sends no edit where standard input is no terminal', async () => {
    const gh = dispatchedGh();
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => false,
      openPrompter: () => {
        throw new Error('the run opened a prompter where there is no terminal');
      },
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('there is no terminal to ask on, so spec:ready was not added');
    expect(gh.calls().map((args) => args.slice(0, 2).join(' '))).toEqual(['issue view', 'api repos/{owner}/{repo}/collaborators/maintainer/permission']);
  });

  it('refuses an issue an outsider opened with exit 2, opening no prompter', async () => {
    const gh = dispatchedGh({ permission: 'read', author: 'outsider' });
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => {
        throw new Error('the run opened a prompter for an issue it refuses');
      },
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toBe(`issue #57 was opened by outsider, who has no write access to ${REPO};`
      + ' a member must open the spec\n');
    expect(outcome.stdout).toBe('');
  });

  it('refuses a body with gaps with exit 2, naming them and sending no edit', async () => {
    const gh = dispatchedGh({ body: THIN });
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => {
        throw new Error('the run opened a prompter for a body it refuses');
      },
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('issue #57 is not ready to plan from:');
    expect(gh.calls().some((args) => args[0] === 'issue' && args[1] === 'edit')).toBe(false);
  });

  it('refuses two epic labels with exit 2 on stderr, opening no prompter and sending no edit', async () => {
    const gh = dispatchedGh({ labels: TWO_EPICS });
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => {
        throw new Error('the run opened a prompter for an issue it refuses');
      },
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(outcome).toEqual({ exitCode: 2, stdout: '', stderr: `${TWO_EPICS_SENTENCE}\n` });
    expect(gh.calls().map((args) => args.slice(0, 2).join(' '))).toEqual(['issue view', 'api repos/{owner}/{repo}/collaborators/maintainer/permission']);
  });

  it('gives the report as the data of the one result event in json mode', async () => {
    const gh = dispatchedGh();
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => ({
        say: () => undefined,
        ask: () => Promise.resolve('n'),
        close: () => undefined,
      }),
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--output=json', NO_HINT], SUBJECTS, [command], plant());
    const results = eventsOf(outcome.stdout).filter((event) => event.type === 'result');

    expect(outcome.exitCode).toBe(0);
    expect(results).toHaveLength(1);
    expect(results[0]?.data).toMatchObject({
      issue: 57,
      status: 'declined',
      author: 'maintainer',
      trustedBy: 'permission',
    });
  });

  /** A command over `gh` where standard input is no terminal and no prompter may be opened. */
  function headless(gh: ReturnType<typeof dispatchedGh>): RafaCommand {
    return createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => false,
      openPrompter: () => {
        throw new Error('the run opened a prompter under --yes');
      },
    });
  }

  it('marks under --yes with no terminal, opening no prompter and sending one edit', async () => {
    const gh = dispatchedGh();

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--yes', NO_HINT], SUBJECTS, [headless(gh)], plant());

    expect(outcome).toEqual({
      exitCode: 0,
      stdout: `#57 was opened by maintainer, who has write access to ${REPO}\n`
        + '#57 fills every heading the spec template asks for, with no placeholder left\n'
        + 'Marked #57 spec:ready, and took spec:needs-work off it\n',
      stderr: '',
    });
    expect(gh.calls().at(-1)).toEqual([
      'issue', 'edit', '57', '--remove-label', SPEC_NEEDS_WORK_LABEL, '--add-label', SPEC_READY_LABEL,
    ]);
  });

  it('refuses an outsider and a body with gaps under --yes with exit 2, sending no edit', async () => {
    const outsider = dispatchedGh({ permission: 'read', author: 'outsider' });
    const thin = dispatchedGh({ body: THIN });

    const untrusted = await dispatchInProject(['issue', 'ready', '57', '--yes', NO_HINT], SUBJECTS, [headless(outsider)], plant());
    const gaps = await dispatchInProject(['issue', 'ready', '57', '--yes', NO_HINT], SUBJECTS, [headless(thin)], plant());

    expect(untrusted).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: `issue #57 was opened by outsider, who has no write access to ${REPO}; a member must open the spec\n`,
    });
    expect(gaps.exitCode).toBe(2);
    expect(gaps.stderr).toContain('issue #57 is not ready to plan from:');
    const edits = [...outsider.calls(), ...thin.calls()].filter((args) => args[0] === 'issue' && args[1] === 'edit');

    expect(edits).toEqual([]);
  });

  it('refuses a value given to --yes with exit 1, sending no command', async () => {
    const gh = dispatchedGh();

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--yes=maybe', NO_HINT], SUBJECTS, [headless(gh)], plant());

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toBe(`❌ --yes takes no value, and read "maybe" as one\nUsage: ${READY_USAGE}\n`);
    expect(gh.calls()).toEqual([]);
  });

  /** A command at a terminal whose prompter may not be opened, for the `--dry-run` cases. */
  function terminalWithoutPrompter(gh: ReturnType<typeof dispatchedGh>): RafaCommand {
    return createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => {
        throw new Error('the run opened a prompter under --dry-run');
      },
    });
  }

  it('refuses --dry-run with --yes with exit 1 naming both flags, sending no command', async () => {
    const gh = dispatchedGh();

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--dry-run', '--yes', NO_HINT], SUBJECTS, [headless(gh)], plant());

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('--dry-run');
    expect(outcome.stderr).toContain('--yes');
    expect(outcome.stderr).toContain(`Usage: ${READY_USAGE}`);
    expect(outcome.stdout).toBe('');
    expect(gh.calls()).toEqual([]);
  });

  it('checks at a terminal under --dry-run, opening no prompter and sending no edit, which the run without it sends', async () => {
    const dry = dispatchedGh();
    const plain = dispatchedGh();
    const answering = createIssueReadyCommand({
      openGh: () => plain.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => ({ say: () => undefined, ask: () => Promise.resolve('y'), close: () => undefined }),
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--dry-run', NO_HINT], SUBJECTS, [terminalWithoutPrompter(dry)], plant());
    await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [answering], plant());

    expect(outcome).toEqual({
      exitCode: 0,
      stdout: `#57 was opened by maintainer, who has write access to ${REPO}\n`
        + '#57 fills every heading the spec template asks for, with no placeholder left\n'
        + '#57 is ready to mark; --dry-run wrote nothing.\n',
      stderr: '',
    });
    expect(dry.calls().some((args) => args[0] === 'issue' && args[1] === 'edit')).toBe(false);
    expect(plain.calls().some((args) => args[0] === 'issue' && args[1] === 'edit')).toBe(true);
  });

  it('refuses a body with gaps under --dry-run with exit 2, naming the heading and sending no edit', async () => {
    const gh = dispatchedGh({ body: THIN });

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--dry-run', NO_HINT], SUBJECTS, [terminalWithoutPrompter(gh)], plant());

    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('issue #57 is not ready to plan from:');
    expect(outcome.stderr).toContain('"What you get" is missing');
    expect(gh.calls().some((args) => args[0] === 'issue' && args[1] === 'edit')).toBe(false);
  });

  it('gives status checked as the data of the one result event in json mode under --dry-run', async () => {
    const gh = dispatchedGh();

    const outcome = await dispatchInProject(
      ['issue', 'ready', '57', '--dry-run', '--output=json', NO_HINT],
      SUBJECTS,
      [terminalWithoutPrompter(gh)],
      plant(),
    );
    const results = eventsOf(outcome.stdout).filter((event) => event.type === 'result');

    expect(outcome.exitCode).toBe(0);
    expect(results).toHaveLength(1);
    expect(results[0]?.data).toMatchObject({ issue: 57, status: 'checked' });
  });

  it('refuses a value given to --dry-run with exit 1, sending no command', async () => {
    const gh = dispatchedGh();

    const outcome = await dispatchInProject(['issue', 'ready', '57', '--dry-run=maybe', NO_HINT], SUBJECTS, [headless(gh)], plant());

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('--dry-run takes no value');
    expect(gh.calls()).toEqual([]);
  });

  it('refuses a line naming no issue, a second word and a word that is no number, sending no command', async () => {
    const gh = dispatchedGh();
    const command = createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => false,
    });
    const project = plant();

    const none = await dispatchInProject(['issue', 'ready', NO_HINT], SUBJECTS, [command], project);
    const two = await dispatchInProject(['issue', 'ready', '57', '58', NO_HINT], SUBJECTS, [command], project);
    const word = await dispatchInProject(['issue', 'ready', 'next', NO_HINT], SUBJECTS, [command], project);

    expect([none.exitCode, two.exitCode, word.exitCode]).toEqual([1, 1, 1]);
    expect(none.stderr).toBe(`❌ Name the issue number to mark ready\nUsage: ${READY_USAGE}\n`);
    expect(two.stderr).toContain('Expected one issue number, got 2: 57 58');
    expect(word.stderr).toContain('"next" is no issue number');
    expect(gh.calls()).toEqual([]);
  });
});

describe('the ending it names the next step with', () => {
  /** A project of this block's own, one per case. */
  const plant = (): ReturnType<typeof plantProject> => plantProject(mkdtempSync(join(tempBase, 'ending-')));

  /** The command over a dispatched `gh`, answering the marking question with `answer`. */
  function commandAnswering(gh: ReturnType<typeof dispatchedGh>, answer: string, ending: ReadySeams['ending']): RafaCommand {
    return createIssueReadyCommand({
      openGh: () => gh.run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => ({
        say: () => undefined,
        ask: () => Promise.resolve(answer),
        close: () => undefined,
      }),
      ending,
    });
  }

  it('ends a run that marked the issue by naming the step that follows, last of all', async () => {
    const probe = endingProbe();
    const command = commandAnswering(dispatchedGh(), 'y', probe.seams);

    const outcome = await dispatchInProject(['issue', 'ready', '57'], SUBJECTS, [command], plant());

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout.trimEnd().split('\n')
      .at(-1)).toBe(ENDING_LINE);
    expect(probe.reads()).toBe(1);
  });

  it('reads nothing at all when the marking was declined, which the run that marked does read', async () => {
    const declined = endingProbe();
    const marked = endingProbe();

    const quiet = await dispatchInProject(
      ['issue', 'ready', '57'],
      SUBJECTS,
      [commandAnswering(dispatchedGh(), 'n', declined.seams)],
      plant(),
    );
    const loud = await dispatchInProject(
      ['issue', 'ready', '57'],
      SUBJECTS,
      [commandAnswering(dispatchedGh(), 'y', marked.seams)],
      plant(),
    );

    expect([declined.reads(), quiet.stdout.includes('↳ next: ')]).toEqual([0, false]);
    expect([marked.reads(), loud.stdout.includes(ENDING_LINE)]).toEqual([1, true]);
  });

  it('reads nothing where there was no terminal to mark it on', async () => {
    const probe = endingProbe();
    const command = createIssueReadyCommand({
      openGh: () => dispatchedGh().run,
      openGit: () => fakeGit,
      isTerminal: () => false,
      ending: probe.seams,
    });

    const outcome = await dispatchInProject(['issue', 'ready', '57'], SUBJECTS, [command], plant());

    expect(outcome.stdout).toContain('was not added');
    expect([probe.reads(), outcome.stdout.includes('↳ next: ')]).toEqual([0, false]);
  });

  it('reads nothing and prints nothing under --no-hint', async () => {
    const probe = endingProbe();
    const command = commandAnswering(dispatchedGh(), 'y', probe.seams);

    const outcome = await dispatchInProject(['issue', 'ready', '57', NO_HINT], SUBJECTS, [command], plant());

    expect(outcome.exitCode).toBe(0);
    expect([probe.reads(), outcome.stdout.includes('↳ next: ')]).toEqual([0, false]);
  });

  it('reads nothing under --dry-run, on a checked issue or one already carrying spec:ready', async () => {
    const checked = endingProbe();
    const already = endingProbe();

    const first = await dispatchInProject(
      ['issue', 'ready', '57', '--dry-run'],
      SUBJECTS,
      [commandAnswering(dispatchedGh(), 'y', checked.seams)],
      plant(),
    );
    const second = await dispatchInProject(
      ['issue', 'ready', '57', '--dry-run'],
      SUBJECTS,
      [commandAnswering(dispatchedGh({ labels: [SPEC_READY_LABEL] }), 'y', already.seams)],
      plant(),
    );

    expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
    expect([checked.reads(), already.reads()]).toEqual([0, 0]);
    expect(first.stdout.includes('↳ next: ') || second.stdout.includes('↳ next: ')).toBe(false);
  });

  it('declares the flag that turns it off beside --yes, which skips the marking question alone', () => {
    const command = createIssueReadyCommand();

    expect(command.flags.map((flag) => [flag.name, flag.type, flag.default]))
      .toEqual([['yes', 'boolean', undefined], ['dry-run', 'boolean', undefined], ['hint', 'boolean', true]]);
  });
});

describe('the ending service', () => {
  /** A project of this block's own, one per case. */
  const plant = (): ReturnType<typeof plantProject> => plantProject(mkdtempSync(join(tempBase, 'service-')));

  /** The line the stub prints through the context it was handed. */
  const STUB_LINE = 'the stubbed ending ran';

  /** What the stub was called with, one entry per call. */
  interface EndingCall {
    readonly context: RafaContext;
    readonly seams: EndingSeams | undefined;
  }

  /** The set the stubbed setup replaced, put back after each case; undefined when none was set up. */
  let replaced: RafaServices | null | undefined;

  afterEach(() => {
    if (replaced !== undefined) restoreServices(replaced);
    replaced = undefined;
  });

  /** Registers a recording `endWithNextStep` over the active set; see the stage's stubbed setup. */
  function stubEnding(): readonly EndingCall[] {
    const calls: EndingCall[] = [];
    const stub: RafaServices['endWithNextStep'] = (context, seams) => {
      calls.push({ context, seams });
      context.output.info(STUB_LINE);
      return Promise.resolve(null);
    };
    replaced = registerServices({ ...activeServices(), endWithNextStep: stub });
    return calls;
  }

  /** The command over a dispatched `gh`, answering yes, handing the ending `ending`. */
  function commandWith(ending: EndingSeams): RafaCommand {
    return createIssueReadyCommand({
      openGh: () => dispatchedGh().run,
      openGit: () => fakeGit,
      isTerminal: () => true,
      openPrompter: () => ({
        say: () => undefined,
        ask: () => Promise.resolve('y'),
        close: () => undefined,
      }),
      ending,
    });
  }

  it('calls the registered ending once, with the context of the run and the ending seams it was given', async () => {
    const calls = stubEnding();
    const ending: EndingSeams = { isTerminal: () => false };

    const outcome = await dispatchInProject(['issue', 'ready', '57'], SUBJECTS, [commandWith(ending)], plant());

    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.seams).toBe(ending);
    expect(calls[0]?.context.argv).toContain('57');
    expect(outcome.stdout.trimEnd().split('\n')
      .at(-1)).toBe(STUB_LINE);
  });

  it('never calls the registered ending under --dry-run, which the marked run calls', async () => {
    const calls = stubEnding();

    const dry = await dispatchInProject(['issue', 'ready', '57', '--dry-run'], SUBJECTS, [commandWith({})], plant());
    const dryCalls = calls.length;
    const marked = await dispatchInProject(['issue', 'ready', '57'], SUBJECTS, [commandWith({})], plant());

    expect([dry.exitCode, marked.exitCode]).toEqual([0, 0]);
    expect([dryCalls, calls.length]).toEqual([0, 1]);
    expect(dry.stdout.includes(STUB_LINE)).toBe(false);
  });

  it('refuses the ending of a marked run, naming the key and the root, while no service is registered', async () => {
    const held = registerServices({ ...activeServices() });
    restoreServices(null);
    let outcome: Awaited<ReturnType<typeof dispatchInProject>>;
    try {
      outcome = await dispatchInProject(['issue', 'ready', '57'], SUBJECTS, [commandWith({})], plant());
    } finally {
      restoreServices(held);
    }

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stdout).toContain('Marked #57 spec:ready');
    expect(outcome.stderr).toContain('service registry:');
    expect(outcome.stderr).toContain('endWithNextStep');
    expect(outcome.stderr).toContain('src/service-registry.ts');
  });
});

describe('the describe entry', () => {
  it('lists --yes as a boolean that is not required and has no default', () => {
    const ready = describeRegistry(CORE_REGISTRY, '0.0.0').subjects
      .find((subject) => subject.name === 'issue')
      ?.actions
      .find((action) => action.name === 'ready');

    expect(ready?.flags.find((flag) => flag.name === 'yes')).toMatchObject({
      type: 'boolean',
      required: false,
      default: null,
      aliases: [],
    });
    expect(ready?.examples.map((example) => example.cmd)).toContain('rafa issue ready 57 --yes');
  });

  it('lists --dry-run as a boolean that is not required and has no default, with its example', () => {
    const ready = describeRegistry(CORE_REGISTRY, '0.0.0').subjects
      .find((subject) => subject.name === 'issue')
      ?.actions
      .find((action) => action.name === 'ready');

    expect(ready?.flags.find((flag) => flag.name === 'dry-run')).toMatchObject({
      type: 'boolean',
      required: false,
      default: null,
      aliases: [],
    });
    expect(ready?.examples.map((example) => example.cmd)).toContain('rafa issue ready 57 --dry-run');
  });
});

describe('issue.ready, the question', () => {
  /** What a report names when nobody answered. */
  const UNANSWERED = { id: 'issue.ready', flag: '--yes' };

  /** The three lines of a run with nobody to ask, as text mode writes them. */
  const UNASKED = `#57 was opened by maintainer, who has write access to ${REPO}\n`
    + '#57 fills every heading the spec template asks for, with no placeholder left\n'
    + '#57 is ready to mark; there is no terminal to ask on, so spec:ready was not added.'
    + ' Run rafa issue ready 57 where an answer can be typed\n';

  /** A project of this block's own, one per run. */
  const plant = (): ReturnType<typeof plantProject> => plantProject(mkdtempSync(join(tempBase, 'question-')));

  /** The data of the one result event a json run wrote. */
  function dataOf(stdout: string): unknown {
    const results = eventsOf(stdout).filter((event) => event.type === 'result');
    expect(results).toHaveLength(1);
    return results[0]?.data;
  }

  /** Whether an edit was sent, which is the one write. */
  function edited(gh: ReturnType<typeof dispatchedGh>): boolean {
    return gh.calls().some((args) => args[0] === 'issue' && args[1] === 'edit');
  }

  /** Runs the command over the two terminal seams, the prompter answering `answer`. */
  async function seamed(terminal: boolean, answer: string, words: readonly string[]): ReturnType<typeof dispatchInProject> {
    const command = createIssueReadyCommand({
      openGh: () => dispatchedGh().run,
      openGit: () => fakeGit,
      isTerminal: () => terminal,
      openPrompter: () => ({ say: () => undefined, ask: () => Promise.resolve(answer), close: () => undefined }),
    });
    return dispatchInProject(['issue', 'ready', '57', ...words, NO_HINT], SUBJECTS, [command], plant());
  }

  /** Runs `body` with standard input reading as a terminal or not, and puts the real reading back. */
  async function withStdin<T>(isTTY: boolean, body: () => Promise<T>): Promise<T> {
    const real = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: isTTY, configurable: true });
    try {
      return await body();
    } finally {
      if (real === undefined) Reflect.deleteProperty(process.stdin, 'isTTY');
      else Object.defineProperty(process.stdin, 'isTTY', real);
    }
  }

  /** What a run asked through the active asker left. */
  interface AskedRun {
    readonly run: Awaited<ReturnType<typeof dispatchInProject>>;
    /** Every questionnaire the asker was handed. */
    readonly asked: readonly Questionnaire[];
    readonly wrote: boolean;
  }

  /**
   * Runs the command with neither terminal seam, under an active asker that
   * ends every questionnaire as `outcome`. The asker is set inside the
   * command's `run`, since the dispatcher sets its own around it.
   */
  async function askedBy(outcome: AskOutcome, words: readonly string[] = [], isTTY = true): Promise<AskedRun> {
    const gh = dispatchedGh();
    const asked: Questionnaire[] = [];
    const asker: Asker = {
      ask: (questionnaire) => {
        asked.push(questionnaire);
        return Promise.resolve(outcome);
      },
    };
    const ready = createIssueReadyCommand({ openGh: () => gh.run, openGit: () => fakeGit });
    const command: RafaCommand = { ...ready, run: (context) => runWithAsker(asker, () => ready.run(context)) };
    const run = await withStdin(isTTY, () => dispatchInProject(['issue', 'ready', '57', ...words, NO_HINT], SUBJECTS, [command], plant()));
    return { run, asked, wrote: edited(gh) };
  }

  it('reads as readyQuestion spells it, the [y/N] marked as a choice', () => {
    const question = issueReadyQuestion(57);

    expect(question).toMatchObject({ ...UNANSWERED, kind: 'confirm' });
    expect(plainLine(question.text)).toBe('Mark #57 spec:ready? [y/N] ');
    expect(question.text.parts.filter(({ mark }) => mark !== undefined)).toEqual([{ text: '[y/N]', mark: 'choice' }]);
  });

  it('is named with its flag in the json result of an unasked run, which exits 0', async () => {
    const run = await seamed(false, 'y', ['--output=json']);

    expect(run.exitCode).toBe(0);
    expect(dataOf(run.stdout)).toMatchObject({ status: 'unasked', unanswered: UNANSWERED });
  });

  it('leaves the text of an unasked run as it was, byte for byte', async () => {
    expect(await seamed(false, 'y', [])).toEqual({ exitCode: 0, stdout: UNASKED, stderr: '' });
  });

  it.each<[string, string, readonly string[]]>([
    ['marked', 'y', []],
    ['declined', 'n', []],
    ['checked', 'y', ['--dry-run']],
  ])('is not named by a %s result', async (status, answer, words) => {
    const run = await seamed(true, answer, [...words, '--output=json']);
    const data = dataOf(run.stdout);

    expect(run.exitCode).toBe(0);
    expect(data).toMatchObject({ status });
    expect(data).not.toHaveProperty('unanswered');
  });

  it('is not named by a --dry-run result with no terminal either', async () => {
    const data = dataOf((await seamed(false, 'y', ['--dry-run', '--output=json'])).stdout);

    expect(data).toMatchObject({ status: 'checked' });
    expect(data).not.toHaveProperty('unanswered');
  });

  it('goes to the active asker where no terminal seam was given, and marks on a yes', async () => {
    const { run, asked, wrote } = await askedBy({ outcome: 'answered', answers: { 'issue.ready': true } });

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(asked).toEqual([{ questions: [issueReadyQuestion(57)] }]);
    expect(wrote).toBe(true);
  });

  it.each<[string, AskOutcome]>([
    ['a no', { outcome: 'answered', answers: { 'issue.ready': false } }],
    ['a question turned away', { outcome: 'declined' }],
  ])('ends as declined on %s from the active asker, naming no question', async (_name, outcome) => {
    const { run, asked, wrote } = await askedBy(outcome, ['--output=json']);
    const data = dataOf(run.stdout);

    expect([run.exitCode, asked.length, wrote]).toEqual([0, 1, false]);
    expect(data).toMatchObject({ status: 'declined', message: '#57 was left unmarked' });
    expect(data).not.toHaveProperty('unanswered');
  });

  it('ends as unasked, with the same words and question, when the active asker finds nobody to ask', async () => {
    const outcome: AskOutcome = { outcome: 'unanswered', question: issueReadyQuestion(57) };
    const text = await askedBy(outcome);
    const json = await askedBy(outcome, ['--output=json']);

    expect(text.run).toEqual({ exitCode: 0, stdout: UNASKED, stderr: '' });
    expect(json.run.exitCode).toBe(0);
    expect(dataOf(json.run.stdout)).toMatchObject({ status: 'unasked', unanswered: UNANSWERED });
    expect([text.asked.length, json.asked.length, text.wrote, json.wrote]).toEqual([1, 1, false, false]);
  });

  it('calls no asker where standard input is no terminal, nor under --yes', async () => {
    const yes: AskOutcome = { outcome: 'answered', answers: { 'issue.ready': true } };
    const piped = await askedBy(yes, [], false);
    const flagged = await askedBy({ outcome: 'declined' }, ['--yes']);

    expect([piped.run.stdout, piped.asked, piped.wrote]).toEqual([UNASKED, [], false]);
    expect([flagged.run.exitCode, flagged.asked, flagged.wrote]).toEqual([0, [], true]);
  });
});

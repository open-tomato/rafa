/**
 * The release stage as `start/wrap-up-run.ts` wires it around the
 * wrap-up session.
 *
 * `release/prepare.ts`, `release/verify.ts` and `start/release-stage.ts`
 * are each driven through their own seams beside their own module, and
 * every one of those suites answers what the stage DOES. None of them
 * can answer where the loop runs it, which is this file's one claim:
 * step 1 before the wrap-up session, the record handed to that session,
 * step 3 after it returns, and all three BEFORE the CI gate. A second
 * claim is which directory each of those calls is pointed at.
 *
 * `runWrapUp` itself is driven only for the prompts its sessions are
 * handed (the last `describe`, over stand-in `claude` and `gh` executables
 * on a scratch PATH): it spawns a real Claude session, a real `git push` and
 * the real CI gate with no injected seam, as the wrap-up branch did
 * while it sat in `start.ts`, whose suite explains the same choice. So
 * the wiring is read off the source instead, and read
 * STRUCTURALLY: the module is parsed with TypeScript, `runWrapUp`'s body
 * is located, and every call inside it is collected in source order
 * with its arguments as written. A substring check could not tell a
 * finish that runs after the CI gate from one that runs before it,
 * since both spell the same call; the order this reader answers can.
 * `start.test.ts` holds the other half: that `start.ts`'s `if
 * (!taskInfo)` branch calls `runWrapUp` and nothing else.
 *
 * ## The controls
 *
 * A reader that found nothing, or that answered a fixed order, would
 * pass every assertion below on any source at all. So each ordering
 * claim is paired with a PLANTED `runWrapUp` of the same shape that
 * breaks it — the finish moved above the session, the finish moved
 * below the CI gate, the session handed no record — and the case
 * asserts the reader reports the planted order, which is what makes its
 * reading of the module a reading rather than a coincidence.
 *
 * ## The mutation grid
 *
 * The same three mutations were first driven on 2026-09-20 against the
 * branch as it then sat in `start.ts`. They were driven again on
 * 2026-09-30 against this module, one run each over this file,
 * `tests/plan-injection.test.ts` and `start/pr-lifecycle.test.ts`, with
 * this file's 12 cases green before and after and the module restored
 * byte-identical (`cmp`) after every one:
 *
 *   - the finish moved below the `ciWait` block: 1 case, the CI-gate
 *     ordering, and the planted control beside it stayed green.
 *   - the record handed to `preserveProgress` replaced by `null`: 1 case
 *     here, and one in `tests/plan-injection.test.ts`, which pins the
 *     same call as a literal. The serving and checkout cases stayed
 *     green, as they read other positions of that call.
 *   - the preparation moved below the session: 1 case, the first
 *     ordering.
 *
 * ## The delivered pull request
 *
 * The delivery (`deliverPullRequest`) is the one part of the branch
 * that IS driven: it reaches the provider, the retry session and the
 * runner's attempt only through `PullRequestDeliverySeams`, so its cases
 * run stand-ins that record each call and answer each reading in turn,
 * with no `gh`, no session and no git. Where it sits in `runWrapUp`, and
 * that a blocked delivery ends the run before `finished()`, is read off
 * the source as the release's order is, beside a planted control.
 *
 * ## The retarget
 *
 * Where `runWrapUp` retargets the delivered pull request — after a
 * delivery that was neither blocked nor interrupted, before the CI gate,
 * over the one `base` it resolved — is read off the source too, beside a
 * planted control. What reaches `gh` for each of the three openers is
 * driven: the delivery runs over the stand-ins below, reading pull
 * requests the recorded `gh` fake (`pr/gh-fake.ts`) holds, and the pull
 * request it answers is handed to `retargetPullRequest` over the real
 * `gh` adapter on that fake, as `runWrapUp` hands it.
 *
 * ## The release written into a late pull request
 *
 * Where `runWrapUp` writes the release's forecast or sentence again —
 * after a delivered delivery, before the retarget and the CI gate — is
 * read off the source, beside a planted control. What reaches the body
 * is driven over one recorded `gh` fake: a real `finishRelease` (its
 * git, push and forecast stubbed by `tests/release-stage-fixtures.ts`)
 * writes through the fake's adapter, the delivery reads the same fake,
 * a retry or runner stand-in plants the pull request it opens there,
 * and `carryReleaseIntoPullRequest` writes through it once more, so the
 * `gh pr edit --body` calls the fake recorded are every body write the
 * run made.
 */
import type { CliEvent } from '@open-tomato/rafa/ports';
import type { Instinct } from '@open-tomato/rafa-inventory/schema/instinct';
import type { FakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import type { PullRequests, PullRequestSummary } from '@open-tomato/rafa-pr/pr/index';
import type { ReleaseFinish } from '@open-tomato/rafa-run/start/release-stage';
import type { PullRequestDelivery, PullRequestDeliverySeams, RunnerAttempt } from '@open-tomato/rafa-run/start/wrap-up-run';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import ts from 'typescript';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { setActiveOutput } from '@open-tomato/rafa/core/output';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { assumptionsHeading } from '@open-tomato/rafa-board/board/review-stamp';
import { localInstinctsDir } from '@open-tomato/rafa-inventory/adapters/learning/local';
import { actionHash } from '@open-tomato/rafa-inventory/learning/index';
import { writeInstinct } from '@open-tomato/rafa-inventory/schema/instinct';
import { createGhPullRequests } from '@open-tomato/rafa-pr/pr/gh';
import { createFakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import { retargetPullRequest } from '@open-tomato/rafa-pr/start/pr-retarget';
import { readOlderWork } from '@open-tomato/rafa-run/start/claim-catch-up';
import { bindEventsFile, unbindEventsFile } from '@open-tomato/rafa-run/start/loop-events';
import { recutLine } from '@open-tomato/rafa-run/start/preflight-claim';
import { NO_PROVIDER_REASON } from '@open-tomato/rafa-run/start/promoted-check';
import { carryReleaseIntoPullRequest } from '@open-tomato/rafa-run/start/release-body';
import { finishRelease } from '@open-tomato/rafa-run/start/release-stage';
import { buildWrapUpPrompt } from '@open-tomato/rafa-run/start/wrap-up';
import { DELIVERY_BLOCKED_TAIL, deliverPullRequest, emitPullRequestEvent, planIssueNumber, runnerPrInputFor, runWrapUp } from '@open-tomato/rafa-run/start/wrap-up-run';

import { plantProjectConfig, plantScratchRepo } from '../../cli-capture.js';
import { COMMITTED, FORECAST_LINE, prepared, PROVIDER_GH, SETTINGS, stub, VERIFIED } from '../../release-stage-fixtures.js';

/** One call inside `runWrapUp`, as the source writes it. */
interface BodyCall {
  /** The function's name: an identifier, or the member of a property access. */
  readonly name: string;
  /** Each argument as it is written, so a case reads what was handed over. */
  readonly args: readonly string[];
  /** The `const` the call's value was bound to, or null when it was not. */
  readonly bound: string | null;
}

/** The name a callee expression carries, or null for a shape with none. */
function calleeName(expression: ts.Expression): string | null {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

/** The body of the `runWrapUp` function a source declares. */
function runWrapUpBody(file: ts.SourceFile): ts.Block {
  const declaration = file.statements.find(
    (statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === 'runWrapUp',
  );
  if (declaration?.body === undefined) throw new Error('the source declares no `runWrapUp` with a body');
  return declaration.body;
}

/**
 * Every call `runWrapUp` in `source` makes, in source order.
 *
 * The walk goes into nested statements, so the CI gate's call inside
 * `if (ciWait)` is read in the position it really runs in, and a call
 * moved into or out of that block moves in the answer.
 */
function wrapUpCalls(source: string): readonly BodyCall[] {
  const file = ts.createSourceFile('wrap-up-run.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: BodyCall[] = [];
  const visit = (node: ts.Node, bound: string | null): void => {
    const binding = ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      ? node.name.text
      : bound;
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (name !== null) {
        found.push({ name, args: node.arguments.map((argument) => argument.getText(file)), bound: binding });
      }
    }
    ts.forEachChild(node, (child) => visit(child, binding));
  };
  visit(runWrapUpBody(file), null);
  return found;
}

/** The bindings a source imports from `module`, sorted. */
function importedFrom(source: string, module: string): readonly string[] {
  const file = ts.createSourceFile('wrap-up-run.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== module) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) names.push(element.name.text);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

/** `start/wrap-up-run.ts` as it stands, the source every case below reads. */
const WRAP_UP_RUN = readFileSync(new URL('../../../../packages/rafa-run/src/start/wrap-up-run.ts', import.meta.url), 'utf8');

/** Its `runWrapUp` body, and the names it calls in order. */
const CALLS = wrapUpCalls(WRAP_UP_RUN);
const NAMES = CALLS.map((call) => call.name);

/** The first call named `name`, or a failure naming what was found instead. */
function callTo(calls: readonly BodyCall[], name: string): BodyCall {
  const found = calls.find((call) => call.name === name);
  if (found === undefined) {
    throw new Error(`the body makes no call to ${name}; it calls ${calls.map((call) => call.name).join(', ')}`);
  }
  return found;
}

/**
 * A source declaring one `runWrapUp` made of `body`, for a control to
 * read: the same shape the module carries, with the statements a case
 * wants to see the reader report.
 */
function plantedModule(body: readonly string[]): string {
  return [
    'export async function runWrapUp(input: WrapUpRunInput): Promise<void> {',
    ...body.map((line) => `  ${line}`),
    '}',
  ].join('\n');
}

/** Step 1, as a planted body writes it. */
const PREPARE = 'const release = prepareReleaseStage({ repoRoot, settings, planStub, planContent });';

/** The wrap-up session, handed the record step 1 answered. */
const SESSION = 'await preserveProgress(planContent, settingSources, release, serving, wrapUpLearning, base, checkout, readProvider().provider, { stepOnly, olderWork });';

/** Step 3, over that same record. */
const FINISH = 'await finishRelease({ repoRoot, preparation: release });';

/** The CI gate, inside the `ciWait` block it really sits in. */
const GATE: readonly string[] = [
  'if (ciWait) {',
  '  await verifyPullRequest(timeout, attempts, settingSources);',
  '}',
];

/** The calls a planted body made of `body` makes, in source order. */
function planted(body: readonly string[]): readonly BodyCall[] {
  return wrapUpCalls(plantedModule(body));
}

describe('the release stage as runWrapUp wires it', () => {
  it('prepares the release before the wrap-up session and finishes it after', () => {
    expect(NAMES).toContain('prepareReleaseStage');
    expect(NAMES.indexOf('prepareReleaseStage')).toBeLessThan(NAMES.indexOf('preserveProgress'));
    expect(NAMES.indexOf('preserveProgress')).toBeLessThan(NAMES.indexOf('finishRelease'));
  });

  it('reads a finish moved above the session as being above it', () => {
    // The control for the case above: the same reader over a body that
    // finishes the release before the session answers that order, so
    // the claim it makes about the module could have failed.
    const names = planted([PREPARE, FINISH, SESSION, ...GATE]).map((call) => call.name);

    expect(names.indexOf('finishRelease')).toBeLessThan(names.indexOf('preserveProgress'));
  });

  it('finishes the release before the CI gate', () => {
    expect(NAMES).toContain('verifyPullRequest');
    expect(NAMES.indexOf('finishRelease')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
  });

  it('reads a finish moved below the CI gate as being below it', () => {
    // The control for the case above: a release pushed after the wait
    // started is the mistake that ordering exists to prevent, and the
    // reader reports it where it is.
    const names = planted([PREPARE, SESSION, ...GATE, FINISH]).map((call) => call.name);

    expect(names.indexOf('verifyPullRequest')).toBeLessThan(names.indexOf('finishRelease'));
  });

  it('hands the session and the finish the very record the preparation answered', () => {
    expect(callTo(CALLS, 'prepareReleaseStage').bound).toBe('release');
    expect(callTo(CALLS, 'preserveProgress').args).toEqual(['planContent', 'settingSources', 'release', 'serving', 'wrapUpLearning', 'base', 'checkout', 'readProvider().provider', '{ stepOnly, olderWork }']);
    expect(callTo(CALLS, 'finishRelease').args[0]).toContain('preparation: release');
  });

  it('reads a session handed no record as being handed none', () => {
    // The control for the case above: a `preserveProgress` call whose
    // third argument is gone reads as two arguments, so the assertion
    // on the module is about what is written there.
    const calls = planted([PREPARE, 'await preserveProgress(planContent, settingSources);', FINISH, ...GATE]);

    expect(callTo(calls, 'preserveProgress').args).toEqual(['planContent', 'settingSources']);
  });

  it('builds step 1 from the run\'s own root, config, plan stub and plan', () => {
    const [input] = callTo(CALLS, 'prepareReleaseStage').args;

    expect(input).toContain('repoRoot');
    expect(input).toContain('settings');
    expect(input).toContain('planStub');
    expect(input).toContain('planContent');
  });

  it('takes both halves of the stage from start/release-stage.ts', () => {
    // `planTitleIn` is the title the runner-opened pull request is given,
    // read as the fragment's is; it is no third half of the stage.
    expect(importedFrom(WRAP_UP_RUN, './release-stage.js')).toEqual(['finishRelease', 'planTitleIn', 'prepareReleaseStage']);

    // The control: the reader answers the module asked for and not any
    // import at all, so the list above is that module's own.
    expect(importedFrom(WRAP_UP_RUN, './wrap-up.js')).toEqual(['openPullRequestNumber', 'preserveProgress', 'WrapUpLearning']);
  });
});

describe('the two directories runWrapUp points each call at', () => {
  it('serves the wrap-up session from what start() hands it', () => {
    // `serving` is built at the project root in `start.ts`, so a worktree
    // run's wrap-up is served the main checkout's `.rafa/`.
    expect(callTo(CALLS, 'preserveProgress').args).toContain('serving');
  });

  it('runs the release, the wrap-up and the CI gate in the checkout', () => {
    expect(callTo(CALLS, 'prepareReleaseStage').args[0]).toContain('checkout,');
    // The checkout is the session's last directory; the run's provider follows it, then the extras.
    expect(callTo(CALLS, 'preserveProgress').args.slice(-3)).toEqual(['checkout', 'readProvider().provider', '{ stepOnly, olderWork }']);
    expect(callTo(CALLS, 'finishRelease').args[0]).toContain('repoRoot: checkout');
    expect(callTo(CALLS, 'prLifecycleSeamsIn').args).toEqual(['checkout']);
  });

  it('guards the release commit against the HEAD the wrap-up session\'s commits left', () => {
    expect(callTo(CALLS, 'haltIfWrapUpMoved').args).toEqual(['{ expected: expectWrapUpCommits(expected), before: \'release\' }']);
    expect(NAMES.indexOf('preserveProgress')).toBeLessThan(NAMES.indexOf('haltIfWrapUpMoved'));
    expect(NAMES.indexOf('haltIfWrapUpMoved')).toBeLessThan(NAMES.indexOf('finishRelease'));
  });

  it('marks the session record at the wrap-up\'s start and, last of all, its finish', () => {
    expect(NAMES[0]).toBe('wrapUpStarted');
    expect(NAMES.at(-1)).toBe('finished');
  });

  it('writes the pull-request phase just before the CI gate, inside its block, and hands the gate the session', () => {
    const gate = callTo(CALLS, 'verifyPullRequest');

    expect(NAMES.indexOf('finishRelease')).toBeLessThan(NAMES.indexOf('pullRequestStarted'));
    expect(NAMES.indexOf('pullRequestStarted') + 1).toBe(NAMES.indexOf('verifyPullRequest'));
    expect(WRAP_UP_RUN).toMatch(/if \(ciWait\) \{\n\s*emitLoopEvent\(\{ kind: 'wrap-up', phase: 'ci' \}\);\n\s*session\.pullRequestStarted\(\);/);
    expect(gate.args.at(-1)).toBe('session');
  });

  it('reads a phase written after the gate, and a gate handed no session, as such', () => {
    // The control for the case above: the same reader over a body that
    // writes the phase once the gate is over, and hands the gate no
    // session, answers that order and that last argument.
    const calls = planted([PREPARE, SESSION, FINISH, ...GATE, 'session.pullRequestStarted();']);
    const names = calls.map((call) => call.name);

    expect(names.indexOf('verifyPullRequest')).toBeLessThan(names.indexOf('pullRequestStarted'));
    expect(callTo(calls, 'verifyPullRequest').args.at(-1)).toBe('settingSources');
  });
});

describe('where runWrapUp delivers the pull request', () => {
  it('delivers it after the release is finished and before the CI gate', () => {
    expect(NAMES).toContain('deliverPullRequest');
    expect(NAMES.indexOf('finishRelease')).toBeLessThan(NAMES.indexOf('deliverPullRequest'));
    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('pullRequestStarted'));
    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
  });

  it('reads a delivery planted after the CI gate as being after it', () => {
    // The control for the case above.
    const names = planted([PREPARE, SESSION, FINISH, ...GATE, 'await deliverPullRequest(delivery, seams);']).map((call) => call.name);

    expect(names.indexOf('verifyPullRequest')).toBeLessThan(names.indexOf('deliverPullRequest'));
  });

  it('hands the delivery the first session\'s final message, the run\'s branch and loop.wrapUp.retries', () => {
    const [delivery] = callTo(CALLS, 'deliverPullRequest').args;

    expect(callTo(CALLS, 'preserveProgress').bound).toBe('finalMessage');
    expect(delivery).toContain('previousMessage: finalMessage');
    expect(delivery).toContain('branch: expected.branch');
    expect(delivery).toContain('retries: settings.loopWrapUpRetries');
  });

  it('delivers only under a provider other than none', () => {
    expect(WRAP_UP_RUN).toMatch(/if \(readProvider\(\)\.provider !== 'none'\) \{\n\s*const delivery = await deliverPullRequest\(/);
  });

  it('ends a blocked delivery with exit 1 before the session is marked finished', () => {
    const blocked = WRAP_UP_RUN.indexOf('if (delivery.kind === \'blocked\') throw new CommandExit(1, delivery.message);');
    const interrupted = WRAP_UP_RUN.indexOf('if (delivery.kind === \'interrupted\') return;');

    expect(blocked).toBeGreaterThan(-1);
    expect(interrupted).toBeGreaterThan(-1);
    expect(blocked).toBeLessThan(WRAP_UP_RUN.indexOf('session.finished();'));
    expect(interrupted).toBeLessThan(WRAP_UP_RUN.indexOf('session.finished();'));
  });
});

describe('where runWrapUp retargets the delivered pull request', () => {
  it('retargets it after the delivery and before the CI gate, over the base resolved once', () => {
    const retarget = callTo(CALLS, 'retargetPullRequest');

    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('retargetPullRequest'));
    expect(NAMES.indexOf('retargetPullRequest')).toBeLessThan(NAMES.indexOf('pullRequestStarted'));
    expect(NAMES.indexOf('retargetPullRequest')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
    expect(retarget.args.slice(0, 2)).toEqual(['delivery.pull', 'base']);
    expect(NAMES.filter((name) => name === 'resolveBaseBranch')).toHaveLength(1);
    expect(callTo(CALLS, 'resolveBaseBranch').bound).toBe('base');
  });

  it('retargets only after a blocked or interrupted delivery has left', () => {
    const retarget = WRAP_UP_RUN.indexOf('await retargetPullRequest(delivery.pull, base,');

    expect(retarget).toBeGreaterThan(WRAP_UP_RUN.indexOf('if (delivery.kind === \'interrupted\') return;'));
    expect(retarget).toBeGreaterThan(WRAP_UP_RUN.indexOf('if (delivery.kind === \'blocked\') throw new CommandExit(1, delivery.message);'));
    expect(retarget).toBeLessThan(WRAP_UP_RUN.indexOf('if (ciWait) {'));
  });

  it('reads a retarget planted after the CI gate as being after it', () => {
    // The control for the first case: the same reader over a body that
    // retargets once the gate is over answers that order.
    const names = planted([
      PREPARE,
      SESSION,
      FINISH,
      'const delivery = await deliverPullRequest(input, seams);',
      ...GATE,
      'await retargetPullRequest(delivery.pull, base, seams);',
    ]).map((call) => call.name);

    expect(names.indexOf('verifyPullRequest')).toBeLessThan(names.indexOf('retargetPullRequest'));
  });
});

describe('where runWrapUp marks a forced wrap-up\'s pull request a draft', () => {
  /** Where the delivered pull request's `pr` event is emitted. */
  const DELIVERED_EMIT = WRAP_UP_RUN.indexOf('await emitPullRequestEvent(expected.branch, delivery.kind');

  it('marks it right after the delivery and before its pr event, over the delivered number and the passed-over tasks', () => {
    const marked = callTo(CALLS, 'markForcedDraft');

    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('markForcedDraft'));
    expect(WRAP_UP_RUN.indexOf('await markForcedDraft(')).toBeGreaterThan(-1);
    expect(WRAP_UP_RUN.indexOf('await markForcedDraft(')).toBeLessThan(DELIVERED_EMIT);
    expect(marked.args).toEqual(['delivery.pull.number', 'passedOver', 'forcedDraftSeamsIn(checkout)']);
    expect(marked.bound).toBe('drafted');
    expect(WRAP_UP_RUN).toContain('const drafted = delivery.kind !== \'delivered\' || passedOver.length === 0\n      || await markForcedDraft(');
  });

  it('emits the pr event only once the pull request is a draft, or needs none', () => {
    const guard = WRAP_UP_RUN.indexOf('if (drafted) {');

    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(DELIVERED_EMIT);
    expect(WRAP_UP_RUN.slice(guard, DELIVERED_EMIT)).not.toContain('}');
  });

  it('ends a run whose draft was refused after the retarget, before the CI gate and the finish', () => {
    const refused = callTo(CALLS, 'refuseUndraftedPullRequest');

    expect(refused.args).toEqual(['delivery.pull.number']);
    expect(WRAP_UP_RUN).toContain('if (!drafted) refuseUndraftedPullRequest(delivery.pull.number);');
    expect(NAMES.indexOf('retargetPullRequest')).toBeLessThan(NAMES.indexOf('refuseUndraftedPullRequest'));
    expect(NAMES.indexOf('refuseUndraftedPullRequest')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
    expect(NAMES.indexOf('refuseUndraftedPullRequest')).toBeLessThan(NAMES.lastIndexOf('finished'));
  });
});

/** The run's branch in every delivery case. */
const BRANCH = 'feat/rafa-579-loop-run-ends-delivered';

/** An open pull request as the provider answers it. */
function pull(number: number): PullRequestSummary {
  return {
    number,
    title: 'rafa-579: A loop run ends delivered',
    url: `https://github.com/o/r/pull/${String(number)}`,
    state: 'open',
    headRefName: BRANCH,
    baseRefName: 'main',
    author: { login: 'rafa', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-10-01T00:00:00Z',
  };
}

/** What a stand-in's readings answer, one per lookup, the last repeated. */
type Reading = PullRequestSummary | null | Error;

/** Stand-in seams recording every call, in order. */
function standIn(answers: {
  readonly readings: readonly Reading[];
  readonly runner?: RunnerAttempt;
  readonly interruptedAfter?: number;
}): { readonly seams: PullRequestDeliverySeams; readonly calls: string[]; readonly handed: string[] } {
  const calls: string[] = [];
  const handed: string[] = [];
  let lookups = 0;
  let retries = 0;
  const seams: PullRequestDeliverySeams = {
    findOpen: (branch) => {
      calls.push(`findOpen ${branch}`);
      const answer = answers.readings[Math.min(lookups, answers.readings.length - 1)] ?? null;
      lookups += 1;
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
    retry: (previousMessage) => {
      retries += 1;
      calls.push(`retry ${String(retries)}`);
      handed.push(previousMessage);
      return Promise.resolve(`retry ${String(retries)} final message`);
    },
    openRunnerPullRequest: () => {
      calls.push('runner');
      return Promise.resolve(answers.runner ?? { kind: 'opened', pull: pull(601), warnings: [] });
    },
    isInterrupted: () => answers.interruptedAfter !== undefined && retries >= answers.interruptedAfter,
  };
  return { seams, calls, handed };
}

describe('deliverPullRequest', () => {
  const warned: string[] = [];
  const informed: string[] = [];

  beforeEach(() => {
    warned.length = 0;
    informed.length = 0;
    setActiveOutput(sinkOutput({ warn: (line) => warned.push(line), info: (line) => informed.push(line) }));
  });

  afterEach(() => {
    setActiveOutput(null);
  });

  /** One delivery over `retries` from the message `first`. */
  function deliver(seams: PullRequestDeliverySeams, retries: number | false = 1): Promise<PullRequestDelivery> {
    return deliverPullRequest({ branch: BRANCH, retries, previousMessage: 'first final message' }, seams);
  }

  it('answers the pull request the wrap-up opened, spending no retry and no runner attempt', async () => {
    const { seams, calls } = standIn({ readings: [pull(600)] });

    const delivery = await deliver(seams);

    expect(delivery).toEqual({ kind: 'delivered', pull: pull(600), by: 'wrap-up', retriesSpent: 0 });
    expect(calls).toEqual([`findOpen ${BRANCH}`]);
    expect(warned).toEqual([]);
  });

  it('spends one retry handed the first session\'s message, and answers the pull request it opened', async () => {
    const { seams, calls, handed } = standIn({ readings: [null, pull(600)] });

    const delivery = await deliver(seams);

    expect(delivery).toEqual({ kind: 'delivered', pull: pull(600), by: 'retry', retriesSpent: 1 });
    expect(calls).toEqual([`findOpen ${BRANCH}`, 'retry 1', `findOpen ${BRANCH}`]);
    expect(handed).toEqual(['first final message']);
    expect(warned[0]).toContain(`No open pull request for ${BRANCH} after the wrap-up session: running retry wrap-up session 1 of 1`);
  });

  it('opens the pull request itself after the last retry left none, reading again after each', async () => {
    const { seams, calls, handed } = standIn({ readings: [null] });

    const delivery = await deliver(seams, 2);

    expect(delivery).toEqual({ kind: 'delivered', pull: pull(601), by: 'runner', retriesSpent: 2 });
    expect(calls).toEqual([
      `findOpen ${BRANCH}`,
      'retry 1',
      `findOpen ${BRANCH}`,
      'retry 2',
      `findOpen ${BRANCH}`,
      'runner',
    ]);
    // Each retry quotes the session just before it, not the first one.
    expect(handed).toEqual(['first final message', 'retry 1 final message']);
    expect(warned.at(-1)).toContain('after retry 2 of 2: the loop opens it itself.');
    expect(informed).toEqual([`\n✅ The loop opened pull request #601 for ${BRANCH}: https://github.com/o/r/pull/601`]);
  });

  it('spends no retry under loop.wrapUp.retries false and goes straight to the runner', async () => {
    const { seams, calls } = standIn({ readings: [null] });

    const delivery = await deliver(seams, false);

    expect(delivery.kind).toBe('delivered');
    expect(delivery.retriesSpent).toBe(0);
    expect(calls).toEqual([`findOpen ${BRANCH}`, 'runner']);
  });

  it('warns each project refresh line of the runner\'s pull request after the opened line, still delivered', async () => {
    const line = 'The project was not updated: run `gh auth refresh -s project`.';
    const { seams } = standIn({ readings: [null], runner: { kind: 'opened', pull: pull(601), warnings: [line] } });

    const delivery = await deliver(seams, false);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'runner' });
    expect(informed).toHaveLength(1);
    expect(warned.at(-1)).toBe(line);
    expect(warned.filter((warning) => warning === line)).toHaveLength(1);
  });

  it('answers a blocked runner attempt with its report and the stopped-record tail', async () => {
    const report = `❌ The run is blocked: the loop could not open the pull request for ${BRANCH} at the push step.\n   ! [rejected]`;
    const { seams } = standIn({ readings: [null], runner: { kind: 'blocked', message: report } });

    const delivery = await deliver(seams);

    expect(delivery).toEqual({ kind: 'blocked', message: `${report}\n${DELIVERY_BLOCKED_TAIL}`, retriesSpent: 1 });
  });

  it('blocks on a provider that could not be asked, with no retry and no runner attempt', async () => {
    const { seams, calls } = standIn({ readings: [new Error('gh: not logged in')] });

    const delivery = await deliver(seams);

    expect(delivery.kind).toBe('blocked');
    expect(calls).toEqual([`findOpen ${BRANCH}`]);
    if (delivery.kind !== 'blocked') return;
    expect(delivery.message).toContain(`could not read whether a pull request is open for ${BRANCH}`);
    expect(delivery.message).toContain('gh: not logged in');
    expect(delivery.message.endsWith(DELIVERY_BLOCKED_TAIL)).toBe(true);
  });

  it('spawns nothing more and opens nothing once the run is interrupted', async () => {
    const { seams, calls } = standIn({ readings: [null], interruptedAfter: 1 });

    const delivery = await deliver(seams, 3);

    expect(delivery).toEqual({ kind: 'interrupted', retriesSpent: 1 });
    expect(calls).toEqual([`findOpen ${BRANCH}`, 'retry 1', `findOpen ${BRANCH}`]);
    expect(warned.at(-1)).toContain('Interrupted');
  });

  it('is interrupted before the runner when no retry is left', async () => {
    // The control for the case above: the same interruption with the
    // retries spent stops the runner too, so the check is not only on
    // the retry path.
    const { seams, calls } = standIn({ readings: [null], interruptedAfter: 1 });

    const delivery = await deliver(seams, 1);

    expect(delivery.kind).toBe('interrupted');
    expect(calls).not.toContain('runner');
  });
});

/** The run's base in the retarget cases, as `pr.base` names it. */
const RUN_BASE = 'stretch/1';

/** A fake holding each of `planted`, opened into its base, the provider over it, and the lines written. */
function retargetFixture(planted: readonly { readonly number: number; readonly base: string }[]): {
  readonly fake: FakePrGh;
  readonly pulls: PullRequests;
  readonly info: string[];
  readonly warn: string[];
} {
  const fake = createFakePrGh();
  for (const { number, base } of planted) fake.plant({ number, headRefName: BRANCH, baseRefName: base });
  return { fake, pulls: createGhPullRequests({ gh: fake.run }), info: [], warn: [] };
}

/** The branch's open pull request as the adapter reads it back from the fake, as a delivery finds it. */
async function readBack(pulls: PullRequests, number: number): Promise<PullRequestSummary> {
  const found = await pulls.findOpen(BRANCH);
  if (found?.number !== number) throw new Error(`the fake answered no open pull request #${String(number)} for ${BRANCH}`);
  return found;
}

/** The `gh pr edit` commands the fake was handed. */
function edits(fake: FakePrGh): readonly (readonly string[])[] {
  return fake.calls().filter((call) => call[0] === 'pr' && call[1] === 'edit');
}

describe('the retarget of each delivered pull request', () => {
  beforeEach(() => {
    setActiveOutput(sinkOutput({}));
  });

  afterEach(() => {
    setActiveOutput(null);
  });

  /** Delivers over `seams`, then retargets what was delivered onto {@link RUN_BASE}, as `runWrapUp` does. */
  async function deliverAndRetarget(
    seams: PullRequestDeliverySeams,
    fixture: ReturnType<typeof retargetFixture>,
  ): Promise<PullRequestDelivery> {
    const delivery = await deliverPullRequest({ branch: BRANCH, retries: 1, previousMessage: 'first final message' }, seams);
    if (delivery.kind !== 'delivered') throw new Error(`the delivery answered ${delivery.kind}`);
    const output = { info: (line: string) => { fixture.info.push(line); }, warn: (line: string) => { fixture.warn.push(line); } };
    await retargetPullRequest(delivery.pull, RUN_BASE, { pulls: fixture.pulls, output });
    return delivery;
  }

  it('retargets the pull request the wrap-up session opened into main', async () => {
    const fixture = retargetFixture([{ number: 627, base: 'main' }]);
    const { seams } = standIn({ readings: [await readBack(fixture.pulls, 627)] });

    const delivery = await deliverAndRetarget(seams, fixture);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'wrap-up' });
    expect(edits(fixture.fake)).toEqual([['pr', 'edit', '627', '--base', RUN_BASE]]);
    expect(fixture.fake.pull(627)?.baseRefName).toBe(RUN_BASE);
    expect(fixture.info).toEqual([`↪ Retargeted pull request #627 from main to ${RUN_BASE} (pr.base).`]);
  });

  it('retargets the pull request a retry session opened into main', async () => {
    const fixture = retargetFixture([{ number: 628, base: 'main' }]);
    const { seams } = standIn({ readings: [null, await readBack(fixture.pulls, 628)] });

    const delivery = await deliverAndRetarget(seams, fixture);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'retry' });
    expect(edits(fixture.fake)).toEqual([['pr', 'edit', '628', '--base', RUN_BASE]]);
    expect(fixture.info).toEqual([`↪ Retargeted pull request #628 from main to ${RUN_BASE} (pr.base).`]);
  });

  it('sends no edit for the pull request the runner opened into the run\'s base', async () => {
    // The control on the two cases above: the runner opens with
    // `--base <base>`, so its pull request is already into the run's
    // base and the same path sends no `gh pr edit` and prints nothing.
    const fixture = retargetFixture([{ number: 629, base: RUN_BASE }]);
    const opened = await readBack(fixture.pulls, 629);
    const { seams } = standIn({ readings: [null], runner: { kind: 'opened', pull: opened, warnings: [] } });

    const delivery = await deliverAndRetarget(seams, fixture);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'runner' });
    expect(edits(fixture.fake)).toEqual([]);
    expect(fixture.info).toEqual([]);
    expect(fixture.warn).toEqual([]);
  });
});

/** A plan whose header names `issue`, or carries no header with null. */
function plan(issue: string | null): string {
  const header = issue === null
    ? []
    : ['```rafa:plan', 'stub: some-plan', `issue: "${issue}"`, '```', ''];
  return ['# Plan: A loop run ends delivered', '', ...header, '# Stage: One', '', '- [x] A task', ''].join('\n');
}

describe('the runner\'s pull request input', () => {
  it('reads the issue from the plan\'s rafa:plan block first', () => {
    expect(planIssueNumber(plan('579'), 'rafa-12-other', 'feat/rafa-13-other')).toBe(579);
  });

  it('falls back to the stub, then the branch, when the block names none', () => {
    expect(planIssueNumber(plan(null), 'rafa-12-other', 'feat/rafa-13-other')).toBe(12);
    expect(planIssueNumber(plan(null), 'some-plan', 'feat/rafa-13-other')).toBe(13);
  });

  it('answers null when nothing names a number, and reads a non-number issue as none', () => {
    expect(planIssueNumber(plan(null), 'some-plan', 'feat/some-plan')).toBeNull();
    expect(planIssueNumber(plan('OPT-123'), 'some-plan', 'feat/some-plan')).toBeNull();
  });

  it('titles the pull request from the plan heading with its Plan: label off', () => {
    const input = runnerPrInputFor({ branch: BRANCH, base: 'main', planContent: plan('579'), planStub: 'some-plan', notes: ['- one'] });

    expect(input).toEqual({ branch: BRANCH, base: 'main', issue: 579, closes: [], planTitle: 'A loop run ends delivered', notes: ['- one'] });
  });

  it('titles the pull request of a plan created under assumptions from its Plan: heading', () => {
    const assumed = `${assumptionsHeading([{ heading: 'Design', what: 'the store backend is not named', blocking: false, assumption: 'the SQLite backend' }])}${plan('579')}`;
    const input = runnerPrInputFor({ branch: BRANCH, base: 'main', planContent: assumed, planStub: 'some-plan', notes: [] });

    expect(input?.planTitle).toBe('A loop run ends delivered');
  });

  it('answers no input for a plan that names no issue number', () => {
    expect(runnerPrInputFor({ branch: 'feat/some-plan', base: 'main', planContent: plan(null), planStub: 'some-plan', notes: [] })).toBeNull();
  });
});

describe('the pull request event in each output mode', () => {
  /** The session the events file is bound under, a valid session id. */
  const RUN_ID = 'c3a1e0d2-7b4f-4e8a-9d61-5f2b8c0e7a14';
  const events: CliEvent[] = [];
  let lookups = 0;
  let root = '';

  /** A lookup stand-in counting each reading and answering `number`. */
  function lookup(number: number | string | null): () => Promise<number | string | null> {
    return () => {
      lookups += 1;
      return Promise.resolve(number);
    };
  }

  /** The `name` and `data` of each event emitted, in order. */
  function emitted(): readonly unknown[] {
    return events.map((event) => event.type === 'event'
      ? { name: event.name, data: event.data }
      : event.type);
  }

  beforeEach(() => {
    events.length = 0;
    lookups = 0;
    root = mkdtempSync(join(tmpdir(), 'rafa-wrap-up-run-pr-event-'));
  });

  afterEach(() => {
    unbindEventsFile();
    setActiveOutput(null);
    rmSync(root, { recursive: true, force: true });
  });

  /** Delivers over `seams` in the current mode, then emits over what was delivered, as `runWrapUp` does. */
  async function deliverAndEmit(seams: PullRequestDeliverySeams, after: number | string | null): Promise<PullRequestDelivery> {
    const delivery = await deliverPullRequest({ branch: BRANCH, retries: 1, previousMessage: 'first final message' }, seams);
    await emitPullRequestEvent(BRANCH, delivery.kind === 'delivered'
      ? delivery.pull.number
      : null, lookup(after));
    return delivery;
  }

  it('emits nothing at the old session point of a json-mode run: no emit sits between the session and the guard', () => {
    const emits = CALLS.filter((call) => call.name === 'emitPullRequestEvent');

    expect(emits).toHaveLength(3);
    expect(NAMES.indexOf('preserveProgress')).toBeGreaterThan(-1);
    expect(NAMES.indexOf('haltIfWrapUpMoved')).toBeGreaterThan(NAMES.indexOf('preserveProgress'));
    expect(NAMES.indexOf('emitPullRequestEvent')).toBeGreaterThan(NAMES.indexOf('haltIfWrapUpMoved'));
    // No mode is read to pick a place: json, events and text emit at the same one.
    expect(WRAP_UP_RUN).not.toContain('activeOutputMode');
    expect(WRAP_UP_RUN).not.toContain('\'session\', expected.branch');
  });

  it('reads an emit planted right after the session as being before the guard', () => {
    // The control for the case above: the old session-point emit, planted back.
    const names = planted([
      PREPARE,
      SESSION,
      'await emitPullRequestEvent(branch, null, lookup);',
      'if (haltIfWrapUpMoved({ expected, before: \'release\' })) return;',
      FINISH,
      ...GATE,
    ]).map((call) => call.name);

    expect(names.indexOf('emitPullRequestEvent')).toBeLessThan(names.indexOf('haltIfWrapUpMoved'));
  });

  it('emits the same event in json and text mode, from the number it is handed, with no lookup', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');
    await emitPullRequestEvent(BRANCH, 612, lookup(null));
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'text');
    await emitPullRequestEvent(BRANCH, 612, lookup(null));

    expect(emitted()).toEqual([{ name: 'pr', data: { number: 612 } }, { name: 'pr', data: { number: 612 } }]);
    expect(lookups).toBe(0);
  });

  it('reads the pull request when it is handed no number', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');

    await emitPullRequestEvent(BRANCH, null, lookup(null));
    await emitPullRequestEvent(BRANCH, null, lookup(613));

    expect(emitted()).toEqual([
      { name: 'no-pr', data: { reason: `no open pull request for ${BRANCH}` } },
      { name: 'pr', data: { number: 613 } },
    ]);
    expect(lookups).toBe(2);
  });

  it('emits one pr event with the number a retry opened, and no no-pr, in json mode', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');
    const { seams } = standIn({ readings: [null, pull(628)] });

    const delivery = await deliverAndEmit(seams, null);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'retry' });
    expect(emitted()).toEqual([{ name: 'pr', data: { number: 628 } }]);
    expect(lookups).toBe(0);
  });

  it('emits one pr event with the number the runner opened, in json mode', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');
    const { seams } = standIn({ readings: [null], runner: { kind: 'opened', pull: pull(629), warnings: [] } });

    const delivery = await deliverAndEmit(seams, null);

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'runner' });
    expect(emitted()).toEqual([{ name: 'pr', data: { number: 629 } }]);
  });

  it('emits one no-pr event for a moved checkout, read at the delivery\'s place', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');

    await emitPullRequestEvent(BRANCH, null, lookup(null));

    expect(emitted()).toEqual([{ name: 'no-pr', data: { reason: `no open pull request for ${BRANCH}` } }]);
    expect(lookups).toBe(1);
  });

  it('emits one no-pr event under a none provider, its reason as the lookup answers it', async () => {
    setActiveOutput(sinkOutput({ event: (event) => events.push(event) }), 'json');

    await emitPullRequestEvent(BRANCH, null, lookup('no pull request provider is configured'));

    expect(emitted()).toEqual([{ name: 'no-pr', data: { reason: 'no pull request provider is configured' } }]);
  });

  it('writes a text run\'s pr line to its events file', async () => {
    setActiveOutput(sinkOutput({}), 'text');
    const file = bindEventsFile(root, RUN_ID);

    await emitPullRequestEvent(BRANCH, 615, lookup(null));

    const lines = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { name: string; data: unknown });
    expect(lines.map((line) => [line.name, line.data])).toEqual([['pr', { number: 615 }]]);
  });

  it('emits over the delivery\'s number in runWrapUp, right after the delivery and a forced wrap-up\'s draft', () => {
    expect(WRAP_UP_RUN).toMatch(/const delivery = await deliverPullRequest\([\s\S]*?\);\n(?:\s*\/\/[^\n]*\n)*\s*const drafted = [^;]*;\n\s*if \(drafted\) \{\n\s*await emitPullRequestEvent\(expected\.branch, delivery\.kind === 'delivered'\n\s*\? delivery\.pull\.number\n\s*: null, lookup\);/);
  });

  it('emits once on every path out of runWrapUp: a moved checkout, each delivery outcome and a none provider', () => {
    const halt = WRAP_UP_RUN.indexOf('emitLoopEvent({ kind: \'halt\', reason: \'checkout moved\' });');
    const interrupted = WRAP_UP_RUN.indexOf('if (delivery.kind === \'interrupted\') return;');
    const delivered = WRAP_UP_RUN.indexOf('await emitPullRequestEvent(expected.branch, delivery.kind');

    expect(WRAP_UP_RUN.lastIndexOf('await emitPullRequestEvent(expected.branch, null, lookup);', halt)).toBeGreaterThan(-1);
    expect(delivered).toBeGreaterThan(-1);
    expect(delivered).toBeLessThan(interrupted);
    expect(WRAP_UP_RUN).toMatch(/\} else \{\n(?:\s*\/\/[^\n]*\n)*\s*await emitPullRequestEvent\(expected\.branch, null, lookup\);\n\s*\}\n/);
  });
});

describe('where runWrapUp writes the plan\'s conventions section', () => {
  it('writes it once, after both delivery branches and before the CI gate', () => {
    const write = WRAP_UP_RUN.indexOf('await writeConventionLines(');
    const noneBranch = WRAP_UP_RUN.indexOf('// A `none` provider delivers nothing');

    expect(NAMES.filter((name) => name === 'writeConventionLines')).toHaveLength(1);
    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('writeConventionLines'));
    expect(NAMES.indexOf('writeConventionLines')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
    expect(noneBranch).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(noneBranch);
  });

  it('hands it the run\'s roots, branch, settings and stub, and the run\'s provider reading', () => {
    expect(callTo(CALLS, 'writeConventionLines').args).toEqual([
      '{ repoRoot, checkout, branch: expected.branch, settings, planStub }',
      '{ readProvider }',
    ]);
  });
});

describe('where runWrapUp writes the release into a pull request opened after it', () => {
  it('writes it after a delivered delivery and before the retarget and the CI gate', () => {
    const carry = WRAP_UP_RUN.indexOf('await carryReleaseIntoPullRequest(');

    expect(NAMES.indexOf('deliverPullRequest')).toBeLessThan(NAMES.indexOf('carryReleaseIntoPullRequest'));
    expect(NAMES.indexOf('carryReleaseIntoPullRequest')).toBeLessThan(NAMES.indexOf('retargetPullRequest'));
    expect(NAMES.indexOf('carryReleaseIntoPullRequest')).toBeLessThan(NAMES.indexOf('verifyPullRequest'));
    expect(NAMES.filter((name) => name === 'carryReleaseIntoPullRequest')).toHaveLength(1);
    expect(carry).toBeGreaterThan(WRAP_UP_RUN.indexOf('if (delivery.kind === \'interrupted\') return;'));
    expect(carry).toBeGreaterThan(WRAP_UP_RUN.indexOf('if (delivery.kind === \'blocked\') throw new CommandExit(1, delivery.message);'));
  });

  it('hands it the finish, the run\'s checkout and branch, and the run\'s provider reading', () => {
    expect(callTo(CALLS, 'finishRelease').bound).toBe('finish');
    expect(callTo(CALLS, 'carryReleaseIntoPullRequest').args).toEqual([
      'finish',
      '{ repoRoot: checkout, branch: expected.branch }',
      '{ readProvider }',
    ]);
  });

  it('reads a write planted before the delivery as being before it', () => {
    // The control for the first case: the same reader over a body that
    // writes before the delivery answers that order.
    const names = planted([
      PREPARE,
      SESSION,
      FINISH,
      'await carryReleaseIntoPullRequest(finish, target, seams);',
      'const delivery = await deliverPullRequest(input, seams);',
      ...GATE,
    ]).map((call) => call.name);

    expect(names.indexOf('carryReleaseIntoPullRequest')).toBeLessThan(names.indexOf('deliverPullRequest'));
  });
});

/** The body every planted pull request opens with. */
const OPENING_BODY = 'Closes #579';

/** What one run over the fake left: the finish, the delivery, and the pull request's body. */
interface CarriedRun {
  readonly finish: ReleaseFinish;
  readonly delivery: PullRequestDelivery;
  readonly fake: FakePrGh;
}

/** Who opens the pull request in a {@link runOverFake} run, and when. */
interface Opening {
  /** A pull request open before the release step, by the first session. */
  readonly beforeRelease?: number;
  /** A pull request the one retry session opens. */
  readonly byRetry?: number;
  /** A pull request the runner opens, or `blocked` for an attempt that stops. */
  readonly byRunner?: number | 'blocked';
}

/**
 * Finishes the release over the fake, delivers over it with one retry,
 * and writes the release again when the delivery answered `delivered`,
 * as `runWrapUp` does.
 */
async function runOverFake(opening: Opening): Promise<CarriedRun> {
  const fake = createFakePrGh();
  const pulls = createGhPullRequests({ gh: fake.run });
  const plantOpen = (number: number): void => {
    fake.plant({ number, headRefName: BRANCH, baseRefName: 'main', body: OPENING_BODY });
  };
  if (opening.beforeRelease !== undefined) plantOpen(opening.beforeRelease);
  const world = stub({ git: COMMITTED });
  const bodySeams = { pulls: () => pulls, readProvider: () => PROVIDER_GH };
  const finish = await finishRelease(
    { repoRoot: '/repo', branch: BRANCH, settings: SETTINGS, preparation: prepared() },
    { ...world.seams, ...bodySeams, verify: () => VERIFIED },
  );
  const seams: PullRequestDeliverySeams = {
    findOpen: (branch) => pulls.findOpen(branch),
    retry: (previousMessage) => {
      if (opening.byRetry !== undefined) plantOpen(opening.byRetry);
      return Promise.resolve(`after ${previousMessage}`);
    },
    openRunnerPullRequest: async () => {
      const runner = opening.byRunner;
      if (runner === undefined || runner === 'blocked') return { kind: 'blocked', message: '❌ the push was refused' };
      plantOpen(runner);
      return { kind: 'opened', pull: await readBack(pulls, runner), warnings: [] };
    },
    isInterrupted: () => false,
  };
  const delivery = await deliverPullRequest({ branch: BRANCH, retries: 1, previousMessage: 'first final message' }, seams);
  if (delivery.kind === 'delivered') {
    await carryReleaseIntoPullRequest(finish, { repoRoot: '/repo', branch: BRANCH }, bodySeams);
  }
  return { finish, delivery, fake };
}

/** The `gh pr edit <n> --body` commands the fake was handed, as `<n>`. */
function bodyEdits(fake: FakePrGh): readonly string[] {
  return edits(fake)
    .filter((call) => call.includes('--body'))
    .map((call) => call[2] ?? '');
}

/** How many times `text` occurs in `body`. */
function occurrences(body: string | undefined, text: string): number {
  return (body ?? '').split(text).length - 1;
}

describe('the release written into the delivered pull request', () => {
  afterEach(() => {
    setActiveOutput(null);
  });

  it('writes a pull request open before the release step once, from the finish alone', async () => {
    const { finish, delivery, fake } = await runOverFake({ beforeRelease: 630 });

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'wrap-up' });
    expect(finish.body?.number).toBe(630);
    expect(bodyEdits(fake)).toEqual(['630']);
    expect(occurrences(fake.pull(630)?.body, FORECAST_LINE)).toBe(1);
  });

  it('writes the forecast into the pull request the runner opened, after the delivery', async () => {
    const { finish, delivery, fake } = await runOverFake({ byRunner: 631 });

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'runner' });
    // The finish found none to write to: the one write is the carry's.
    expect(finish.body?.number).toBeNull();
    expect(bodyEdits(fake)).toEqual(['631']);
    expect(fake.pull(631)?.body).toBe(`${OPENING_BODY}\n\n${finish.written?.block ?? ''}`);
    expect(occurrences(fake.pull(631)?.body, FORECAST_LINE)).toBe(1);
  });

  it('writes the forecast into the pull request a retry opened, after the delivery', async () => {
    const { finish, delivery, fake } = await runOverFake({ byRetry: 632 });

    expect(delivery).toMatchObject({ kind: 'delivered', by: 'retry' });
    expect(finish.body?.number).toBeNull();
    expect(bodyEdits(fake)).toEqual(['632']);
    expect(occurrences(fake.pull(632)?.body, FORECAST_LINE)).toBe(1);
  });

  it('writes nothing after a blocked delivery', async () => {
    const { finish, delivery, fake } = await runOverFake({ byRunner: 'blocked' });

    expect(delivery.kind).toBe('blocked');
    // The control: the finish holds a forecast its own write found no
    // pull request for, so a carry made here would have had one to write.
    expect(finish.written?.block).toContain(FORECAST_LINE);
    expect(finish.body?.number).toBeNull();
    expect(bodyEdits(fake)).toEqual([]);
  });
});

/**
 * `runWrapUp` driven in a scratch checkout, through the one place a
 * wrap-up session is spawned: a stand-in `claude` on the PATH that
 * keeps the prompt it was handed on stdin, and a stand-in `gh` that
 * logs every call and fails it. So what is read is the prompt the
 * session got, and which `gh` calls the run made on the way to it.
 */
describe('runWrapUp over the spawn seam', () => {
  const BASE = 'trunk';
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME };
  let scratchRoot = '';

  beforeEach(() => {
    setActiveOutput(sinkOutput({}));
  });

  afterEach(() => {
    setActiveOutput(null);
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (scratchRoot !== '') rmSync(scratchRoot, { recursive: true, force: true });
    scratchRoot = '';
  });

  /** The scratch repository a case plants; see `plantScratchRepo`. */
  type Scratch = ReturnType<typeof plantScratchRepo>;

  /** The input of the one `runWrapUp` call every case makes. */
  async function wrapUpInput(scratch: Scratch, head: string): Promise<Parameters<typeof runWrapUp>[0]> {
    const { config } = await loadConfig({ root: scratch.repo, home: scratch.home });
    const noop = (): void => {};
    return {
      session: { id: 'run-1', wrapUpStarted: noop, pullRequestStarted: noop, ciStarted: noop, repairStarted: noop, finished: noop },
      repoRoot: scratch.repo,
      checkout: scratch.repo,
      settings: config,
      planStub: null,
      planContent: '# Plan\n\n- [x] A task\n',
      settingSources: ['project'],
      serving: { root: scratch.repo, home: scratch.home, settings: config, run: 'run-1' },
      wrapUpLearning: { kind: 'local', home: scratch.home, blessMinConfidence: 0.5, repoRoot: scratch.repo, promoteAfter: 3, promoteMinConfidence: 0.7 },
      expected: { projectRoot: scratch.repo, checkout: scratch.repo, branch: 'feat/wrap-up-prompt', head },
      ciWait: false,
      ciTimeoutMin: 1,
      ciAttempts: 0,
      isInterrupted: () => false,
    };
  }

  /** Runs the wrap-up in this process; answers no warnings, as the output is silent. */
  async function wrapUpInProcess(scratch: Scratch, head: string): Promise<readonly string[]> {
    try {
      await runWrapUp(await wrapUpInput(scratch, head));
    } catch {
      // Under `gh` the stand-in refuses every call, so the delivery after
      // the session may end the run; only the first prompt is read.
    }
    return [];
  }

  /**
   * Runs the wrap-up in a child bun process started with the scratch PATH,
   * and answers the `warn` lines it wrote. The planted `gh` is reached only
   * so: `Bun.spawn` of a bare `gh` resolves against the PATH the process
   * started with, which a `process.env.PATH` set here does not move.
   */
  async function wrapUpInChild(scratch: Scratch, head: string): Promise<readonly string[]> {
    const input = await wrapUpInput(scratch, head);
    const warningsFile = join(scratch.bin, 'warnings.json');
    const here = import.meta.dir;
    const driver = join(scratch.bin, 'driver.ts');
    writeFileSync(driver, [
      'import { writeFileSync } from \'node:fs\';',
      `import { registerCoreAdapters } from '${join(here, '../../../adapter-registry.js')}';`,
      'registerCoreAdapters();',
      `import { setActiveOutput } from '${fileURLToPath(import.meta.resolve('@open-tomato/rafa/core/output'))}';`,
      `import { sinkOutput } from '${fileURLToPath(import.meta.resolve('@open-tomato/rafa/tests/output-sinks'))}';`,
      `import { runWrapUp } from '${join(here, '../../../../packages/rafa-run/src/start/wrap-up-run.js')}';`,
      'const warnings: string[] = [];',
      'setActiveOutput(sinkOutput({ warn: (line) => { warnings.push(line); } }));',
      'const input = { ...JSON.parse(process.env.WRAP_UP_INPUT ?? \'{}\'), isInterrupted: () => false, session: { id: \'run-1\', wrapUpStarted() {}, pullRequestStarted() {}, ciStarted() {}, repairStarted() {}, finished() {} } };',
      'try { await runWrapUp(input); } catch { /* the delivery may end the run */ }',
      `writeFileSync('${warningsFile}', JSON.stringify(warnings));`,
      '',
    ].join('\n'), 'utf8');
    const bunDir = dirname(Bun.which('bun') ?? '');
    const child = Bun.spawn(['bun', driver], {
      cwd: scratch.repo,
      env: { ...process.env, PATH: `${scratch.path}:${bunDir}`, HOME: scratch.home, WRAP_UP_INPUT: JSON.stringify(input) },
      stdout: 'ignore',
      stderr: 'ignore',
    });
    await child.exited;
    return existsSync(warningsFile)
      ? JSON.parse(readFileSync(warningsFile, 'utf8')) as string[]
      : [];
  }

  /** The one promotable lesson {@link wrapUpUnder} plants on request: three sources at 0.7. */
  const LESSON_ID = 'left-unanswered-1a2b3c4d';
  const LESSON_LINE = `Lessons listed for promotion that this pull request does not carry: \`${LESSON_ID}\` (no answer in the \`rafa:promoted\` block).`;

  /** The lesson the stand-in session never answers. */
  function promotable(): Instinct {
    const action = `the action of ${LESSON_ID}`;
    return {
      id: LESSON_ID,
      trigger: `the trigger of ${LESSON_ID}`,
      kind: 'gotcha',
      domain: 'workflow',
      confidence: 0.7,
      usageCount: 3,
      sources: ['session-a', 'session-b', 'session-c'],
      artifact: null,
      signal: 'loud',
      scope: 'project',
      projectId: null,
      source: 'task-report',
      evidence: [{ plan: 'rafa-25', task: 'a task', session: 'session-a', outcome: 'done' }],
      promotedTo: null,
      createdAt: '2026-09-20T10:00:00.000Z',
      updatedAt: '2026-09-21T10:00:00.000Z',
      action,
      cause: 'it recurred',
      actionHash: actionHash(action),
    };
  }

  /**
   * Runs the wrap-up under `provider` and answers the first prompt the
   * session got, the `gh` calls and the `warn` lines. With `withLesson`
   * the project library holds one promotable lesson.
   */
  async function wrapUpUnder(provider: 'none' | 'gh', withLesson = false): Promise<{ prompt: string; ghCalls: string; warnings: readonly string[] }> {
    const scratch = plantScratchRepo(tmpdir());
    scratchRoot = join(scratch.repo, '..');
    plantProjectConfig(scratch.repo, `pr:\n  provider: ${provider}\n  base: ${BASE}\nrelease:\n  enabled: false\n`);
    if (withLesson) {
      const dir = localInstinctsDir(scratch.repo);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${LESSON_ID}.md`), writeInstinct(promotable()));
    }
    const git = (...args: string[]): string => execFileSync('git', args, {
      cwd: scratch.repo,
      encoding: 'utf8',
      env: { ...process.env, PATH: scratch.path, HOME: scratch.home, GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
    }).trim();
    git('checkout', '-q', '-b', 'feat/wrap-up-prompt');
    git('commit', '-q', '--allow-empty', '-m', 'chore: start');
    const head = git('rev-parse', 'HEAD');
    const promptFile = join(scratch.bin, 'prompt.txt');
    const ghLog = join(scratch.bin, 'gh.log');
    writeFileSync(join(scratch.bin, 'claude'), `#!/bin/sh\n[ -e '${promptFile}' ] || cat > '${promptFile}'\nexit 0\n`, 'utf8');
    writeFileSync(join(scratch.bin, 'gh'), `#!/bin/sh\necho "$@" >> '${ghLog}'\nexit 1\n`, 'utf8');
    chmodSync(join(scratch.bin, 'claude'), 0o755);
    chmodSync(join(scratch.bin, 'gh'), 0o755);
    process.env.PATH = scratch.path;
    process.env.HOME = scratch.home;
    const warnings = withLesson
      ? await wrapUpInChild(scratch, head)
      : await wrapUpInProcess(scratch, head);
    return {
      prompt: readFileSync(promptFile, 'utf8'),
      ghCalls: existsSync(ghLog)
        ? readFileSync(ghLog, 'utf8')
        : '',
      warnings,
    };
  }

  it('hands the session no pull request step under pr.provider none, and looks none up', async () => {
    const { prompt, ghCalls } = await wrapUpUnder('none');

    expect(prompt).not.toContain('gh pr create');
    expect(prompt).not.toContain('gh pr edit');
    expect(prompt).not.toContain('Closes #');
    expect(prompt).toContain('`pr.provider` is `none`');
    expect(prompt).toContain('this run ends with the branch pushed and no pull request is opened');
    expect(ghCalls).toBe('');
  });

  it('hands the session the create bullet naming the base under pr.provider gh', async () => {
    const { prompt } = await wrapUpUnder('gh');

    expect(prompt).toContain(`gh pr create --base ${BASE}`);
    expect(prompt).not.toContain('`pr.provider` is `none`');
  });

  it('logs no gh call under pr.provider none for a lesson left unanswered, and names its line with the provider as the reason', async () => {
    const { prompt, ghCalls, warnings } = await wrapUpUnder('none', true);

    // The lesson was listed and left unanswered, so the check reached its line.
    expect(prompt).toContain(`- \`${LESSON_ID}\``);
    expect(ghCalls).toBe('');
    expect(warnings).toContain(`   ${NO_PROVIDER_REASON}: ${LESSON_LINE}`);
  });

  it('logs the gh pr lookup under pr.provider gh for the same lesson', async () => {
    const { prompt, ghCalls, warnings } = await wrapUpUnder('gh', true);

    expect(prompt).toContain(`- \`${LESSON_ID}\``);
    expect(ghCalls).toContain('pr list');
    expect(warnings.some((line) => line.includes(NO_PROVIDER_REASON))).toBe(false);
  });

  /** The id the fixture project's store is minted with, the one its claim commit names. */
  const STORE_ID = '5e0a7c14-9d2b-4f6a-8b31-0c4d5e6f7a8b';

  /** The arguments of `git commit` for this store's claim, with the real subject and trailers. */
  const CLAIM: readonly string[] = ['-m', 'claim(rafa-1713): claim', '-m', `Rafa-Claim: claim\nRafa-Claim-Store: ${STORE_ID}`];

  /** What one {@link wrapUpOverBranch} run left. */
  interface BranchRun {
    /** The sync bullet of a prompt built over the reading of the branch as it stood before the run. */
    readonly bulletBefore: string;
    /** The recut line of that reading, or null for one that is not `older-work`. */
    readonly recut: string | null;
    /** The kind that reading had, and the kind a reading made after the run has. */
    readonly kinds: readonly [before: string, after: string];
    /** Each prompt a session got, in spawn order. */
    readonly prompts: readonly string[];
  }

  /** The lines of `prompt` that tell the session to merge the base, or not to. */
  function syncBulletsOf(prompt: string): readonly string[] {
    return prompt.split('\n').filter((line) => line.startsWith('* BEFORE pushing') || line.startsWith('* Do NOT merge'));
  }

  /**
   * Runs the wrap-up over a branch holding one empty commit for each of
   * `commits`, behind an `origin/<base>` that moved after it was cut, in a
   * project whose store is minted as {@link STORE_ID}. The stand-in `gh`
   * lists no pull request, so the delivery spawns its retry; the plan
   * names no issue, so the runner then blocks. The first session MERGES
   * the base, so a reading made again after it would answer `current`.
   */
  async function wrapUpOverBranch(commits: readonly (readonly string[])[]): Promise<BranchRun> {
    const scratch = plantScratchRepo(tmpdir());
    scratchRoot = join(scratch.repo, '..');
    plantProjectConfig(scratch.repo, `pr:\n  provider: gh\n  base: ${BASE}\nrelease:\n  enabled: false\n`);
    // A store is minted only for a project with a root commit, so one is named.
    const minted = withSqliteStore(sqliteStorePath(scratch.repo), 'write', true, (db) => db
      .query<{ store_id: string }, []>('SELECT store_id FROM store_meta WHERE id = 1')
      .get()?.store_id, {
      readProject: () => ({ rootCommit: 'a'.repeat(40), remote: null }),
      newStoreId: () => STORE_ID,
    });
    expect(minted).toBe(STORE_ID);
    const git = (...args: readonly string[]): string => execFileSync('git', args, {
      cwd: scratch.repo,
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, PATH: scratch.path, HOME: scratch.home, GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
    }).trim();
    const commit = (...message: readonly string[]): string => git('commit', '-q', '--allow-empty', ...message);
    const origin = join(scratch.bin, '..', 'origin.git');
    git('init', '-q', '--bare', origin);
    git('checkout', '-q', '-b', BASE);
    commit('-m', 'chore: start');
    git('remote', 'add', 'origin', origin);
    git('checkout', '-q', '-b', 'feat/wrap-up-prompt');
    for (const message of commits) commit(...message);
    const head = git('rev-parse', 'HEAD');
    git('checkout', '-q', BASE);
    commit('-m', 'chore: the base moves');
    git('push', '-q', 'origin', BASE);
    git('checkout', '-q', 'feat/wrap-up-prompt');

    const read = () => readOlderWork(createGitRunner(scratch.repo), 'feat/wrap-up-prompt', BASE, { storeId: STORE_ID, replacedIds: [] });
    const before = read();
    const [bulletBefore = ''] = syncBulletsOf(buildWrapUpPrompt('feat/wrap-up-prompt', BASE, '# Plan', 'gh', null, null, [], [], before));

    const promptFile = (session: number): string => join(scratch.bin, `prompt-${String(session)}.txt`);
    writeFileSync(join(scratch.bin, 'claude'), [
      '#!/bin/sh',
      `if [ ! -e '${promptFile(1)}' ]; then`,
      `  cat > '${promptFile(1)}'`,
      `  git -c user.name=rafa -c user.email=rafa@example.invalid -c commit.gpgsign=false merge -q --no-edit 'origin/${BASE}'`,
      `elif [ ! -e '${promptFile(2)}' ]; then`,
      `  cat > '${promptFile(2)}'`,
      'fi',
      'exit 0',
      '',
    ].join('\n'), 'utf8');
    writeFileSync(join(scratch.bin, 'gh'), '#!/bin/sh\n[ "$1 $2" = "pr list" ] || exit 1\necho \'[]\'\n', 'utf8');
    chmodSync(join(scratch.bin, 'claude'), 0o755);
    chmodSync(join(scratch.bin, 'gh'), 0o755);
    process.env.PATH = scratch.path;
    process.env.HOME = scratch.home;
    await wrapUpInChild(scratch, head);

    return {
      bulletBefore,
      recut: before.kind === 'older-work'
        ? recutLine(before.catchUp)
        : null,
      kinds: [before.kind, read().kind],
      prompts: [1, 2]
        .filter((session) => existsSync(promptFile(session)))
        .map((session) => readFileSync(promptFile(session), 'utf8')),
    };
  }

  it('hands the main wrap-up and the retry the one older-work reading, neither naming a git merge (#1696, #1712)', async () => {
    const run = await wrapUpOverBranch([
      ['-m', 'rafa-1600: an older stretch\'s work'],
      CLAIM,
      ['-m', 'rafa-1713: the task'],
    ]);

    // The first session merged the base, so a second reading would have kept the merge.
    expect(run.kinds).toEqual(['older-work', 'current']);
    expect(run.prompts).toHaveLength(2);
    const [main = '', retry = ''] = run.prompts;
    expect(main).not.toContain('The pull request is MISSING');
    expect(retry).toContain('The pull request is MISSING');
    expect(run.bulletBefore).toStartWith(`* Do NOT merge \`origin/${BASE}\``);
    expect(run.recut).not.toBeNull();
    for (const prompt of run.prompts) {
      expect(prompt).not.toContain('git merge');
      expect(syncBulletsOf(prompt)).toEqual([run.bulletBefore]);
      expect(prompt).toContain(run.recut ?? 'no recut line was read');
    }
  });

  it('hands the main wrap-up and the retry the merge bullet for a branch with no claim commit', async () => {
    const run = await wrapUpOverBranch([
      ['-m', 'rafa-1713: the first task'],
      ['-m', 'rafa-1713: the second task'],
    ]);

    expect(run.kinds[0]).toBe('no-claim');
    expect(run.prompts).toHaveLength(2);
    expect(run.prompts[1]).toContain('The pull request is MISSING');
    expect(run.bulletBefore).toContain(`\`git merge origin/${BASE}\``);
    for (const prompt of run.prompts) {
      expect(syncBulletsOf(prompt)).toEqual([run.bulletBefore]);
    }
  });
});

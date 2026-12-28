/**
 * Tests for what the run package says about what a task or a run left
 * behind (`output/messages-follow-up.ts`): each message's summary is the
 * string printed before messages were typed, written out here in full and
 * not built from the catalogue, the lines it draws are that summary row by
 * row, and its data holds the values the sentence names and no other.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import {
  loopConventionsAdded,
  loopConventionsHeld,
  loopDecisionApplied,
  loopDecisionStarted,
  loopFollowUpsAdded,
  loopFollowUpsHeld,
  loopFollowUpsLine,
  loopFollowUpsOpened,
  loopFollowUpsUntracked,
  loopLessonPromoted,
  loopPassedOverKept,
  loopPassedOverReturned,
  loopStaleDocAbsent,
  loopStaleDocAdded,
  loopStaleDocHeld,
  loopStaleDocKept,
  loopStaleDocOpened,
  loopStaleDocsLine,
  loopStaleDocsUntracked,
  loopStaleDocTicked,
  loopStaleDocUnticked,
  loopTriageNote,
  loopTriageTracker,
  loopUnpromotedHeld,
  loopUnpromotedWritten,
} from './messages-follow-up.js';

/** A field no message names, handed in beside the ones it does. */
const EXTRA = { pid: 6161 };

/** One row: the name, the string printed before, the message, and its data. The strings are the source's, copied before it changed. */
type Row = readonly [name: string, printed: string, message: Message, data: unknown];

const url = 'https://github.com/o/r/issues/41';
const onGithub = { kind: 'github', externalId: '41', url };
const onDisk = { kind: 'local', externalId: 'bug-7' };
const title = 'Follow-ups of rafa-7-demo';
const docsTitle = 'Stale docs: release 1.4.0';
const line = '`context/cli.md:12`: names {a} flag that is gone';
const number = 61;

/** The lines about a report's bugs. */
const TRIAGE: readonly Row[] = [
  [
    'loop.triage-tracker',
    '   Triage: public bugs of this run go to the `github` tracker.',
    loopTriageTracker({ tracker: 'github', passedOver: [], ...EXTRA }),
    { tracker: 'github', passedOver: [] },
  ],
  [
    'loop.triage-tracker',
    '   Triage: public bugs of this run go to the `local` tracker, having passed over `github`, `linear`.',
    loopTriageTracker({ tracker: 'local', passedOver: ['github', 'linear'] }),
    { tracker: 'local', passedOver: ['github', 'linear'] },
  ],
  [
    'loop.triage-note',
    '   Triage: out_of_scope_bugs[0]: filed on the public tracker as github issue 41.',
    loopTriageNote({ note: 'Triage: out_of_scope_bugs[0]: filed on the public tracker as github issue 41.', ...EXTRA }),
    { note: 'Triage: out_of_scope_bugs[0]: filed on the public tracker as github issue 41.' },
  ],
];

/** The lines about the plan's follow-up issue. */
const FOLLOW_UPS: readonly Row[] = [
  [
    'loop.follow-ups-opened',
    '   Follow-ups: opened https://github.com/o/r/issues/41, Follow-ups of rafa-7-demo, with 1 line.',
    loopFollowUpsOpened({ issue: onGithub, title, count: 1, ...EXTRA }),
    { issue: url, title, count: 1 },
  ],
  [
    'loop.follow-ups-opened',
    '   Follow-ups: opened local issue bug-7, Follow-ups of rafa-7-demo, with 2 lines.',
    loopFollowUpsOpened({ issue: onDisk, title, count: 2 }),
    { issue: 'local issue bug-7', title, count: 2 },
  ],
  [
    'loop.follow-ups-added',
    '   Follow-ups: added 1 line to https://github.com/o/r/issues/41, Follow-ups of rafa-7-demo.',
    loopFollowUpsAdded({ issue: onGithub, title, count: 1, ...EXTRA }),
    { issue: url, title, count: 1 },
  ],
  [
    'loop.follow-ups-added',
    '   Follow-ups: added 3 lines to local issue bug-7, Follow-ups of rafa-7-demo.',
    loopFollowUpsAdded({ issue: { ...onDisk, url: null }, title, count: 3 }),
    { issue: 'local issue bug-7', title, count: 3 },
  ],
  [
    'loop.follow-ups-held',
    '   Follow-ups: https://github.com/o/r/issues/41, Follow-ups of rafa-7-demo, already holds every line.',
    loopFollowUpsHeld({ issue: onGithub, title, ...EXTRA }),
    { issue: url, title },
  ],
  [
    'loop.follow-ups-untracked',
    '📝 Follow-ups of rafa-7-demo, with no tracker to hold them (no tracker can edit an issue):',
    loopFollowUpsUntracked({ title, reason: 'no tracker can edit an issue', ...EXTRA }),
    { title, reason: 'no tracker can edit an issue' },
  ],
  [
    'loop.follow-ups-line',
    '   - own-gap: the {flag} has no help',
    loopFollowUpsLine({ line: '- own-gap: the {flag} has no help', ...EXTRA }),
    { line: '- own-gap: the {flag} has no help' },
  ],
];

/** The lines about what the pull request's body names. */
const PULL: readonly Row[] = [
  ['loop.conventions-held', '   Conventions: pull request #61 already holds every line.', loopConventionsHeld({ number, ...EXTRA }), { number }],
  [
    'loop.conventions-added',
    '   Conventions: added 1 line to the body of pull request #61.',
    loopConventionsAdded({ number, count: 1, ...EXTRA }),
    { number, count: 1 },
  ],
  [
    'loop.conventions-added',
    '   Conventions: added 2 lines to the body of pull request #61.',
    loopConventionsAdded({ number, count: 2 }),
    { number, count: 2 },
  ],
  [
    'loop.lesson-promoted',
    '   Lesson `when-a-b` promoted to context/cli.md.',
    loopLessonPromoted({ lesson: 'when-a-b', path: 'context/cli.md', ...EXTRA }),
    { lesson: 'when-a-b', path: 'context/cli.md' },
  ],
  ['loop.unpromoted-held', '   Pull request #61 already names the lessons it does not carry.', loopUnpromotedHeld({ number, ...EXTRA }), { number }],
  ['loop.unpromoted-written', '   Pull request #61 now names the lessons it does not carry.', loopUnpromotedWritten({ number, ...EXTRA }), { number }],
];

/** The lines about stale documentation. */
const STALE_DOCS: readonly Row[] = [
  [
    'loop.stale-doc-opened',
    `   Stale docs: opened https://github.com/o/r/issues/41, Stale docs: release 1.4.0, with: ${line}`,
    loopStaleDocOpened({ issue: onGithub, title: docsTitle, line, ...EXTRA }),
    { issue: url, title: docsTitle, line },
  ],
  [
    'loop.stale-doc-added',
    `   Stale docs: added to https://github.com/o/r/issues/41, Stale docs: release 1.4.0: ${line}`,
    loopStaleDocAdded({ issue: onGithub, title: docsTitle, line, ...EXTRA }),
    { issue: url, title: docsTitle, line },
  ],
  [
    'loop.stale-doc-held',
    `   Stale docs: local issue bug-7, Stale docs: release 1.4.0, already holds: ${line}`,
    loopStaleDocHeld({ issue: onDisk, title: docsTitle, line, ...EXTRA }),
    { issue: 'local issue bug-7', title: docsTitle, line },
  ],
  [
    'loop.stale-doc-kept',
    `   Stale docs: kept for the print after the last task (no tracker resolved): ${line}`,
    loopStaleDocKept({ reason: 'no tracker resolved', line, ...EXTRA }),
    { reason: 'no tracker resolved', line },
  ],
  [
    'loop.stale-doc-ticked',
    `   Stale docs: ticked in https://github.com/o/r/issues/41: ${line}`,
    loopStaleDocTicked({ issue: onGithub, line, ...EXTRA }),
    { issue: url, line },
  ],
  [
    'loop.stale-doc-absent',
    `   Stale docs: local issue bug-7 no longer holds the line unticked: ${line}`,
    loopStaleDocAbsent({ issue: onDisk, line, ...EXTRA }),
    { issue: 'local issue bug-7', line },
  ],
  [
    'loop.stale-doc-unticked',
    `   Stale docs: not ticked (no tracker resolved): ${line}`,
    loopStaleDocUnticked({ reason: 'no tracker resolved', line, ...EXTRA }),
    { reason: 'no tracker resolved', line },
  ],
  [
    'loop.stale-docs-untracked',
    '📝 Stale documentation the doc task could not settle, with no tracker to hold "Stale docs: release 1.4.0":',
    loopStaleDocsUntracked({ title: docsTitle, ...EXTRA }),
    { title: docsTitle },
  ],
  ['loop.stale-docs-line', `   - [ ] ${line}`, loopStaleDocsLine({ line, ...EXTRA }), { line }],
];

/** The lines of a `--continue` run. */
const CONTINUE: readonly Row[] = [
  [
    'loop.passed-over-returned',
    '↩️  2 task(s) the last --continue run passed over no longer read [BLOCKED], so this run takes them again.',
    loopPassedOverReturned({ count: 2, ...EXTRA }),
    { count: 2 },
  ],
  [
    'loop.passed-over-kept',
    '⏭  Passing over 1 task(s) the plan\'s last --continue run passed over, while they stay [BLOCKED].',
    loopPassedOverKept({ count: 1, ...EXTRA }),
    { count: 1 },
  ],
  [
    'loop.decision-started',
    '\n🧭 Deciding how the run goes on after the stop on line 14: one read-only session (--continue).',
    loopDecisionStarted({ line: 14, ...EXTRA }),
    { line: 14 },
  ],
  [
    'loop.decision-applied',
    '\n🧭 Applying --decide=retry, named on the line, to line 14.',
    loopDecisionApplied({ strategy: 'retry', line: 14, ...EXTRA }),
    { strategy: 'retry', line: 14 },
  ],
];

const ALL: readonly Row[] = [...TRIAGE, ...FOLLOW_UPS, ...PULL, ...STALE_DOCS, ...CONTINUE];

describe.each(ALL)('the follow-up message %s, %j', (name, printed, message, data) => {
  it('has its name, the string printed before as its summary, and the values that names as its data', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data as Message['data']);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)).toEqual(printed.split('\n'));
  });

  it('is written at every verbosity, with no live line, and never as an event of its own', () => {
    expect(message.event).toBeUndefined();
    expect(message.detail).toBeUndefined();
    expect(message.live).toBeUndefined();
    expect(message.settled).toBeUndefined();
  });
});

describe('the issue a follow-up message names', () => {
  /** The links of the rows `message` draws. */
  const linksOf = (message: Message): readonly (string | undefined)[] => messageLines(message)
    .flatMap(({ parts }) => parts.map(({ href }) => href))
    .filter((href) => href !== undefined);

  it('leads to its address, and to nothing where the tracker gives none', () => {
    expect(linksOf(loopStaleDocTicked({ issue: onGithub, line }))).toEqual([url]);
    expect(linksOf(loopStaleDocTicked({ issue: onDisk, line }))).toEqual([]);
  });
});

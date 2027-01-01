/**
 * The report of `rafa release settle`: the lines a person reads for what
 * a settle or its dry run answered, top to bottom.
 *
 * | Part | Read from |
 * |---|---|
 * | the strategy, the base, the fragments and the versions | `reading`, and `ref` |
 * | what the delivery landed, or a dry run would commit | `reading` or `delivered`, and `branch` |
 * | what the tag step did | `tag` |
 * | the closing steps, or the sentence of nothing to settle | `next`, or `closing` |
 *
 * ## The result's own lines
 *
 * The result also carries `lines`, the same words as strings, which stays
 * in json for one release and is deprecated. This report never reads it:
 * `settle-report.test.ts` holds the two to the same words for every
 * outcome, so `lines` can go without a word of the report changing.
 *
 * ## A settle that refused
 *
 * The report ends where the settle did: after the reading for a delivery
 * that was refused, after the delivery for a tag that failed. The refusal
 * is the result's `problem`, which the command throws after the report, so
 * no line here holds it.
 *
 * `../commands/release/settle.ts` takes this report, so only types are read
 * from it here: a value would close a cycle.
 */
import type { ReleaseSettleResult } from '../commands/release/settle.js';
import type { ReleaseStepEntry } from '../commands/release/step-cases.js';
import type { SettlePrDelivered } from '../release/settle-pr.js';
import type { SettlePushed } from '../release/settle-push.js';
import type { SettleDelivered, SettleTagOutcome } from '../release/settle-tag.js';
import type { SettleFolded, SettleFragment, SettleUnitFold } from '../release/settle.js';
import type { Line, LinePart } from '@open-tomato/rafa/ports';

import { createTranslator, issueRef, line, marked, statusMark } from '@open-tomato/rafa/core/output';

import { releaseCommitSubject } from '../release/release-move.js';
import { CHANGELOG_TITLE, settleMoves } from '../release/settle.js';
import { RELEASE_BASE_BRANCH, RELEASE_REMOTE } from '../release/version.js';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
const words = createTranslator(MESSAGES_EN);

/** How many characters of a hash a line names. */
const SHORT_HASH = 12;

/** What the settle was made from. */
type Reading = ReleaseSettleResult['reading'];

/** A hash as a line names it. */
function commitPart(hash: string): LinePart {
  return marked('commit', hash.slice(0, SHORT_HASH));
}

/** The sign a step that went well opens with. */
function doneMark(): LinePart {
  return statusMark('ok', '✅');
}

/** The subject of the release commit that moves the units of `reading`. */
function subjectPart(reading: Pick<SettleFolded, 'units'>): LinePart {
  return marked('title', releaseCommitSubject(settleMoves(reading)));
}

/** One waiting fragment, at `place` in the fold order. */
function fragmentLine({ path, commit, addedOn, fragment }: SettleFragment, place: number): Line {
  const slots = {
    place,
    path: marked('file', path),
    level: fragment.level,
    title: marked('title', fragment.title),
    date: addedOn,
    commit: commitPart(commit),
  };
  return fragment.package === null
    ? line(words('settle.fragment', slots))
    : line(words('settle.fragment-package', { ...slots, package: fragment.package }));
}

/** The version one unit moves to, a package's naming the package. */
function versionLine({ package: named, baseVersion: from, version: to }: SettleUnitFold): Line {
  return named === null
    ? line(words('settle.version', { from, to }))
    : line(words('settle.version-package', { package: named, from, to }));
}

/** What the settle read: the strategy, then as much of the base, the fragments and the versions as it got to. */
function readingLines(reading: Reading, ref: string): readonly Line[] {
  const strategy = line(words('settle.strategy', { strategy: reading.strategy }));
  if (reading.outcome === 'unread') return [strategy];
  const base = { ref: marked('branch', ref), commit: commitPart(reading.commit) };
  if (reading.outcome === 'malformed') return [strategy, line(words('settle.base-malformed', base))];

  const { fragments } = reading;
  return [
    strategy,
    line(words('settle.base', { ...base, version: reading.baseVersion })),
    ...fragments.length === 0
      ? [line(words('settle.fragments-none'))]
      : [line(words('settle.fragments')), ...fragments.map((each, index) => fragmentLine(each, index + 1))],
    ...'units' in reading
      ? reading.units.map(versionLine)
      : [],
  ];
}

/** A changelog the release commit creates rather than inserts into. */
function createdChangelogLine(changelog: string): Line {
  return line(words('settle.changelog-created', { changelog: marked('file', changelog), heading: CHANGELOG_TITLE }));
}

/** What a dry run's settle would do, or that there is nothing to settle; none for a dry run that refused. */
function plannedLines(reading: Reading, branch: string): readonly Line[] {
  if (reading.outcome === 'nothing') return [line(words('settle.nothing'))];
  if (reading.outcome !== 'folded') return [];
  const { units, lock } = reading;
  return [
    ...units.filter(({ changelogMissing }) => changelogMissing).map(({ changelog }) => createdChangelogLine(changelog)),
    ...lock === null
      ? []
      : [lockLine(lock)],
    line(words('settle.dry-run', { subject: subjectPart(reading), branch: marked('branch', branch) })),
  ];
}

/** How the release commit would move the lock. */
function lockLine({ path, from, held, to }: NonNullable<SettleFolded['lock']>): Line {
  const lock = marked('file', path);
  if (from !== null) return line(words('settle.lock-planned', { lock, from, to }));
  return held
    ? line(words('settle.lock-added', { lock, to }))
    : line(words('settle.lock-created', { lock, to }));
}

/** What a delivery that landed did: the files it created or moved, then `landed`. */
function landedLines({ build: { createdChangelog, lock } }: SettlePushed | SettlePrDelivered, landed: Line): readonly Line[] {
  return [
    ...createdChangelog.map(createdChangelogLine),
    ...lock === null
      ? []
      : [line(words('settle.lock-moved', { lock: marked('file', lock.path), to: lock.to }))],
    landed,
  ];
}

/** The line of a push that landed. */
function pushedLine({ build, attempts }: SettlePushed, branch: string): Line {
  const slots = { mark: doneMark(), subject: subjectPart(build), commit: commitPart(build.release), branch: marked('branch', branch) };
  return attempts === 2
    ? line(words('settle.pushed-rebuilt', slots))
    : line(words('settle.pushed', slots));
}

/** The line of the release pull request. */
function pullLine({ pull, action, pushed }: SettlePrDelivered, branch: string): Line {
  const slots = {
    mark: doneMark(),
    pull: { ...issueRef(pull.number, 'pr'), href: pull.url },
    action,
    title: marked('title', pull.title),
    branch: marked('branch', branch),
    url: pull.url,
  };
  return pushed
    ? line(words('settle.pull', slots))
    : line(words('settle.pull-held', slots));
}

/** What the delivery did, or null for one that was refused, whose sentence is the result's `problem`. */
function deliveryLines({ outcome }: SettleDelivered, branch: string): readonly Line[] | null {
  switch (outcome.outcome) {
    case 'unsettled':
      return outcome.build.outcome === 'nothing'
        ? [line(words('settle.nothing'))]
        : null;
    case 'pushed':
      return landedLines(outcome, pushedLine(outcome, branch));
    case 'delivered':
      return landedLines(outcome, pullLine(outcome, branch));
    case 'superseded':
      return [line(words('settle.superseded', { mark: doneMark(), sentence: outcome.sentence }))];
    default:
      return null;
  }
}

/** What the tag step did, or none for a tag that failed and for a step with nothing to say. */
function tagLines(tag: SettleTagOutcome | null): readonly Line[] {
  if (tag === null || tag.outcome === 'failed' || tag.sentence === null) return [];
  return tag.outcome === 'tagged'
    ? [line(words('settle.tagged', { mark: doneMark(), sentence: tag.sentence }))]
    : [line(words('settle.tag-skipped', { sentence: tag.sentence }))];
}

/** What the settle did after its reading, or a dry run would do. */
function outcomeLines({ reading, delivered, tag }: ReleaseSettleResult, branch: string): readonly Line[] {
  if (delivered === null) return plannedLines(reading, branch);
  const landed = deliveryLines(delivered, branch);
  return landed === null
    ? []
    : [...landed, ...tagLines(tag)];
}

/** The name of a skill's case, as the line under what it explains spells it. */
function skillPart(skill: string): LinePart {
  return marked('dim', words('settle.skill', { skill }).map(({ text }) => text)
    .join(''));
}

/** One closing step, and its skill line when it names one. */
function stepLines({ command, why, skill }: ReleaseStepEntry): readonly Line[] {
  const step = line(words('settle.step', { command: marked('command', command), why }));
  return skill === null
    ? [step]
    : [step, line(words('settle.step-skill', { skill: skillPart(skill) }))];
}

/** How the settle closes: the sentence of nothing to settle, or the steps after it. */
function closingLines({ closing, next }: ReleaseSettleResult): readonly Line[] {
  const sentence = closing === undefined
    ? []
    : [
      line(words('settle.nothing-to-tag')),
      ...closing.skill === null
        ? []
        : [line(words('settle.nothing-to-tag-skill', { skill: skillPart(closing.skill) }))],
    ];
  return next.length === 0
    ? sentence
    : [...sentence, line(words('settle.next')), ...next.flatMap(stepLines)];
}

/**
 * The lines text mode prints for what `rafa release settle` answered, top
 * to bottom, the refusal left out. A result that names no `branch` or no
 * `ref` is read as a settle of the default base. It takes no `ReportView`:
 * no line is fitted to a width, and the answer has no facts.
 *
 * @param result - What the settle or its dry run answered.
 * @returns One line per printed row.
 */
export function settleReport(result: ReleaseSettleResult): readonly Line[] {
  const { branch = RELEASE_BASE_BRANCH } = result;
  const { ref = `${RELEASE_REMOTE}/${branch}` } = result;
  return [
    ...readingLines(result.reading, ref),
    ...outcomeLines(result, branch),
    ...closingLines(result),
  ];
}

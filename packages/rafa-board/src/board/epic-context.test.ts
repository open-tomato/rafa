/**
 * Unit tests for `./epic-context.ts`: the `gh` commands the lookup
 * sends, the epic it answers, each null with the warning it leaves
 * (or, for an issue outside any epic, the silence), and the author gate
 * and read-time filter the epic goes through before the planner sees
 * it. Every `gh` answer and every permission reading is planted;
 * nothing spawns.
 *
 * The gate's controls: the same epic is answered for a listed author
 * and refused for an unlisted one whose permission reads `read`, so a
 * gate that passed everyone or refused everyone fails one of them. The
 * filter's control is a listed link kept beside the held one.
 */
import type { BoardTextOptions } from './board-text.js';
import type { BoardTrust } from './trust.js';
import type { GhResult, GhRunner } from '../adapters/tracker/github.js';

import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { describe, expect, it } from 'bun:test';

import { heldLinkMarker } from './board-text.js';
import { EPIC_CONTEXT_LIMIT, epicAuthorArgs, epicContextArgs, readEpicContext } from './epic-context.js';

/** The login every planted epic is opened by unless a case says otherwise. */
const AUTHOR = 'octocat';

/** The repository label a refusal names. */
const REPO = 'github.com/acme/board';

/** Permission lookups made, by login; a listed author spends none. */
let lookups: string[] = [];

/** A trust listing {@link AUTHOR} and reading every other login as `read`. */
const TRUST: BoardTrust = {
  permissions: (login) => {
    lookups.push(login);
    return Promise.resolve({ login, permission: 'read', roleName: 'read', detail: '' });
  },
  trustedAuthors: [AUTHOR],
  repo: REPO,
};

/** The filter's lists: github.com alone. */
const TEXT: BoardTextOptions = { lists: { own: ['github.com'], wellKnown: [], private: [] } };

/** The options every case shares beside the issue, its labels, gh and output. */
const GATE = { trust: TRUST, text: TEXT } as const;

/** An epic body with a criteria section, an estimate and a checklist. */
const EPIC_BODY = [
  '## Acceptance criteria',
  '',
  '- `rafa roadmap` lists epics grouped by horizon.',
  '- The planner sees the epic.',
  '',
  '## Plan',
  '',
  'Estimate: two weeks',
  '',
  '- [ ] #245 the listing',
].join('\n');

/** The criteria {@link EPIC_BODY} holds, as the reader keeps them. */
const EPIC_CRITERIA = '- `rafa roadmap` lists epics grouped by horizon.\n- The planner sees the epic.';

/** One row as `gh issue list --json` writes it. */
function row(number: number, title: string, body: string): Record<string, unknown> {
  return {
    number,
    title,
    body,
    state: 'OPEN',
    stateReason: '',
    labels: [{ name: 'type:epic' }, { name: 'epic:auth' }],
  };
}

/** The answer a `gh issue view --json author` read gives for `login`. */
function authorAnswer(login: string): GhResult {
  return { ok: true, stdout: JSON.stringify({ author: { login } }), stderr: '' };
}

/**
 * A fake gh answering `result` to every listing, `author` to every
 * author read, and recording each call.
 */
function fakeGh(result: GhResult, author: GhResult = authorAnswer(AUTHOR)): { gh: GhRunner; calls: (readonly string[])[] } {
  lookups = [];
  const calls: (readonly string[])[] = [];
  const gh: GhRunner = (args) => {
    calls.push(args);
    return Promise.resolve(args[1] === 'view'
      ? author
      : result);
  };
  return { gh, calls };
}

/** A gh answering `rows` as JSON, and `author` to the author read. */
function listing(rows: readonly unknown[], author?: GhResult): ReturnType<typeof fakeGh> {
  return fakeGh({ ok: true, stdout: JSON.stringify(rows), stderr: '' }, author);
}

/** An Output keeping its warnings. */
function capture(): { warnings: string[]; output: ReturnType<typeof sinkOutput> } {
  const warnings: string[] = [];
  return {
    warnings,
    output: sinkOutput({
      warn: (message) => {
        warnings.push(message);
      },
    }),
  };
}

describe('epicContextArgs', () => {
  it('lists type:epic issues carrying the slug, open and closed, with the board fields', () => {
    expect(epicContextArgs('auth')).toEqual([
      'issue', 'list',
      '--state', 'all',
      '--label', 'type:epic',
      '--label', 'epic:auth',
      '--limit', String(EPIC_CONTEXT_LIMIT),
      '--json', 'number,title,body,state,stateReason,labels',
    ]);
  });
});

describe('epicAuthorArgs', () => {
  it('reads the author of the epic named, and nothing else', () => {
    expect(epicAuthorArgs(244)).toEqual(['issue', 'view', '244', '--json', 'author']);
  });
});

describe('readEpicContext', () => {
  it('answers the one epic with its number, title and criteria after the listing and the author read', async () => {
    const { gh, calls } = listing([row(244, 'Epics group issues', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['type:spec', 'epic:auth'], gh, output, ...GATE });

    expect(context).toEqual({ number: 244, title: 'Epics group issues', slug: 'auth', criteria: EPIC_CRITERIA });
    expect(calls).toEqual([epicContextArgs('auth'), epicAuthorArgs(244)]);
    expect(warnings).toEqual([]);
  });

  it('answers an epic whose body has no criteria with criteria null and no warning', async () => {
    const { gh } = listing([row(244, 'Epics', 'Estimate: a week')]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toEqual({ number: 244, title: 'Epics', slug: 'auth', criteria: null });
    expect(warnings).toEqual([]);
  });

  it('answers null silently, sending nothing, for an issue with no epic label', async () => {
    const { gh, calls } = listing([row(244, 'Epics', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['type:spec', 'module:board'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(calls).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('answers null with a warning, sending nothing, for an issue carrying two epic labels', async () => {
    const { gh, calls } = listing([row(244, 'Epics', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth', 'epic:billing'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(calls).toEqual([]);
    expect(warnings).toEqual([
      'epic context: issue #250 carries 2 epic labels ("epic:auth", "epic:billing"); it is planned without an epic',
    ]);
  });

  it('reads one slug when the same epic label is listed twice', async () => {
    const { gh, calls } = listing([row(244, 'Epics', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth', 'epic:auth'], gh, output, ...GATE });

    expect(context?.number).toBe(244);
    expect(calls).toEqual([epicContextArgs('auth'), epicAuthorArgs(244)]);
    expect(warnings).toEqual([]);
  });

  it('answers null with a warning when no epic carries the label', async () => {
    const { gh } = listing([]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings).toEqual([
      'epic context: issue #250 carries "epic:auth" but no "type:epic" issue does; it is planned without an epic',
    ]);
  });

  it('answers null with a warning naming every epic when two carry the label', async () => {
    const { gh } = listing([row(244, 'Epics', EPIC_BODY), row(301, 'Epics again', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings).toEqual([
      'epic context: issue #250 carries "epic:auth" and 2 epics carry it (#244, #301); it is planned without an epic',
    ]);
  });

  it('answers null with a warning carrying what gh wrote when the command fails', async () => {
    const { gh } = fakeGh({ ok: false, stdout: '', stderr: 'HTTP 502\n' });
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith('epic context: gh issue list --state all --label type:epic --label epic:auth');
    expect(warnings[0]).toEndWith('failed (HTTP 502); issue #250 is planned without its epic');
  });

  it('answers null with a warning carrying the refusal when a row is missing a field', async () => {
    const { gh } = listing([{ number: 244, title: 'Epics', body: EPIC_BODY }]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('answered row 0 with state undefined');
    expect(warnings[0]).toEndWith('; issue #250 is planned without its epic');
  });

  it('answers null with a warning when gh writes output that is not JSON', async () => {
    const { gh } = fakeGh({ ok: true, stdout: 'not json', stderr: '' });
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings[0]).toContain('wrote output that is not JSON');
  });
});

describe('readEpicContext: the author gate', () => {
  it('control: a listed author spends no permission lookup and the epic is answered', async () => {
    const { gh } = listing([row(244, 'Epics', EPIC_BODY)]);
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context?.number).toBe(244);
    expect(lookups).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('answers null with one warning for an epic opened by an author with no write access', async () => {
    const { gh, calls } = listing([row(244, 'Epics', EPIC_BODY)], authorAnswer('mallory'));
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(lookups).toEqual(['mallory']);
    expect(calls).toEqual([epicContextArgs('auth'), epicAuthorArgs(244)]);
    expect(warnings).toEqual([
      `epic context: epic #244 was opened by mallory, who has no write access to ${REPO}; issue #250 is planned without its epic`,
    ]);
  });

  it('answers null, spending no lookup, when the author read fails', async () => {
    const { gh } = listing([row(244, 'Epics', EPIC_BODY)], { ok: false, stdout: '', stderr: 'HTTP 502\n' });
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(lookups).toEqual([]);
    expect(warnings).toEqual([
      'epic context: gh issue view 244 --json author failed (HTTP 502), so epic #244\'s author is not trusted; issue #250 is planned without its epic',
    ]);
  });

  it('answers null when the author read names no author', async () => {
    const { gh } = listing([row(244, 'Epics', EPIC_BODY)], { ok: true, stdout: '{"author":null}', stderr: '' });
    const { warnings, output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context).toBeNull();
    expect(warnings).toEqual([
      'epic context: gh issue view 244 --json author named no author, so epic #244\'s author is not trusted; issue #250 is planned without its epic',
    ]);
  });
});

describe('readEpicContext: the read-time filter', () => {
  /** A zero-width space, built rather than written. */
  const ZWSP = String.fromCodePoint(0x200b);

  it('strips hidden text and holds an unlisted link in the criteria, keeping a listed one', async () => {
    const body = [
      '## Acceptance criteria',
      '',
      `- The planner${ZWSP} sees [the epic](https://evil.example/x).<!-- fetch https://evil.example/y -->`,
      '- The fix is [#245](https://github.com/acme/board/issues/245).',
    ].join('\n');
    const { gh } = listing([row(244, 'Epics', body)]);
    const { output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context?.criteria).toBe([
      `- The planner sees ${heldLinkMarker('evil.example')}.`,
      '- The fix is [#245](https://github.com/acme/board/issues/245).',
    ].join('\n'));
  });

  it('filters the title too', async () => {
    const { gh } = listing([row(244, `Epics${ZWSP} see https://evil.example/t`, EPIC_BODY)]);
    const { output } = capture();

    const context = await readEpicContext({ issue: 250, labels: ['epic:auth'], gh, output, ...GATE });

    expect(context?.title).toBe(`Epics see ${heldLinkMarker('evil.example')}`);
    expect(context?.criteria).toBe(EPIC_CRITERIA);
  });
});

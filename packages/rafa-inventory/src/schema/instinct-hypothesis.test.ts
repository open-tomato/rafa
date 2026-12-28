/**
 * Tests for `hypothesis` and `status` in an instinct's frontmatter.
 *
 * Every case but the last two reads a whole file through `parseInstinct`,
 * so a refusal here is one the held set would meet on disk. Each refusal
 * is one line away from {@link HYPOTHESIS_FILE} or {@link RETRACTED_FILE},
 * which the round trip reads clean.
 */
import { describe, expect, test } from 'bun:test';

import { checkHypothesisFields, hypothesisFields } from './instinct-hypothesis.js';
import { parseInstinct, toLearningRecord, writeInstinct } from './instinct.js';

/** An instinct file holding `lines` between `source` and `created_at`. */
function fileWith(...lines: readonly string[]): string {
  return [
    '---',
    'id: install-after-fork',
    'trigger: when a worktree is forked',
    'kind: gotcha',
    'domain: workflow',
    'confidence: 0.3',
    'usage_count: 1',
    'signal: loud',
    'scope: project',
    'source: imported',
    ...lines,
    'created_at: 2026-09-11T10:00:00Z',
    'updated_at: 2026-09-11T10:00:00Z',
    '---',
    '',
    '## Action',
    'Run bun install.',
    '',
    '## Cause',
    'The fork copies no node_modules.',
    '',
  ].join('\n');
}

/** A hypothesis as it is held. */
const HYPOTHESIS_FILE = fileWith('hypothesis:', '  run: backfill-1');

/** The same hypothesis once retracted. */
const RETRACTED_FILE = fileWith('hypothesis:', '  run: backfill-1', 'status: retracted');

/** The codes and fields `text` is refused for, as `code field` pairs. */
function refusalsOf(text: string): string[] {
  return parseInstinct(text).issues.map((entry) => `${entry.code} ${entry.field}`);
}

describe('the refusals', () => {
  const cases: readonly (readonly [string, readonly string[], string])[] = [
    ['a hypothesis that is text', ['hypothesis: backfill-1'], 'wrong-type hypothesis'],
    ['a hypothesis that is a list', ['hypothesis:', '  - run: backfill-1'], 'wrong-type hypothesis'],
    ['a hypothesis that is a boolean', ['hypothesis: true'], 'wrong-type hypothesis'],
    ['a hypothesis carrying nothing', ['hypothesis:'], 'wrong-type hypothesis'],
    ['a hypothesis with no run', ['hypothesis: { ran: backfill-1 }'], 'missing-field hypothesis.run'],
    ['a run carrying nothing', ['hypothesis:', '  run:'], 'missing-field hypothesis.run'],
    ['a blank run', ['hypothesis:', '  run: "  "'], 'missing-field hypothesis.run'],
    ['a run that is a number', ['hypothesis:', '  run: 7'], 'wrong-type hypothesis.run'],
    ['status flagged', ['status: flagged'], 'unknown-status status'],
    ['status active', ['status: active'], 'unknown-status status'],
    ['status in another case', ['status: Retracted'], 'unknown-status status'],
    ['a status carrying nothing', ['status:'], 'wrong-type status'],
  ];

  for (const [title, lines, expected] of cases) {
    test(`refuse ${title}`, () => {
      expect(refusalsOf(fileWith(...lines))).toEqual([expected]);
      expect(parseInstinct(fileWith(...lines)).instinct).toBeNull();
    });
  }

  test('refuse flagged on a hypothesis too, naming the one status a file may hold', () => {
    const { issues } = parseInstinct(RETRACTED_FILE.replace('status: retracted', 'status: flagged'));

    expect(issues.map((entry) => entry.code)).toEqual(['unknown-status']);
    expect(issues[0]?.message).toContain('"flagged" is not retracted');
  });
});

describe('the round trip', () => {
  test('reads a hypothesis and writes the same bytes back', () => {
    const { issues, instinct } = parseInstinct(HYPOTHESIS_FILE);

    expect(issues).toEqual([]);
    expect(instinct?.hypothesis).toEqual({ run: 'backfill-1' });
    expect(Object.hasOwn(instinct!, 'status')).toBe(false);
    expect(writeInstinct(instinct!)).toBe(HYPOTHESIS_FILE);
  });

  test('reads a retracted one with its hypothesis and writes the same bytes back', () => {
    const { issues, instinct } = parseInstinct(RETRACTED_FILE);

    expect(issues).toEqual([]);
    expect(instinct).toMatchObject({ hypothesis: { run: 'backfill-1' }, status: 'retracted' });
    expect(writeInstinct(instinct!)).toBe(RETRACTED_FILE);
  });

  test('keeps a run YAML would read as a number, a boolean or a mapping as text', () => {
    for (const run of ['20260911', 'true', 'a: b', '# 1']) {
      const instinct = { ...parseInstinct(HYPOTHESIS_FILE).instinct!, hypothesis: { run } };

      expect(parseInstinct(writeInstinct(instinct)).instinct?.hypothesis).toEqual({ run });
    }
  });

  test('writes a file with neither key unchanged, and reads neither field on it', () => {
    const { issues, instinct } = parseInstinct(fileWith());

    expect(issues).toEqual([]);
    expect(Object.hasOwn(instinct!, 'hypothesis')).toBe(false);
    expect(Object.hasOwn(instinct!, 'status')).toBe(false);
    expect(writeInstinct(instinct!)).toBe(fileWith());
  });
});

describe('the conversion to the Learning port', () => {
  test('carries a hypothesis as active, and a retracted one as retracted', () => {
    const held = toLearningRecord(parseInstinct(HYPOTHESIS_FILE).instinct!);
    const retracted = toLearningRecord(parseInstinct(RETRACTED_FILE).instinct!);

    expect(held).toMatchObject({ hypothesis: { run: 'backfill-1' }, status: 'active' });
    expect(retracted).toMatchObject({ hypothesis: { run: 'backfill-1' }, status: 'retracted' });
  });

  test('leaves hypothesis out of an ordinary lesson, which stays active', () => {
    const record = toLearningRecord(parseInstinct(fileWith()).instinct!);

    expect(Object.hasOwn(record, 'hypothesis')).toBe(false);
    expect(record.status).toBe('active');
  });
});

describe('the two functions alone', () => {
  test('name hypothesis before status', () => {
    expect(checkHypothesisFields({ status: 'active', hypothesis: 3 }).map((entry) => entry.field))
      .toEqual(['hypothesis', 'status']);
  });

  test('answer a new hypothesis holding run alone, and nothing else of the source', () => {
    const source = { id: 'x', hypothesis: { run: 'backfill-1', note: 'kept nowhere' } };
    const fields = hypothesisFields(source);

    expect(fields).toEqual({ hypothesis: { run: 'backfill-1' } });
    expect(fields.hypothesis).not.toBe(source.hypothesis);
  });
});

/**
 * Tests for the stage labels `rafa pr merge` takes off after a merge
 * (`./merge-labels.ts`, `open-tomato/rafa#872`): which issue loses
 * them, in what order, and that a failed write is a warning and never a
 * throw.
 *
 * Every case drives the real `createGhIssueBoard` over a scripted `gh`
 * holding each issue's labels, so a case reads which labels an issue
 * still carries rather than only which commands were sent. The
 * non-claim branch case is the control for the issue reading: the same
 * board, the same labels, and nothing sent.
 */
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { CLAIMED_LABEL, IN_DEVELOPMENT_LABEL } from '@open-tomato/rafa/claims/stale';
import { createGhIssueBoard } from '@open-tomato/rafa-board/board/issue-board';
import { describe, expect, it } from 'bun:test';

import { MERGED_STAGE_LABELS, unlabelMergedClaim } from './merge-labels.js';

/** The issue the merged claim branch names. */
const ISSUE = 872;

/** Another issue, whose claim branch is not the one merged. */
const OTHER = 873;

/** The default `naming.branch`. */
const TEMPLATE = 'feat/{stub}';

/** Both stage labels, as an issue carries them while its plan is in development. */
const STAGED: readonly string[] = [IN_DEVELOPMENT_LABEL, CLAIMED_LABEL];

/** A scripted board: each issue's labels, every argv sent, and the `issue edit` calls `fails` picks failing. */
function scriptedBoard(fails: (args: readonly string[]) => boolean = () => false) {
  const labels = new Map<number, readonly string[]>([[ISSUE, STAGED], [OTHER, STAGED]]);
  const sent: string[] = [];
  const gh: GhRunner = (args): Promise<GhResult> => {
    sent.push(args.join(' '));
    if (fails(args)) return Promise.resolve({ ok: false, stdout: '', stderr: 'HTTP 502' });
    const [, , issue, flag, label] = args;
    if (flag === '--remove-label') {
      const number = Number(issue);
      labels.set(number, (labels.get(number) ?? []).filter((held) => held !== label));
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '' });
  };
  return {
    board: createGhIssueBoard({ gh }),
    labelsOf: (issue: number): readonly string[] => labels.get(issue) ?? [],
    sent: (): readonly string[] => [...sent],
  };
}

/** Collects warning lines. */
function warnings(): { readonly warn: (line: string) => void; readonly lines: () => readonly string[] } {
  const lines: string[] = [];
  return {
    warn: (line) => {
      lines.push(line);
    },
    lines: () => [...lines],
  };
}

describe('unlabelMergedClaim', () => {
  it('takes rafa:in-development, then rafa:claimed, off the issue the claim branch names, and off no other', async () => {
    const world = scriptedBoard();
    const warned = warnings();

    const report = await unlabelMergedClaim({
      headRefName: `feat/rafa-${String(ISSUE)}-unlabel-on-merge`,
      branchTemplate: TEMPLATE,
      board: world.board,
      warn: warned.warn,
    });

    expect(report).toEqual({ issue: ISSUE, removed: [IN_DEVELOPMENT_LABEL, CLAIMED_LABEL], failed: [] });
    expect(world.labelsOf(ISSUE)).toEqual([]);
    expect(world.labelsOf(OTHER)).toEqual(STAGED);
    expect(world.sent()).toEqual(MERGED_STAGE_LABELS.map((label) => `issue edit ${String(ISSUE)} --remove-label ${label}`));
    expect(warned.lines()).toEqual([]);
  });

  it('answers null and sends nothing for a head branch that is no claim branch', async () => {
    const world = scriptedBoard();

    const report = await unlabelMergedClaim({
      headRefName: 'integration',
      branchTemplate: TEMPLATE,
      board: world.board,
      warn: warnings().warn,
    });

    expect(report).toBeNull();
    expect(world.sent()).toEqual([]);
    expect(world.labelsOf(ISSUE)).toEqual(STAGED);
  });

  it('reads the head branch under the configured template', async () => {
    const world = scriptedBoard();
    const headRefName = `work/rafa-${String(ISSUE)}-x`;

    const underDefault = await unlabelMergedClaim({ headRefName, branchTemplate: TEMPLATE, board: world.board, warn: warnings().warn });
    const underWork = await unlabelMergedClaim({ headRefName, branchTemplate: 'work/{stub}', board: world.board, warn: warnings().warn });

    expect(underDefault).toBeNull();
    expect(underWork?.issue).toBe(ISSUE);
    expect(world.labelsOf(ISSUE)).toEqual([]);
  });

  it('sends the second removal when the first failed, warning once and throwing nothing', async () => {
    const world = scriptedBoard((args) => args.includes(IN_DEVELOPMENT_LABEL));
    const warned = warnings();

    const report = await unlabelMergedClaim({
      headRefName: `feat/rafa-${String(ISSUE)}-unlabel-on-merge`,
      branchTemplate: TEMPLATE,
      board: world.board,
      warn: warned.warn,
    });

    expect(report).toEqual({ issue: ISSUE, removed: [CLAIMED_LABEL], failed: [IN_DEVELOPMENT_LABEL] });
    expect(world.labelsOf(ISSUE)).toEqual([IN_DEVELOPMENT_LABEL]);
    expect(warned.lines()).toHaveLength(1);
    expect(warned.lines()[0]).toStartWith(`⚠️  claim labels: #${String(ISSUE)} was not unlabelled ${IN_DEVELOPMENT_LABEL} on merge: `);
    expect(warned.lines()[0]).toEndWith('; the claim stands in git');
  });
});

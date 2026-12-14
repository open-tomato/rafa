/**
 * The `--label` narrowing of `rafa issue list`, kept apart from
 * `list.ts` so that file stays under the 800-line ceiling.
 *
 * `--label` repeats, and an issue passes when it carries every label
 * named (AND), compared by exact name, as the `github` tracker's
 * listing compares each `--label` it is sent and as the `local`
 * tracker's `find` compares the query's `labels`. No label named
 * narrows by nothing, so every issue passes, one carrying no labels
 * included. An issue whose labels are absent (`undefined`, as an
 * unreadable Roadmap line has none to read) carries none, so it passes
 * only when no label is named.
 *
 * Which issues it runs over is `list.ts`'s: the query `find` is handed,
 * and the Roadmap's spec rows.
 *
 * ## Reading the repeats
 *
 * The parsed flags keep one value per name, the later of a flag given
 * twice (`parseArgs`, `packages/rafa/src/core/command/parseArgs.ts`),
 * so {@link readLabelFlag} reads every `--label` off the words of the
 * line instead, walking them by the same rules: `--label=<name>` and
 * `--label <name>` (the next word, unless it opens with `-`) each give
 * one, a bare `--label` or `--no-label` gives no value and is refused,
 * as is a blank one, and nothing after a lone `--` is a flag. A context
 * built with no words, as a test's may be, falls back to the one value
 * the flags hold. Each label is kept as typed, in the order typed.
 */
import type { LineFlags } from './issue-tracker.js';

import { ISSUE_LIST_LABEL_FLAG } from './declarations.js';
import { readNonBlankFlag } from './issue-tracker.js';

/** The flag's name, `label` for `--label`. */
const LABEL = ISSUE_LIST_LABEL_FLAG.name;

/** Every value the words of a line give `--label`, by `parseArgs`'s rules: a string, or a boolean for none. */
function typedLabels(argv: readonly string[]): readonly (string | boolean)[] {
  const values: (string | boolean)[] = [];
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index] ?? '';
    if (word === '--') break;
    const isLong = word.startsWith('--');
    if (!isLong && !(word.startsWith('-') && word.length > 1)) continue;
    const body = word.slice(isLong
      ? 2
      : 1);
    const eqIndex = body.indexOf('=');
    const next = argv[index + 1];
    let name = body;
    let value: string | boolean = true;
    if (eqIndex !== -1) {
      name = body.slice(0, eqIndex);
      value = body.slice(eqIndex + 1);
    } else if (isLong && body.startsWith('no-') && body.length > 3) {
      name = body.slice(3);
      value = false;
    } else if (next !== undefined && !next.startsWith('-')) {
      value = next;
      index++;
    }
    if (name === LABEL) values.push(value);
  }
  return values;
}

/**
 * Every label a line's `--label` names, in the order typed, or
 * undefined when it names none; a refusal with exit code 1 naming
 * `usage` for one typed with no value or blank. See the module note.
 */
export function readLabelFlag(flags: LineFlags, argv: readonly string[], usage: string): readonly string[] | undefined {
  const typed = typedLabels(argv);
  const held = flags[LABEL];
  const values = typed.length === 0 && held !== undefined
    ? [held]
    : typed;
  const labels = values.map((value) => readNonBlankFlag({ [LABEL]: value }, LABEL, usage) ?? '');
  return labels.length === 0
    ? undefined
    : Object.freeze(labels);
}

/**
 * True when `carried`, an issue's labels, holds every label in
 * `wanted`. An empty or absent `wanted` narrows by nothing; an absent
 * `carried` holds no label.
 */
export function carriesEveryLabel(
  carried: readonly string[] | undefined,
  wanted: readonly string[] | undefined,
): boolean {
  const held = new Set(carried ?? []);
  return (wanted ?? []).every((label) => held.has(label));
}

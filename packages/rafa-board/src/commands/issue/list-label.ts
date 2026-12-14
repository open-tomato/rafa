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
 * This is the narrowing alone: which issues it runs over, and the
 * `--label` flag it reads, are `list.ts`'s.
 */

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

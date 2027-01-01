/**
 * The folders that hold the code shipped in the CLI, for the content
 * sweeps that read it.
 *
 * The six feature moves of the monorepo migration took most of the
 * code out of the root's `src/` and into `packages/<name>/src/`, so a
 * sweep that walks `src/` alone stays green over what it no longer
 * reads. Each such sweep walks {@link SOURCE_ROOTS} instead and keeps no
 * glob or root constant of its own, so a root added here reaches every
 * sweep at once.
 *
 * The list holds the root's `src/`, core's `packages/rafa/src/` and the
 * six feature roots. Seven workspace members stay out, each named with
 * its reason in {@link MEMBERS_LEFT_OUT}: the hub server is a bin of its
 * own and never in the CLI; the hub's store port, its postgres connector
 * and its search index are imported by the hub and its connectors and not
 * shipped in the CLI; the service sync strategy is a package of its own
 * that a project loads as a module, and the CLI bundles one file of it
 * alone, `token.ts`, through `src/commands/hub/secrets.ts`; the side-quest
 * seat imports nothing from rafa and is wired into no command; and the
 * terminal renderer is a package of its own that `src/cli/render/` loads
 * at run time: the build puts it in `dist/terminal/`, beside `dist/cli.js` and never inside it, and it reads
 * nothing of rafa, so what the sweeps hold rafa's code to is not asked of
 * it. The unit tests in `./source-roots.test.ts` sort every
 * `packages/<name>/` directory into one of the two, so a package added later
 * fails there until it is listed or left out with a reason.
 *
 * Every path is repo-relative, with no trailing slash: a sweep joins it
 * under the repository root to walk it, and reports a hit by its
 * repo-relative path, never relative to the root that holds it.
 */

/** The eight repo-relative roots of the code shipped in the CLI. */
export const SOURCE_ROOTS: readonly string[] = Object.freeze([
  'src',
  'packages/rafa/src',
  'packages/rafa-board/src',
  'packages/rafa-run/src',
  'packages/rafa-pr/src',
  'packages/rafa-release/src',
  'packages/rafa-inventory/src',
  'packages/rafa-effort/src',
]);

/** The six workspace members kept out of {@link SOURCE_ROOTS}, by repo-relative directory, with why. */
export const MEMBERS_LEFT_OUT: Readonly<Record<string, string>> = Object.freeze({
  'packages/rafa-hub': 'the hub server, a bin of its own, never in the CLI',
  'packages/rafa-hub-port': 'the hub\'s store port, types its connectors implement, not shipped in the CLI',
  'packages/rafa-hub-postgres': 'the hub\'s postgres connector, loaded by the hub alone, not shipped in the CLI',
  'packages/rafa-index': 'the hub\'s search index, imported by the hub alone, not shipped in the CLI',
  'packages/rafa-sync-service': 'the service sync strategy, a package of its own a project loads as a module; the CLI bundles its token.ts alone, through src/commands/hub/secrets.ts',
  'packages/side-quest': 'the side-quest seat, wired into no command and importing nothing from rafa, not shipped in the CLI',
  'packages/terminal': 'the terminal renderer, a package of its own that src/cli/render/ loads at run time, built into dist/terminal/ and never into dist/cli.js',
});

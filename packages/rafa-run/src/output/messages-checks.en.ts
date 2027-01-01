/**
 * The English words of what the loop says about its suite, lint and type
 * checks, by message name (`messages-checks.ts`). `messages.en.ts` joins
 * them with the words of the other groups.
 *
 * The `loop.check-started-…`, `loop.check-ended-…` and `loop.file-…` words
 * are said on a terminal alone, as rows of a check's live line (the
 * functions at the end of `messages-checks.ts`).
 */

/** The words of the checks group. */
export const MESSAGES_CHECKS_EN = {
  'loop.baseline-not-taken': '📏 No check-point entry names a check; no suite baseline is taken.',
  'loop.baseline-reused': '📏 Suite baseline reused from {file} ({recordedAt}): {known} known failure(s).',
  'loop.check-ended-no-base': '⚠️  The {label} had no base to compare with',
  'loop.check-ended-not-run': '⚠️  The {label} could not run',
  'loop.check-interrupted': '⏹  The {label} was interrupted by SIGINT: read as a stop, not as errors.',
  'loop.check-not-configured': '🧪 {label}: no check configured ({entry} is empty); nothing ran.',
  'loop.check-not-configured-set-aside': '🧪 {label}: no check configured ({entry} is empty); nothing ran. (tests={setAside} set aside)',
  'loop.check-started-always-run': '🧪 Running the tests.alwaysRun files of the {label}',
  'loop.check-started-lint': '🧹 Running the {label}',
  'loop.check-started-suite': '🧪 Running the {label}',
  'loop.check-started-types': '🔎 Running the {label}',
  'loop.facade-check-added': '🧩 Facade check added: {test} (a new deep import in {file})',
  'loop.file-ended-alone': '⚠️  {file} could not run alone',
  'loop.file-started-alone': '🔁 Running {file} alone for the {label}',
  'loop.known-failure': '   known: {file} > {name}',
  'loop.known-failures': '   {known} known failure(s), held by the suite baseline, block nothing:',
  'loop.known-failures-more': '   ...and {more} more.',
  'loop.lint-error': '   {error}',
  'loop.lint-errors-more': '   ...and {more} more.',
  'loop.lint-no-config': '🧹 {label}: no eslint.config file at the checkout root; nothing to lint.',
  'loop.lint-no-files': '🧹 {label}: the task changed no file; nothing to lint.',
  'loop.lint-not-installed': '🧹 {label}: no ESLint installed in the checkout (no {bin}, no eslint package resolves from it); nothing to lint.',
  'loop.lint-verdict': '🧹 {label}: {command} over {files} file(s) exited {exitCode}; {errors} error(s) in {failing} file(s).',
  'loop.lint-verdict-no-report': '🧹 {label}: {command} over {files} file(s) exited {exitCode} and printed no report.',
  'loop.no-stage-test-file': '🧪 {label}: no test file under the Owns: folders it changed and no integration file; nothing to run.',
  'loop.no-test-file': '🧪 {label}: no test file in the paths {entry} names; nothing to run.',
  'loop.repair-dispatched': '   Dispatching that repair task now; the pre-wrap-up step runs again once it is done.',
  'loop.retake-after-touched': '   {files} file(s) green alone ran after files this change touches; they stay new failures.',
  'loop.retake-left': '   {files} more newly red file(s) were not run alone (the cap is {limit}); they stay new failures.',
  'loop.retake-read': '   Run alone: {green} green (red only in the step), {red} red again, {unread} not read.',
  'loop.retake-started': '🔁 The {label} read new failures in {files} test file(s); running {taken} alone, once each, to tell a file red on its own from one red only in the step\'s file order.',
  'loop.slow-sweeps': '🐢 {slow} tests.alwaysRun file(s) took over {limit}s in the task step: {files}.',
  'loop.stage-by-changes': '🗂  Stage steps fall back to bun test --changed=<since> with the tests.alwaysRun files: {reason}.',
  'loop.stage-by-owns': '🗂  Stage steps run the tests under epic {epic}\'s Owns: folders: {folders}.',
  'loop.stopped-on-signal': '   Stopping here, as rafa loop stop does: no task is marked blocked. Run again to go on.',
  'loop.suite-interrupted': '⏹  The {label} was interrupted by SIGINT: read as a stop, not as failures, so no task is marked blocked.',
  'loop.suite-verdict': '🧪 {label}: {command} exited {exitCode}; {summary}',
  'loop.suite-verdict-no-summary': '🧪 {label}: {command} exited {exitCode}; no summary line',
  'loop.type-error': '   {error}',
  'loop.type-errors-more': '   ...and {more} more',
  'loop.types-no-config': '🔎 {label}: no tsconfig.json at the checkout root; nothing to type-check.',
  'loop.types-no-files': '🔎 {label}: the task changed no {suffix} file; nothing to type-check.',
  'loop.types-not-checked': '🔎 {label}: {reason}',
  'loop.types-verdict': '🔎 {label}: tsc over {files} test file(s): {errors} error(s), {held} already held at {base}, {added} not held.',
  'loop.types-verdict-clean': '🔎 {label}: tsc over {files} test file(s): no type error.',
  'loop.unowned-packages': '🧩 {label}: also running the tests of changed packages outside the epic\'s Owns: folders: {folders}.',
} as const;

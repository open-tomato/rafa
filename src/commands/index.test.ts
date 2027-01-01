/**
 * Tests for the roster (`src/commands/index.ts`) and the
 * declarations of the commands it registers: what the registry holds,
 * what `createRosterRegistry` leaves out for a feature turned off and
 * the name it refuses,
 * how each spelling of the command tree routes, with the deprecation
 * line each alias prints, and that each command wrapping a phase 0
 * command declares the flags its phase 0 module reads.
 * `cleanup`, `describe`, `doctor`, `epic show`, `epic new`, `epic defer`, `epic promote`, `epic move`, `epic close`, `epic cancel`, `init`, `next`, `roadmap`, `self-update`, `status`, `switch`, `plan list`, `plan show`, `plan validate`, `plan risk`, `plan needs`,
 * `loop stop`, `loop pause`, `loop resume`, `loop status`, `loop list`, `loop wait`,
 * the nine `issue` actions, `module list`, `module exec`, `agent vendor`, `agent list`, `agent show`, `agent search`,
 * `skill check`, `skill list`, `skill show`, `skill search`, `skill demote`, `skill backfill`, `instinct check`, `instinct list`, `instinct show`, `instinct flag`, `instinct promote`, `instinct groups`, `instinct pairs`,
 * `release status`, `release settle`, `release tag`, `release publish`, `release workflows`, `release fragment`, `release list`, `board list`, `board sync`,
 * `effort dashboard`, `effort fix-schema`, `effort copy`, `effort schema`, `effort migrate`, `effort merge`, `effort import`, `effort move`, `effort sync`, `effort calibrate`,
 * the four `claim` actions, the eight `update` actions, `config set`, `config show`, `ci status`, `ci rerun`, `stretch start`, `stretch item`, `stretch base`, `stretch end`, `bug codes`, `bug recheck`, `docs plan`, `hub login`, `hub lock`, `hub adopt`, `moves propose` and the ten `pr` actions
 * wrap none, and each is held to the
 * arguments and flags spelled for it here. Every command is held to
 * exactly one of the two lists.
 *
 * The routing cases dispatch over a registry built from the roster's own
 * subjects and commands, each `run` swapped for one recording what ran
 * and the words it was handed. So each declaration routes as registered,
 * inside a project of this file's own beside a home of its own, and no
 * phase 0 command runs: no git, no real home, no session. That a
 * wrapped `run` hands those words on is held in `wrap.test.ts`, and the
 * phase 0 commands run behind `src/rafa.ts` in the suites that spawn it.
 *
 * ## The flag cases read source
 *
 * A flag declared and not read by its phase 0 parser promises what the
 * command lacks: `-p` for `--plan`, which the command tree spells for
 * `loop start`, is read by no parser, so the loop would run its default
 * plan. A flag read and not declared is missing from help. So each
 * command's flags, typed as a line types them (`--<name>`, or
 * `--no-<name>` for one defaulting to true), are held equal to the quoted
 * `--` literals of the modules reading its command line, a literal being
 * one a quote or an `=` closes. Read when this landed, those literals are
 * exactly the flags each parser compares an argument against: no message,
 * usage line or comment in those modules quotes one that way. The control
 * reads a planted `--session-id`, which the tree declares for `loop stop`
 * and no phase 0 module reads, and skips the same flag inside a message.
 * `--detached`, which `loop start` now declares, is read by
 * `start/run-config.ts`, which refuses it.
 *
 * One flag is held apart from that equality, and named: `hint`, which
 * `plan create` and `loop start` declare and no phase 0 parser reads.
 * It is the wrapper's — `endingWith` in `packages/rafa-run/src/next/ending.ts` reads it
 * off the parsed context once the phase 0 function has returned — so a
 * reader module quoting it would be a fiction. The case holds the rest
 * of each declaration equal to the literals as before AND holds that
 * flag to be declared, so dropping it reddens the case rather than
 * passing as "no unread flag".
 *
 * `plan create` names two files because its board flags are read by
 * three modules under `src/board/` and the words they read sit in one,
 * `board/flags.ts`, which records why. The rule the case rests on is
 * what forced that: a module holding a quoted `gh` argument, such as
 * the `--json` of `gh issue view`, reads here as a flag the command
 * declares. Measured on 2026-09-19 — a first draft of that module's own
 * note quoted that word as a literal, and this case went red naming it,
 * against a list otherwise equal.
 *
 * Seven mutations were driven on 2026-09-14, one run each over this file,
 * with 28 pass before and after and every file restored byte-identical
 * (sha256), and each reddened at least one case. The `start` alias
 * dropped reddened three: the alias case, its route and its help line.
 * `--detached` declared for `loop start` and `--any-branch` left
 * undeclared each reddened the `loop start` flag case, and the default of
 * `progress` dropped reddened the `plan create` one, the flag then typed
 * as `--progress`. The subject `issue` declared ahead of any action
 * reddened the subject case, `json` among the outputs of `usage` its
 * declaration case, and `effort report` ahead of `effort collect` the
 * roster order case and the refusal listing the actions of `effort`.
 */
import type { DispatchOutcome } from '../cli/dispatch.js';
import type { CommandFeature, RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { commandProblem, commandSpelling } from '@open-tomato/rafa/core/command';
import { BOARD_FEATURE } from '@open-tomato/rafa-board/commands/board/index';
import { PR_FEATURE } from '@open-tomato/rafa-pr/commands/pr/index';
import { RELEASE_FEATURE } from '@open-tomato/rafa-release/commands/release/index';
import { RUN_FEATURE } from '@open-tomato/rafa-run/commands/claim/index';

import { dispatch } from '../cli/dispatch.js';
import { plantProjectConfig } from '../tests/cli-capture.js';

import { BUNDLED_FEATURES, CORE_COMMANDS, CORE_REGISTRY, CORE_SUBJECTS, createRosterRegistry, ROSTER_SUBJECTS } from './index.js';

/** The `src/` directory, which the phase 0 modules sit in. */
const SRC_DIR = fileURLToPath(new URL('../', import.meta.url));

/** The modules reading each command line, from `src/` (effort's, board's and run's through their packages' `src/`). */
const READERS: Readonly<Record<string, readonly string[]>> = {
  'plan create': ['plan.ts', '../packages/rafa-board/src/board/flags.ts'],
  'loop start': [
    'start.ts',
    '../packages/rafa-run/src/start/run-config.ts',
    '../packages/rafa-run/src/start/run-setup.ts',
    '../packages/rafa-run/src/start/runtime.ts',
    '../packages/rafa-run/src/start/continue-args.ts',
  ],
  'effort collect': ['../packages/rafa-effort/src/effort/collect.ts', '../packages/rafa-effort/src/effort/collect-args.ts'],
  'effort report': ['../packages/rafa-effort/src/effort/report.ts', '../packages/rafa-effort/src/effort/report-args.ts'],
};

/** The outputs each command declares: text and json, each phase 0 command now writing through the active output. */
const OUTPUTS: Readonly<Record<string, RafaCommand['outputs']>> = {
  'plan create': ['text', 'json'],
  'plan list': ['text', 'json'],
  'plan show': ['text', 'json'],
  'plan validate': ['text', 'json'],
  'plan risk': ['text', 'json'],
  'plan needs': ['text', 'json'],
  'loop start': ['text', 'json', 'events'],
  'loop stop': ['text', 'json'],
  'loop pause': ['text', 'json'],
  'loop resume': ['text', 'json'],
  'loop status': ['text', 'json'],
  'loop list': ['text', 'json'],
  'loop wait': ['text', 'json'],
  'issue list': ['text', 'json'],
  'issue show': ['text', 'json'],
  'issue create': ['text', 'json'],
  'issue comment': ['text', 'json'],
  'issue move': ['text', 'json'],
  'issue ready': ['text', 'json'],
  'issue unblock': ['text', 'json'],
  'issue check': ['text', 'json'],
  'issue edit': ['text', 'json'],
  'pr current': ['text', 'json'],
  'pr show': ['text', 'json'],
  'pr view': ['text', 'json'],
  'pr list': ['text', 'json'],
  'pr wait': ['text', 'json'],
  'pr merge': ['text', 'json'],
  'pr triage': ['text', 'json'],
  'pr open': ['text', 'json'],
  'pr retarget': ['text', 'json'],
  'pr close': ['text', 'json'],
  'effort collect': ['text', 'json'],
  'effort report': ['text', 'json'],
  'effort dashboard': ['text', 'json'],
  'effort fix-schema': ['text', 'json'],
  'effort copy': ['text', 'json'],
  'effort schema': ['text', 'json'],
  'effort migrate': ['text', 'json'],
  'effort merge': ['text', 'json'],
  'effort import': ['text', 'json'],
  'effort move': ['text', 'json'],
  'effort sync': ['text', 'json'],
  'effort calibrate': ['text', 'json'],
  'module list': ['text', 'json'],
  'module exec': ['text', 'json'],
  'agent vendor': ['text', 'json'],
  'agent list': ['text', 'json'],
  'agent show': ['text', 'json'],
  'agent search': ['text', 'json'],
  'skill check': ['text', 'json'],
  'skill list': ['text', 'json'],
  'skill show': ['text', 'json'],
  'skill search': ['text', 'json'],
  'skill demote': ['text', 'json'],
  'skill backfill': ['text', 'json'],
  'instinct check': ['text', 'json'],
  'instinct list': ['text', 'json'],
  'instinct show': ['text', 'json'],
  'instinct flag': ['text', 'json'],
  'instinct promote': ['text', 'json'],
  'instinct groups': ['text', 'json'],
  'instinct pairs': ['text', 'json'],
  'status': ['text', 'json'],
  'next': ['text', 'json'],
  'roadmap': ['text', 'json'],
  'epic show': ['text', 'json'],
  'epic new': ['text', 'json'],
  'epic defer': ['text', 'json'],
  'epic promote': ['text', 'json'],
  'epic move': ['text', 'json'],
  'epic close': ['text', 'json'],
  'epic cancel': ['text', 'json'],
  'switch': ['text', 'json'],
  'init': ['text', 'json'],
  'doctor': ['text', 'json'],
  'cleanup': ['text', 'json'],
  'self-update': ['text', 'json'],
  'describe': ['text', 'json'],
  'release status': ['text', 'json'],
  'release settle': ['text', 'json'],
  'release tag': ['text', 'json'],
  'release publish': ['text', 'json'],
  'release workflows': ['text', 'json'],
  'release fragment': ['text', 'json'],
  'release list': ['text', 'json'],
  'board list': ['text', 'json'],
  'board sync': ['text', 'json'],
  'claim release': ['text', 'json'],
  'claim hand': ['text', 'json'],
  'claim accept': ['text', 'json'],
  'claim take': ['text', 'json'],
  'update current': ['text', 'json'],
  'update self': ['text', 'json'],
  'update project': ['text', 'json'],
  'update rafa': ['text', 'json'],
  'update port': ['text', 'json'],
  'update board': ['text', 'json'],
  'update next': ['text', 'json'],
  'update latest': ['text', 'json'],
  'config set': ['text', 'json'],
  'config show': ['text', 'json'],
  'ci status': ['text', 'json'],
  'ci rerun': ['text', 'json'],
  'stretch start': ['text'],
  'stretch item': ['text', 'json'],
  'stretch base': ['text'],
  'stretch end': ['text'],
  'bug codes': ['text', 'json'],
  'bug recheck': ['text', 'json'],
  'docs plan': ['text', 'json'],
  'hub login': ['text', 'json'],
  'hub lock': ['text', 'json'],
  'hub adopt': ['text', 'json'],
  'moves propose': ['text', 'json'],
};

/** What each command wrapping no phase 0 command declares: its arguments, then its flags, by name. */
const OWN_DECLARATIONS: Readonly<Record<string, [string[], string[]]>> = {
  'plan list': [[], ['open']],
  'plan show': [['stub'], ['tracker']],
  'plan validate': [['file'], []],
  'plan risk': [['plan'], ['strict']],
  'plan needs': [['plan'], ['spec', 'issue', 'missing', 'source']],
  'loop stop': [[], ['session-id']],
  'loop pause': [[], ['session-id']],
  'loop resume': [[], ['session-id']],
  'loop status': [[], ['session-id']],
  'loop list': [[], []],
  'loop wait': [[], ['session-id', 'until', 'timeout']],
  'issue list': [[], ['roadmap', 'all', 'full', 'check', 'labels', 'texts', 'refresh', 'state', 'type', 'module', 'search', 'limit', 'label', 'upstream']],
  'issue show': [['id'], ['comments', 'show-held']],
  'issue create': [[], [
    'title', 'body', 'body-file', 'type', 'module', 'priority',
    'summary', 'action', 'cause', 'proposed', 'reproduce', 'rerun', 'env', 'project', 'path', 'dry-run', 'upstream',
  ]],
  'issue comment': [['id'], ['body', 'upstream']],
  'issue move': [['id', 'state'], []],
  'issue ready': [['n'], ['yes', 'dry-run', 'hint']],
  'issue unblock': [['n'], ['all', 'yes']],
  'issue check': [['n'], ['stamp']],
  'issue edit': [['n'], ['append-file', 'append', 'reason', 'replace-file', 'title', 'priority', 'type', 'while-in-development', 'dry-run']],
  'pr current': [[], []],
  'pr show': [['n'], ['comments', 'body', 'show-held']],
  'pr view': [['n'], []],
  'pr list': [[], []],
  'pr wait': [['n'], ['timeout', 'hint']],
  'pr merge': [['n'], ['yes', 'skip-checks', 'keep-branch', 'method', 'hint']],
  'pr triage': [['n'], ['comment', 'resolve', 'dry-run', 'allow-local-config', 'max-attempts', 'hint']],
  'pr open': [[], ['head', 'base', 'title', 'body-file']],
  'pr retarget': [['n'], ['base']],
  'pr close': [['n'], ['reason', 'delete-branch', 'yes']],
  'module list': [[], []],
  'module exec': [['module', 'action'], []],
  'agent vendor': [['name'], ['force']],
  'agent list': [[], ['source', 'state', 'hidden-from-loop', 'interactive']],
  'agent show': [['name'], ['full']],
  'agent search': [['question'], ['all', 'model']],
  'skill check': [['dir'], ['fix', 'project']],
  'skill list': [[], ['source', 'state', 'hidden-from-loop', 'interactive']],
  'skill show': [['name'], ['full']],
  'skill search': [['question'], ['all', 'model']],
  'skill demote': [['dir'], ['apply']],
  'skill backfill': [['dir'], ['propose', 'apply', 'project']],
  'instinct check': [['dir'], []],
  'instinct list': [[], ['blessed', 'conflicts']],
  'instinct show': [['id'], []],
  'instinct flag': [['id', 'reason'], []],
  'instinct promote': [[], []],
  'instinct groups': [[], []],
  'instinct pairs': [[], ['unpaired']],
  'release status': [[], ['plan']],
  'release settle': [[], ['dry-run']],
  'release tag': [[], ['push']],
  'release publish': [[], ['tag', 'dry-run']],
  'release workflows': [[], ['write']],
  'release fragment': [[], ['plan', 'level', 'title', 'note', 'package']],
  'release list': [[], []],
  'board list': [[], []],
  'board sync': [[], ['dry-run']],
  'status': [[], []],
  'next': [[], ['dry-run', 'roadmap', 'claim-ahead', 'yes']],
  'roadmap': [[], ['all', 'full', 'check', 'labels', 'texts', 'refresh', 'type', 'module', 'search', 'limit']],
  'epic show': [['n'], ['labels', 'texts', 'refresh']],
  'epic new': [['title'], ['slug', 'horizon']],
  'epic defer': [['n'], ['to', 'reason']],
  'epic promote': [['n'], ['to', 'reason']],
  'epic move': [['issue'], ['to', 'reason']],
  'epic close': [['n'], ['accept-unchecked']],
  'epic cancel': [['n'], ['reason']],
  'switch': [['target'], ['rehome']],
  'init': [[], ['root', 'yes', 'board', 'epic-guard', 'project', 'release']],
  'doctor': [[], ['plan', 'deep']],
  'cleanup': [[], ['dry-run']],
  'effort fix-schema': [[], ['dry-run']],
  'effort copy': [[], ['to']],
  'effort dashboard': [[], ['days', 'recent', 'loops', 'by']],
  'effort schema': [[], ['check']],
  'effort migrate': [[], ['dry-run']],
  'effort merge': [['file'], ['dry-run']],
  'effort import': [['file'], ['dry-run']],
  'effort move': [[], ['to']],
  'effort sync': [[], ['status', 'dry-run']],
  'effort calibrate': [['method'], ['epoch', 'regime', 'record']],
  'claim release': [['n'], []],
  'claim hand': [['n'], ['to', 'withdraw']],
  'claim accept': [['n'], []],
  'claim take': [['n'], ['stale']],
  'update current': [[], ['dry-run', 'yes']],
  'update self': [[], []],
  'update project': [[], []],
  'update rafa': [[], []],
  'update port': [[], []],
  'update board': [[], []],
  'update next': [[], []],
  'update latest': [[], []],
  'config set': [['assignment'], []],
  'config show': [[], ['resolved', 'sources']],
  'ci status': [[], ['branch', 'workflow', 'wait', 'timeout']],
  'ci rerun': [[], ['branch', 'workflow', 'dry-run']],
  'stretch start': [[], ['n', 'remote-control', 'role', 'dry-run']],
  'stretch item': [['issue'], ['wait', 'resume', 'refresh', 'checks-wait', 'dry-run']],
  'stretch base': [[], ['merge', 'dry-run']],
  'stretch end': [[], ['dry-run']],
  'bug codes': [[], ['suggest', 'proposals', 'family', 'check']],
  'bug recheck': [['n'], ['all', 'comment']],
  'docs plan': [[], []],
  'hub login': [['url'], []],
  'hub lock': [[], ['check']],
  'hub adopt': [[], ['dry-run']],
  'moves propose': [['base'], []],
  'self-update': [[], ['force']],
  'describe': [[], []],
};

/** The commands running outside a project too: `module exec`, whose modules route before any project is resolved, `skill check` and `instinct check`, whose only project seam is `--project`, `hub login`, whose key serves every project, `init`, which makes one, and `describe`. */
const OUTSIDE_A_PROJECT = ['module exec', 'skill check', 'instinct check', 'update self', 'update project', 'update rafa', 'update port', 'update board', 'update next', 'update latest', 'hub login', 'init', 'describe'];

/** A temporary directory of this file's own, holding the project and the home every routing case dispatches with. */
const tempBase = mkdtempSync(join(tmpdir(), 'rafa-roster-'));
const PROJECT = join(tempBase, 'project');
const HOME = join(tempBase, 'home');
plantProjectConfig(PROJECT);
mkdirSync(HOME);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The deprecation line typing `typed` writes, as stderr holds it. */
function deprecation(typed: string, spelling: string): string {
  return `rafa: "rafa ${typed}" is deprecated; use "rafa ${spelling}"\n`;
}

/** Each line: the words after `rafa`, the command that runs, the words it is handed, and stderr. */
const ROUTES: readonly (readonly [string, string, readonly string[], string])[] = [
  ['plan create --spec=.specs/a.md --stub=a', 'plan create', ['--spec=.specs/a.md', '--stub=a'], ''],
  ['plan --spec=.specs/a.md', 'plan create', ['--spec=.specs/a.md'], deprecation('plan', 'plan create')],
  ['plan', 'plan create', [], deprecation('plan', 'plan create')],
  ['plan list', 'plan list', [], ''],
  ['plans show my-plan --tracker', 'plan show', ['my-plan', '--tracker'], ''],
  ['plan validate .plans/PLAN-a.md', 'plan validate', ['.plans/PLAN-a.md'], ''],
  ['plans risk .plans/PLAN-a.md --strict', 'plan risk', ['.plans/PLAN-a.md', '--strict'], ''],
  ['plan needs .plans/PLAN-a.md --missing', 'plan needs', ['.plans/PLAN-a.md', '--missing'], ''],
  ['loop start --plan=.plans/PLAN-a.md --no-ci-wait', 'loop start', ['--plan=.plans/PLAN-a.md', '--no-ci-wait'], ''],
  ['start --plan=.plans/PLAN-a.md', 'loop start', ['--plan=.plans/PLAN-a.md'], deprecation('start', 'loop start')],
  ['loops start', 'loop start', [], ''],
  ['loop start -d', 'loop start', ['-d'], ''],
  ['loop stop -s session-0001', 'loop stop', ['-s', 'session-0001'], ''],
  ['loop pause --session-id=session-0001', 'loop pause', ['--session-id=session-0001'], ''],
  ['loops resume', 'loop resume', [], ''],
  ['loop status', 'loop status', [], ''],
  ['loop list', 'loop list', [], ''],
  ['loops wait -s session-0001 --until=pr,exit', 'loop wait', ['-s', 'session-0001', '--until=pr,exit'], ''],
  ['issue list --type=bug', 'issue list', ['--type=bug'], ''],
  ['issues show 12', 'issue show', ['12'], ''],
  ['issue create --title=Timeouts', 'issue create', ['--title=Timeouts'], ''],
  ['issue comment 12 --body=Reproduced', 'issue comment', ['12', '--body=Reproduced'], ''],
  ['issue move 12 done', 'issue move', ['12', 'done'], ''],
  ['issue ready 57', 'issue ready', ['57'], ''],
  ['issues unblock --all', 'issue unblock', ['--all'], ''],
  ['issue check 151 --stamp', 'issue check', ['151', '--stamp'], ''],
  ['issues edit 57 --append=More --reason=clarified', 'issue edit', ['57', '--append=More', '--reason=clarified'], ''],
  ['pr current', 'pr current', [], ''],
  ['prs show 41', 'pr show', ['41'], ''],
  ['pr view', 'pr view', [], ''],
  ['pr list', 'pr list', [], ''],
  ['pr merge 41 --yes --method=squash', 'pr merge', ['41', '--yes', '--method=squash'], ''],
  ['pr triage 41 --no-comment', 'pr triage', ['41', '--no-comment'], ''],
  ['pr wait 41 --timeout=5', 'pr wait', ['41', '--timeout=5'], ''],
  ['pr open --head=feat/x --base=stretch/9 --title=x --body-file=b.md', 'pr open', ['--head=feat/x', '--base=stretch/9', '--title=x', '--body-file=b.md'], ''],
  ['pr close 41 --reason=obsolete --yes', 'pr close', ['41', '--reason=obsolete', '--yes'], ''],
  ['effort collect --since=2026-09-01 --no-git', 'effort collect', ['--since=2026-09-01', '--no-git'], ''],
  ['efforts report --kind=task', 'effort report', ['--kind=task'], ''],
  ['module list', 'module list', [], ''],
  ['modules exec', 'module exec', [], ''],
  ['agent vendor tdd-guide', 'agent vendor', ['tdd-guide'], ''],
  ['agents list', 'agent list', [], ''],
  ['agent show code-reviewer --full', 'agent show', ['code-reviewer', '--full'], ''],
  ['agents search reviewer --no-model', 'agent search', ['reviewer', '--no-model'], ''],
  ['skill check .claude/skills --fix', 'skill check', ['.claude/skills', '--fix'], ''],
  ['skills check .claude/skills --project=.', 'skill check', ['.claude/skills', '--project=.'], ''],
  ['skill list --tier=user', 'skill list', ['--tier=user'], ''],
  ['skill show verification-loop --full', 'skill show', ['verification-loop', '--full'], ''],
  ['skill search tsdoc --all', 'skill search', ['tsdoc', '--all'], ''],
  ['skill demote --apply .claude/skills', 'skill demote', ['--apply', '.claude/skills'], ''],
  ['skill backfill .claude/skills --propose', 'skill backfill', ['.claude/skills', '--propose'], ''],
  ['instinct check .rafa/instincts', 'instinct check', ['.rafa/instincts'], ''],
  ['instincts check .rafa/instincts', 'instinct check', ['.rafa/instincts'], ''],
  ['instinct list', 'instinct list', [], ''],
  ['instinct show gate-order', 'instinct show', ['gate-order'], ''],
  ['instinct flag gate-order stale', 'instinct flag', ['gate-order', 'stale'], ''],
  ['instincts flag gate-order superseded', 'instinct flag', ['gate-order', 'superseded'], ''],
  ['instinct promote', 'instinct promote', [], ''],
  ['instinct groups', 'instinct groups', [], ''],
  ['instinct pairs --unpaired', 'instinct pairs', ['--unpaired'], ''],
  ['init --root=. --yes', 'init', ['--root=.', '--yes'], ''],
  ['doctor --plan=.plans/PLAN-a.md', 'doctor', ['--plan=.plans/PLAN-a.md'], ''],
  ['status', 'status', [], ''],
  ['next --dry-run', 'next', ['--dry-run'], ''],
  ['cleanup --dry-run', 'cleanup', ['--dry-run'], ''],
  ['roadmap', 'roadmap', [], ''],
  ['roadmap --all --type=bug', 'roadmap', ['--all', '--type=bug'], ''],
  ['epics', 'epic show', [], ''],
  ['epics 252', 'epic show', ['252'], ''],
  ['epic 252', 'epic show', ['252'], ''],
  ['epic', 'epic show', [], ''],
  ['epic show 252', 'epic show', ['252'], ''],
  ['epics show', 'epic show', [], ''],
  ['epic new Auth --slug=auth', 'epic new', ['Auth', '--slug=auth'], ''],
  ['epic defer 40 --to=later', 'epic defer', ['40', '--to=later'], ''],
  ['epic promote 40 --to=now', 'epic promote', ['40', '--to=now'], ''],
  ['epic move 12 --to=40', 'epic move', ['12', '--to=40'], ''],
  ['epic close 40 --accept-unchecked', 'epic close', ['40', '--accept-unchecked'], ''],
  ['epic cancel 40 --reason=moved', 'epic cancel', ['40', '--reason=moved'], ''],
  ['claim release 324', 'claim release', ['324'], ''],
  ['claims hand 324 --to=store-b', 'claim hand', ['324', '--to=store-b'], ''],
  ['claim hand 324 --withdraw', 'claim hand', ['324', '--withdraw'], ''],
  ['claim accept 324', 'claim accept', ['324'], ''],
  ['claim take 324 --stale', 'claim take', ['324', '--stale'], ''],
  ['update current --dry-run', 'update current', ['--dry-run'], ''],
  ['update self 0.34.0', 'update self', ['0.34.0'], ''],
  ['update port', 'update port', [], ''],
  ['config set pr.base=stretch/9', 'config set', ['pr.base=stretch/9'], ''],
  ['config show --sources', 'config show', ['--sources'], ''],
  ['ci status --branch=stretch/9', 'ci status', ['--branch=stretch/9'], ''],
  ['ci rerun --branch=stretch/9 --dry-run', 'ci rerun', ['--branch=stretch/9', '--dry-run'], ''],
  ['stretch start --role=watchtower --n=5', 'stretch start', ['--role=watchtower', '--n=5'], ''],
  ['stretch item 812 --wait', 'stretch item', ['812', '--wait'], ''],
  ['stretch base --merge --dry-run', 'stretch base', ['--merge', '--dry-run'], ''],
  ['stretch end --dry-run', 'stretch end', ['--dry-run'], ''],
  ['bug codes --family=git', 'bug codes', ['--family=git'], ''],
  ['bug recheck 412 415 --comment', 'bug recheck', ['412', '415', '--comment'], ''],
  ['docs plan', 'docs plan', [], ''],
  ['hub login https://hub.example.org', 'hub login', ['https://hub.example.org'], ''],
  ['hub lock --check', 'hub lock', ['--check'], ''],
  ['hub adopt --dry-run', 'hub adopt', ['--dry-run'], ''],
  ['moves propose main', 'moves propose', ['main'], ''],
  ['switch 252', 'switch', ['252'], ''],
  ['switch - --no-rehome', 'switch', ['-', '--no-rehome'], ''],
  ['board list', 'board list', [], ''],
  ['boards list', 'board list', [], ''],
  ['board sync --dry-run', 'board sync', ['--dry-run'], ''],
  ['self-update', 'self-update', [], ''],
  ['describe', 'describe', [], ''],
];

/** Every command the roster registers, hidden ones included: core's, then each bundled feature's. */
const ROSTER_COMMANDS = CORE_REGISTRY.commands({ includeHidden: true });

/** Each command of the roster by its spelling. */
const COMMANDS = ROSTER_COMMANDS.map((command): [string, RafaCommand] => [commandSpelling(command), command]);

/** What one line ran, and what it wrote. */
interface Dispatched {
  readonly ran: readonly (readonly [string, readonly string[]])[];
  readonly outcome: DispatchOutcome;
  readonly stdout: string;
  readonly stderr: string;
}

/** A stream of its own, and the text written to it. */
function memoryStream(): { stream: OutputStream; text: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write: (chunk) => {
        chunks.push(chunk);
        return true;
      },
    },
    text: () => chunks.join(''),
  };
}

/** Dispatches the words of `line` over the roster, each command recording what it was handed in place of running. */
async function dispatchRecorded(line: string): Promise<Dispatched> {
  const ran: (readonly [string, readonly string[]])[] = [];
  const commands = ROSTER_COMMANDS.map((command): RafaCommand => ({
    ...command,
    run: async (context) => {
      ran.push([commandSpelling(command), [...context.argv]]);
    },
  }));
  const stdout = memoryStream();
  const stderr = memoryStream();
  const outcome = await dispatch(line.split(' ').filter((word) => word.length > 0), {
    registry: createCommandRegistry({ subjects: ROSTER_SUBJECTS, commands }),
    env: {},
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => new Date('2026-09-14T12:00:00.000Z'),
    cwd: PROJECT,
    home: HOME,
  });
  return { ran, outcome, stdout: stdout.text(), stderr: stderr.text() };
}

/** A declared flag as a line types it: `--<name>`, or `--no-<name>` for one defaulting to true. */
function typedFlag(flag: RafaCommand['flags'][number]): string {
  return flag.default === true
    ? `--no-${flag.name}`
    : `--${flag.name}`;
}

/**
 * The flags a WRAPPER declares over a phase 0 command, per command,
 * which no phase 0 parser reads: `hint`, the ending the two of these
 * that are in the cycle finish with, read by `packages/rafa-run/src/next/ending.ts` off
 * the parsed context rather than off the words. Held separately below,
 * and held to be there.
 */
const WRAPPER_FLAGS: Readonly<Record<string, readonly string[]>> = {
  'plan create': ['hint'],
  'loop start': ['hint'],
};

/**
 * The spellings a phase 0 parser reads only to REFUSE them, per command,
 * which no declaration names: `--no-retry`, refused because off is
 * spelled `loop.retries: false` (`start/run-setup.ts`). Taken off what
 * the parser reads before the declarations are compared.
 */
const REFUSED_SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  'loop start': ['--no-retry'],
};

/** The quoted flag literals of a source, each once and sorted: `'--name'` and `'--name=`. */
function literalFlags(source: string): string[] {
  const flags = [...source.matchAll(/'(--[a-z][a-z-]*)['=]/g)].map((match) => match[1] ?? '');
  return [...new Set(flags)].sort((a, b) => a.localeCompare(b));
}

/** Spelled English numbers this file's module note reaches for, ones and tens each named once. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

/** The value a spelled English number names, its words joined by a hyphen or `and` added together. */
function numberWord(word: string): number {
  return word.split(/-| and /).reduce((total, part) => total + (NUMBER_WORDS[part] ?? Number.NaN), 0);
}

/** The module note of `src/commands/index.ts`, read fresh so it stays honest as the roster grows. */
const INDEX_SOURCE = readFileSync(join(SRC_DIR, 'commands', 'index.ts'), 'utf8');

describe('the core roster', () => {
  it('registers the twenty-one subjects with an action, in roster order', () => {
    expect(CORE_REGISTRY.subjects().map((subject) => subject.name)).toEqual(['plan', 'loop', 'issue', 'pr', 'effort', 'module', 'agent', 'skill', 'instinct', 'release', 'board', 'epic', 'claim', 'update', 'config', 'ci', 'stretch', 'bug', 'docs', 'hub', 'moves']);
    expect(CORE_REGISTRY.subjects()).toEqual([...ROSTER_SUBJECTS]);
    expect(ROSTER_SUBJECTS.filter((subject) => CORE_REGISTRY.actionsOf(subject.name).length === 0)).toEqual([]);
  });

  it('registers core\'s commands in roster order, top-level ones last, then the commands of the board, pr, run and release features in theirs, none of them hidden but update rafa and update port', () => {
    expect(CORE_REGISTRY.commands({ includeHidden: true }).map(commandSpelling)).toEqual([
      'plan create',
      'plan list',
      'plan show',
      'plan validate',
      'plan risk',
      'plan needs',
      'loop start',
      'loop stop',
      'loop pause',
      'loop resume',
      'loop status',
      'loop list',
      'loop wait',
      'effort collect',
      'effort report',
      'effort dashboard',
      'effort fix-schema',
      'effort copy',
      'effort schema',
      'effort migrate',
      'effort merge',
      'effort import',
      'effort move',
      'effort sync',
      'effort calibrate',
      'module list',
      'module exec',
      'agent vendor',
      'agent list',
      'agent show',
      'agent search',
      'skill check',
      'skill list',
      'skill show',
      'skill search',
      'skill demote',
      'skill backfill',
      'instinct check',
      'instinct list',
      'instinct show',
      'instinct flag',
      'instinct promote',
      'instinct groups',
      'instinct pairs',
      'update current',
      'update self',
      'update project',
      'update rafa',
      'update port',
      'update board',
      'update next',
      'update latest',
      'config set',
      'config show',
      'ci status',
      'ci rerun',
      'stretch start',
      'stretch item',
      'stretch base',
      'stretch end',
      'bug codes',
      'bug recheck',
      'docs plan',
      'hub login',
      'hub lock',
      'hub adopt',
      'moves propose',
      'status',
      'next',
      'roadmap',
      'switch',
      'init',
      'doctor',
      'cleanup',
      'self-update',
      'describe',
      'issue list',
      'issue show',
      'issue create',
      'issue comment',
      'issue move',
      'issue ready',
      'issue unblock',
      'issue check',
      'issue edit',
      'board list',
      'board sync',
      'epic show',
      'epic new',
      'epic defer',
      'epic promote',
      'epic move',
      'epic close',
      'epic cancel',
      'pr current',
      'pr show',
      'pr view',
      'pr open',
      'pr retarget',
      'pr close',
      'pr list',
      'pr wait',
      'pr merge',
      'pr triage',
      'claim release',
      'claim hand',
      'claim accept',
      'claim take',
      'release status',
      'release settle',
      'release tag',
      'release publish',
      'release workflows',
      'release fragment',
      'release list',
    ]);
    expect(ROSTER_COMMANDS.filter((command) => command.hidden === true).map(commandSpelling)).toEqual(['update rafa', 'update port']);
    expect(CORE_REGISTRY.commands()).toHaveLength(ROSTER_COMMANDS.length - 2);
  });

  it('runs every command inside a project but module exec, the two checkers, the seven update stubs, hub login, init and describe, which declare needsProject false', () => {
    const outside = ROSTER_COMMANDS.filter((command) => command.needsProject === false).map(commandSpelling);

    expect(outside).toEqual(OUTSIDE_A_PROJECT);
  });

  it('aliases plan create as plan, loop start as start and epic show as epic, only epic kept for good, and nothing else', () => {
    expect(CORE_REGISTRY.aliases().map((alias) => [alias.words.join(' '), commandSpelling(alias.command), alias.lasting]))
      .toEqual([
        ['plan', 'plan create', false],
        ['start', 'loop start', false],
        ['epic', 'epic show', true],
      ]);
  });

  it.each(BUNDLED_FEATURES.map((feature): [string, CommandFeature] => [feature.name, feature]))('registers the subjects and the very commands the %s feature declares, which CORE_SUBJECTS and CORE_COMMANDS hold none of', (_name, feature) => {
    const subjects = feature.subjects.map((subject) => subject.name);
    const registered = subjects.flatMap((subject) => CORE_REGISTRY.actionsOf(subject, { includeHidden: true }));

    expect(ROSTER_SUBJECTS.filter((subject) => subjects.includes(subject.name)).map((subject) => feature.subjects.indexOf(subject)))
      .toEqual(feature.subjects.map((_subject, index) => index));
    expect(registered.map((command) => feature.commands.indexOf(command))).toEqual(feature.commands.map((_command, index) => index));
    expect(CORE_SUBJECTS.filter((subject) => subjects.includes(subject.name))).toEqual([]);
    expect(CORE_COMMANDS.filter((command) => subjects.includes(command.subject ?? ''))).toEqual([]);
  });

  it.each(COMMANDS)('declares for %s a summary, a description, examples of its own spelling and its outputs', (spelling, command) => {
    expect(commandProblem(command)).toBeNull();
    expect(command.summary.length).toBeGreaterThan(0);
    expect(command.description.length).toBeGreaterThan(command.summary.length);
    expect(command.examples.length).toBeGreaterThan(0);
    expect(command.examples.filter((example) => !example.cmd.startsWith(`rafa ${spelling}`))).toEqual([]);
    expect(command.outputs).toEqual(OUTPUTS[spelling] ?? []);
  });
});

describe('the module note\'s count word', () => {
  it('names the roster at exactly the count of the commands CORE_REGISTRY holds', () => {
    const match = INDEX_SOURCE.match(/Four of the ([a-z]+(?:(?:-| and )[a-z]+)?) registered so far/);

    expect(match).not.toBeNull();
    expect(numberWord(match?.[1] ?? '')).toBe(ROSTER_COMMANDS.length);
  });

  it('reads a planted wrong word as a count the roster does not match, the control', () => {
    expect(numberWord('forty-two')).not.toBe(ROSTER_COMMANDS.length);
    expect(numberWord('seventy-six')).toBe(CORE_COMMANDS.length);
    expect(numberWord('seventy')).not.toBe(ROSTER_COMMANDS.length);
  });
});

/** Where each of `commands` sits in the roster with every feature on: -1 for one it does not hold. */
function rosterPlaces(commands: readonly RafaCommand[]): number[] {
  return commands.map((command) => ROSTER_COMMANDS.indexOf(command));
}

describe('createRosterRegistry', () => {
  it('bundles the board, pr, run and release features, in that order', () => {
    expect(BUNDLED_FEATURES.map((feature) => feature.name)).toEqual(['board', 'pr', 'run', 'release']);
    expect([BOARD_FEATURE, PR_FEATURE, RUN_FEATURE, RELEASE_FEATURE].map((feature) => BUNDLED_FEATURES.indexOf(feature)))
      .toEqual([0, 1, 2, 3]);
  });

  it('holds the 115 commands and the twenty-one subjects of CORE_REGISTRY with no feature off', () => {
    const registry = createRosterRegistry();

    expect(registry.commands({ includeHidden: true })).toHaveLength(115);
    expect(rosterPlaces(registry.commands({ includeHidden: true }))).toEqual(ROSTER_COMMANDS.map((_command, index) => index));
    expect(registry.subjects()).toEqual([...ROSTER_SUBJECTS]);
    expect(createRosterRegistry({ off: [] }).commands({ includeHidden: true })).toHaveLength(115);
  });

  it('drops the pr subject and its ten commands under off: [\'pr\'], keeping the rest in order', () => {
    const registry = createRosterRegistry({ off: ['pr'] });
    const kept = ROSTER_COMMANDS.filter((command) => command.subject !== 'pr');

    expect(ROSTER_COMMANDS.filter((command) => command.subject === 'pr')).toHaveLength(PR_FEATURE.commands.length);
    expect(PR_FEATURE.commands).toHaveLength(10);
    expect(registry.commands({ includeHidden: true })).toHaveLength(105);
    expect(rosterPlaces(registry.commands({ includeHidden: true }))).toEqual(rosterPlaces(kept));
    expect(registry.subjects().map((subject) => subject.name))
      .toEqual(ROSTER_SUBJECTS.map((subject) => subject.name).filter((name) => name !== 'pr'));
    expect([registry.subjectOf('pr'), registry.find('pr', 'list')]).toEqual([undefined, undefined]);
    expect(registry.actionsOf('pr', { includeHidden: true })).toEqual([]);
  });

  it('holds CORE_SUBJECTS and CORE_COMMANDS alone with all four features off', () => {
    const registry = createRosterRegistry({ off: ['board', 'pr', 'run', 'release'] });

    expect(registry.subjects()).toEqual([...CORE_SUBJECTS]);
    expect(rosterPlaces(registry.commands({ includeHidden: true }))).toEqual(rosterPlaces(CORE_COMMANDS));
    expect(registry.commands({ includeHidden: true })).toHaveLength(CORE_COMMANDS.length);
  });

  it('refuses a name in off that is no bundled feature\'s, naming the four, and builds no registry', () => {
    expect(() => createRosterRegistry({ off: ['pr', 'prs'] }))
      .toThrow('rafa: cannot build the roster: no bundled feature is named "prs"; the features are board, pr, run, release');
    expect(() => createRosterRegistry({ off: ['claim'] })).toThrow('no bundled feature is named "claim"');
  });

  it('reads a count spelled with and as its words added together', () => {
    expect(numberWord('hundred and one')).toBe(101);
    expect(numberWord('hundred and')).toBeNaN();
  });
});

/** The commands a sentence of the form the module note uses calls unregistered, by spelling. */
function unregisteredNamed(source: string): readonly string[] {
  const flat = source.replace(/\n \* /g, ' ');
  const match = flat.match(/((?:`[a-z -]+`(?:, | and )?)+) (?:is|are) in the command tree and (?:is|are) not registered/);
  return [...(match?.[1] ?? '').matchAll(/`([a-z -]+)`/g)].map((found) => found[1] ?? '');
}

describe('the instinct actions', () => {
  it('registers instinct flag, instinct promote, instinct groups and instinct pairs on the instinct subject, after its three readers', () => {
    expect(CORE_REGISTRY.actionsOf('instinct').map(commandSpelling)).toEqual([
      'instinct check',
      'instinct list',
      'instinct show',
      'instinct flag',
      'instinct promote',
      'instinct groups',
      'instinct pairs',
    ]);
  });

  it('names the seven actions when instinct is typed alone, running nothing', async () => {
    const run = await dispatchRecorded('instinct');

    expect(run.stderr).toBe('rafa: "instinct" needs an action; one of: check, list, show, flag, promote, groups, pairs\n');
    expect(run.outcome.exitCode).toBe(1);
    expect(run.ran).toEqual([]);
  });

  it('leaves the module note calling unregistered only skill index, which the registry does not hold', () => {
    const named = unregisteredNamed(INDEX_SOURCE);

    expect(named).toEqual(['skill index']);
    expect(named.filter((spelling) => CORE_REGISTRY.commands({ includeHidden: true }).some((command) => commandSpelling(command) === spelling))).toEqual([]);
  });

  it('reads the sentence the note carried before this registration as naming both, the control', () => {
    const before = ' * none would show in every roster and dispatch nothing. `skill index`,\n'
      + ' * `instinct flag` and `instinct promote` are in the command tree and\n'
      + ' * are not registered, because nothing dispatches them yet.\n';

    expect(unregisteredNamed(before)).toEqual(['skill index', 'instinct flag', 'instinct promote']);
  });
});

describe('how the command tree routes', () => {
  it.each(ROUTES)('runs rafa %s as %s', async (line, spelling, argv, stderr) => {
    const run = await dispatchRecorded(line);

    expect(run.ran).toEqual([[spelling, argv]]);
    expect(run.stderr).toBe(stderr);
    expect(run.stdout).toBe('');
    expect(run.outcome.exitCode).toBe(0);
  });

  it('runs rafa effort report --json in json mode after one deprecation line, handed --json as typed', async () => {
    const run = await dispatchRecorded('effort report --json');

    expect(run.ran).toEqual([['effort report', ['--json']]]);
    expect(run.stderr).toBe('rafa: "rafa effort report --json" is deprecated; use "rafa effort report --output=json"\n');
    const types = run.stdout
      .trimEnd()
      .split('\n')
      .map((line) => (JSON.parse(line) as { type: string }).type);
    expect(types).toEqual(['start', 'result']);
    expect(run.outcome.exitCode).toBe(0);
  });

  it.each(['--help', 'start --help', 'plan --help', 'plan show --help', 'loop --help', 'loop stop --help', 'issue --help', 'issue move --help', 'effort report --help', 'instinct flag --help', 'instinct promote --help', 'instinct groups --help', 'instinct pairs --help'])('answers rafa %s with help, running nothing', async (line) => {
    const run = await dispatchRecorded(line);

    expect(run.ran).toEqual([]);
    expect(run.stdout.length).toBeGreaterThan(0);
    expect(run.stderr).toBe('');
    expect(run.outcome.exitCode).toBe(0);
  });

  it('refuses a subject with no action, and a word naming nothing, running nothing', async () => {
    const bare = await dispatchRecorded('effort');
    const issue = await dispatchRecorded('issue');
    const unknown = await dispatchRecorded('stop');

    expect(bare.stderr).toBe('rafa: "effort" needs an action; one of: collect, report, dashboard, fix-schema, copy, schema, migrate, merge, import, move, sync, calibrate\n');
    expect(issue.stderr).toBe('rafa: "issue" needs an action; one of: list, show, create, comment, move, ready, unblock, check, edit\n');
    expect(unknown.stderr).toBe('rafa: unknown subject or command "stop"\n');
    expect([bare.outcome.exitCode, issue.outcome.exitCode, unknown.outcome.exitCode]).toEqual([1, 1, 1]);
    expect([...bare.ran, ...issue.ran, ...unknown.ran]).toEqual([]);
  });
});

describe('the flags each command declares', () => {
  it('holds each core command to the flags its phase 0 module reads or to its own declaration, never both or neither', () => {
    const neitherOrBoth = COMMANDS
      .map(([spelling]) => spelling)
      .filter((spelling) => Object.hasOwn(READERS, spelling) === Object.hasOwn(OWN_DECLARATIONS, spelling));

    expect(neitherOrBoth).toEqual([]);
  });

  it.each(COMMANDS.filter(([spelling]) => Object.hasOwn(OWN_DECLARATIONS, spelling)))('declares for %s, which wraps no phase 0 command, the arguments and flags spelled here', (spelling, command) => {
    expect([command.args.map((arg) => arg.name), command.flags.map((flag) => flag.name)]).toEqual(OWN_DECLARATIONS[spelling] ?? []);
  });

  it.each(COMMANDS.filter(([spelling]) => Object.hasOwn(READERS, spelling)))('declares for %s exactly the flags its phase 0 module reads, beside the wrapper flag', (spelling, command) => {
    const readers = READERS[spelling] ?? [];
    const refused = REFUSED_SPELLINGS[spelling] ?? [];
    const read = literalFlags(readers.map((file) => readFileSync(join(SRC_DIR, file), 'utf8')).join('\n'))
      .filter((flag) => !refused.includes(flag));
    const wrapper = WRAPPER_FLAGS[spelling] ?? [];
    const names = command.flags.map((flag) => flag.name);
    const own = command.flags.filter((flag) => !wrapper.includes(flag.name));

    expect(readers.length).toBeGreaterThan(0);
    expect(own.map(typedFlag).sort((a, b) => a.localeCompare(b))).toEqual(read);
    expect(names.filter((name) => wrapper.includes(name))).toEqual([...wrapper]);
  });

  it('reads a planted quoted flag literal, and none inside a message', () => {
    expect(literalFlags('if (args.includes(\'--session-id\')) return;')).toEqual(['--session-id']);
    expect(literalFlags('argValue(args, \'--plan\'); arg.startsWith(\'--since=\');')).toEqual(['--plan', '--since']);
    expect(literalFlags('console.error(\'Usage: rafa loop stop --session-id\');')).toEqual([]);
  });
});

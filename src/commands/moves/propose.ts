/**
 * `rafa moves propose [<base>]`: suggests entries for the project's record
 * of moves, one per file or folder renamed since the branch left `<base>`.
 * It writes nothing, starts no Claude session and declares no `spends`.
 *
 * ## The base
 *
 * With no argument it is the project's base branch, `pr.base` or else what
 * `resolveBaseBranch` answers in its place. What is compared, what counts
 * as one entry, what is left out and how the versions are suggested is
 * `src/moves/propose.ts`'s, and its module note says it.
 *
 * ## What it prints
 *
 * Each entry on one line of JSON, which can be pasted into the `moves` of a
 * YAML, a TypeScript or a JSON config: an entry over several lines would
 * need the indent of the YAML list it goes into. The lines around the
 * entries say that `owner` is to be filled in, that the versions are
 * suggestions and that nothing was written.
 *
 * With `--output=json` the terminal result holds the base, the merge base
 * and the entries. No rename is an answer too, with no entry and exit
 * code 0.
 *
 * ## What it refuses
 *
 * Each with exit code 1: more than one argument, a config that cannot be
 * used, and each `ProposalRefusal`, in the words `./messages.en.ts` holds
 * for it. Release tags git could not list are a warning, since the versions
 * are suggestions a person checks anyway.
 *
 * ## The seam
 *
 * {@link createMovesProposeCommand} takes what makes the git runner of the
 * project, so a test can fail one git command. The registered command runs
 * `createGitRunner`.
 */
import type { ProposalReading, ProposedMove } from '../../moves/propose.js';
import type { Answer, RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { Line, LinePart } from '@open-tomato/rafa/ports';

import { resolveBaseBranch } from '@open-tomato/rafa-pr';

import { expectAtMostOneArgument, requireProject, resolveProjectConfig } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit, defineCommand } from '@open-tomato/rafa/core/command';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { createTranslator, line, plainLine } from '@open-tomato/rafa/core/output';

import { readProjectVersion } from '../../moves/project-version.js';
import { readProposal } from '../../moves/propose.js';

import { MESSAGES_EN } from './messages.en.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa moves propose';

/** The line a refusal of the words typed ends with. */
export const MOVES_PROPOSE_USAGE = 'rafa moves propose [<base>]';

const words = createTranslator(MESSAGES_EN);

/** What `rafa moves propose` answers with, the data of json mode's terminal result. */
export interface MovesProposeResult {
  /** The branch, tag or commit HEAD was compared with, as typed or as the project's base branch. */
  readonly base: string;
  /** The sha of the last commit the base and HEAD share. */
  readonly mergeBase: string;
  /** The suggested entries by their old name, empty when there is none to record. */
  readonly entries: readonly ProposedMove[];
}

/** The text of `parts` on one row. */
function plain(parts: readonly LinePart[]): string {
  return plainLine(line(parts));
}

/** The refusal a person reads for `reading`. */
function refusalOf({ base, refusal, said }: Extract<ProposalReading, { ok: false }>): CommandExit {
  const reason = said === ''
    ? plain(words('refused.silent'))
    : said;
  return new CommandExit(1, `❌ ${COMMAND_NAME}: ${plain(words(`refused.${refusal}`, { base, said: reason, usage: MOVES_PROPOSE_USAGE }))}`);
}

/** Reads the proposal for the project of `context`, whose git `gitIn` makes; see the module note. */
async function runMovesPropose(context: RafaContext, gitIn: (root: string) => GitRunner): Promise<Answer<MovesProposeResult>> {
  const typed = expectAtMostOneArgument(context.args, MOVES_PROPOSE_USAGE);
  const project = requireProject(context, COMMAND_NAME);
  const warn = (message: string): void => {
    context.output.warn(message);
  };
  const config = await resolveProjectConfig(project, COMMAND_NAME, warn);
  const git = gitIn(project.root);
  const { version, problem } = readProjectVersion(project.root, config.releaseVersionFile, git);

  const reading = readProposal({
    base: typed ?? resolveBaseBranch(git, config.prBase),
    recorded: config.moves,
    version,
    git,
  });
  if (!reading.ok) throw refusalOf(reading);
  if (problem !== null) warn(plain(words('propose.version-unread', { problem })));
  const { base, mergeBase, entries } = reading;
  return { result: { base, mergeBase, entries } };
}

/** `entry` as one line of JSON, spaced for a person. */
function entryText(entry: ProposedMove): string {
  const fields = Object.entries(entry).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return `{ ${fields.join(', ')} }`;
}

/** The lines a person reads for an answer. */
function proposeReport({ base, mergeBase, entries }: MovesProposeResult): readonly Line[] {
  if (entries.length === 0) return [line(words('propose.none', { base, mergeBase }))];
  return [
    line(words('propose.found', { count: entries.length, base, mergeBase })),
    ...entries.map((entry) => line(entryText(entry))),
    line(words('propose.owner')),
    line(words('propose.versions')),
    line(words('propose.paste')),
    line(words('propose.unwritten')),
  ];
}

/** `rafa moves propose`, as the registry holds it, over the git runner `gitIn` makes for a project's root. */
export function createMovesProposeCommand(gitIn: (root: string) => GitRunner = createGitRunner): RafaCommand {
  return defineCommand<MovesProposeResult>({
    name: 'moves propose',
    subject: 'moves',
    action: 'propose',
    summary: 'suggest entries for the project\'s record of moves from the files and folders git sees renamed',
    description: 'Compares HEAD with the last commit it shares with the base, and prints one entry per file or folder renamed'
      + ' since, for the `moves` list of the project\'s config. A folder moved whole is one entry. A copy, an added file and'
      + ' a deleted file suggest nothing, uncommitted work is not read, and a move the list already holds is left out. Each'
      + ' entry is one line of JSON with an empty `owner`, which you fill in: the config refuses an entry without one. Its'
      + ' versions are suggestions, counted from the version of the project: `validFrom` 0.0.0, `validTo` the next minor'
      + ' and `expires` the next major. Writes nothing. No rename is an answer with exit code 0; exit code 1 when the base'
      + ' names no branch, tag or commit, when it shares no commit with HEAD, and when git fails. With `--output=json` the'
      + ' base, the merge base and the entries are the data of the terminal result event. Starts no session.',
    args: [
      {
        name: 'base',
        description: 'The branch, tag or commit to compare HEAD with; a branch only origin has is found too. Left out, the'
          + ' project\'s base branch: `pr.base`, or else the default branch of origin.',
        type: 'string',
      },
    ],
    flags: [],
    examples: [
      { cmd: 'rafa moves propose', note: 'Suggests an entry for each rename since the branch left the project\'s base branch.' },
      { cmd: 'rafa moves propose v1.2.0 --output=json', note: 'The renames since the tag v1.2.0, as data.' },
    ],
    outputs: ['text', 'json'],
    run: (context) => runMovesPropose(context, gitIn),
    report: proposeReport,
  });
}

const command: RafaCommand = createMovesProposeCommand();
export default command;

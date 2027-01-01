/**
 * The questions of `rafa hub login` under a basic login: which projects
 * the new key opens, at what level each, and what the key is called.
 *
 * ## The questions
 *
 * One questionnaire, asked with `askThrough`, in this order:
 *
 *   1. the projects, out of those the hub says the person may grant.
 *      {@link EVERY_PROJECT} is left out, and at least one is required,
 *      since a hub refuses a key with no pick;
 *   2. for each project picked, its level. It starts on `full`, since
 *      `read` opens the hub's status and no push or pull. A level above
 *      the one the person may give is not offered, so where that is `read`
 *      the question holds `read` alone and the person sees it;
 *   3. the key's name, which starts as {@link keyNameOf} the machine's
 *      hostname and has to match {@link KEY_NAME}.
 *
 * ## A name that is taken
 *
 * {@link createAskedKey} hands the answers to its `create`. While that
 * answers `name-taken` the name alone is asked again, the picks standing.
 * The question opens on the name last tried, and each name the hub found
 * taken is refused at the prompt.
 *
 * A project's name and id come from the hub, so {@link shown} drops every
 * control character from them before a terminal gets them.
 */
import type { HubCreateKeyResult, HubGrantableProject, HubKeyLevel, HubKeyPick } from './login-client.js';
import type { Asker } from '@open-tomato/rafa/core/command';
import type { Answers, Choice, Line, Question, Questionnaire } from '@open-tomato/rafa/ports';

import { askThrough } from '@open-tomato/rafa/core/command';
import { line } from '@open-tomato/rafa/core/output';

import { HUB_KEY_LEVELS } from './login-client.js';

/** The longest key name a hub takes, in characters. */
const MAX_KEY_NAME = 64;

/** A key's name as the hub takes it, the same as `KEY_NAME` of `packages/rafa-hub/src/identity/key-store.ts`. */
export const KEY_NAME: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** The project id that means every project, which the login never picks. */
export const EVERY_PROJECT = '*';

/** The id of the question for the projects. */
export const PROJECTS_QUESTION_ID = 'hub.login.projects';

/** The id of the question for the key's name. */
export const NAME_QUESTION_ID = 'hub.login.name';

/** What picking no project is told. */
export const NO_PROJECT_TEXT = 'pick at least one project: a hub makes no key without one';

/** What a name off {@link KEY_NAME} is told. It never repeats the name, which may be a key pasted by mistake. */
export const INVALID_NAME_TEXT = 'a key name is a lower-case letter or digit, then up to 63 of those, ".", "_" or "-"';

/** What a name the hub found taken is told. */
export const TAKEN_NAME_TEXT = 'that name is taken on this hub; a deleted key keeps its name';

/** How many characters of a project's id stand beside its name. */
const SHOWN_ID = 12;

/** What a level opens, as its choice reads. */
const LEVEL_LABELS: Readonly<Record<HubKeyLevel, string>> = {
  read: 'read: the hub\'s status, no push or pull',
  full: 'full: push and pull',
};

/** Every character of a hostname no key name holds. */
const NOT_IN_KEY_NAME = /[^a-z0-9._-]/gu;

/** What a key name can hold and not open with. */
const NOT_AN_OPENING = /^[._-]+/;

/** Every run of white space, control and invisible format characters. */
const NOT_SHOWN = /[\s\p{C}]+/gu;

/** What {@link createAskedKey} asks about, and how a key is made. */
export interface AskedKeyOptions {
  /** What the person may grant, as the hub lists it. */
  readonly projects: readonly HubGrantableProject[];
  /** The machine's hostname, which the key's name starts as. */
  readonly hostname: string;
  /** Asks the hub for a key; called again with another name while it answers `name-taken`. */
  readonly create: (name: string, picks: readonly HubKeyPick[]) => Promise<HubCreateKeyResult>;
}

/**
 * How {@link createAskedKey} ended: with what `create` answered other than
 * `name-taken`, or with no key made. `nothing-to-grant` is a hub that
 * lists no project for the person, and then nothing is asked.
 */
export type AskedKeyResult =
  | Exclude<HubCreateKeyResult, { readonly outcome: 'name-taken' }>
  | { readonly outcome: 'nothing-to-grant' }
  | { readonly outcome: 'declined' }
  | { readonly outcome: 'unanswered'; readonly question: Question };

/** `text` from the hub as one line a terminal may get. */
function shown(text: string): string {
  return text.replace(NOT_SHOWN, ' ').trim();
}

/** A project as a person reads it: its name and the start of its id, which tells two of one name apart. */
function labelOf({ project, name }: HubGrantableProject): string {
  const id = shown(project).slice(0, SHOWN_ID);
  const named = shown(name);
  return named === '' || named === id
    ? id
    : `${named} (${id})`;
}

/**
 * The key name a machine called `hostname` starts with: the hostname
 * lowered, each character no {@link KEY_NAME} holds turned to `-`, what
 * a name cannot open with taken off, and cut to the longest a hub takes.
 * Empty when that leaves nothing, so the person types one.
 *
 * @example
 * keyNameOf('Ada\'s MacBook.local'); // 'ada-s-macbook.local'
 */
export function keyNameOf(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(NOT_IN_KEY_NAME, '-')
    .replace(NOT_AN_OPENING, '')
    .slice(0, MAX_KEY_NAME);
}

/** The projects of `projects` a login may pick, in the hub's order. */
export function pickableProjects(projects: readonly HubGrantableProject[]): readonly HubGrantableProject[] {
  return projects.filter(({ project }) => project !== EVERY_PROJECT);
}

/** The id of the question for the level on `project`. */
export function levelQuestionId(project: string): string {
  return `hub.login.level.${project}`;
}

/** Whether the answers pick `project`. */
function isPicked(answers: Answers, project: string): boolean {
  const picked = answers[PROJECTS_QUESTION_ID];
  return Array.isArray(picked) && picked.includes(project);
}

/** The levels up to `highest`, the highest first. */
function levelsUpTo(highest: HubKeyLevel): readonly HubKeyLevel[] {
  return HUB_KEY_LEVELS.slice(0, HUB_KEY_LEVELS.indexOf(highest) + 1).reverse();
}

/** The question for the projects. */
function projectsQuestion(projects: readonly HubGrantableProject[]): Question {
  return {
    id: PROJECTS_QUESTION_ID,
    kind: 'multi-select',
    text: line('Which projects may this machine\'s key open?'),
    choices: projects.map((project): Choice => ({ value: project.project, label: labelOf(project) })),
    validate: (value) => (Array.isArray(value) && value.length > 0
      ? null
      : NO_PROJECT_TEXT),
  };
}

/** The question for the level on one project, asked when it is picked. */
function levelQuestion(granted: HubGrantableProject): Question {
  const levels = levelsUpTo(granted.level);
  return {
    id: levelQuestionId(granted.project),
    kind: 'select',
    text: line(`What may the key do on ${labelOf(granted)}?`),
    choices: levels.map((level): Choice => ({ value: level, label: LEVEL_LABELS[level] })),
    // The highest the person may give, so `full` wherever they may give it.
    initial: granted.level,
    dependsOn: [{ on: PROJECTS_QUESTION_ID, onChange: 'keep' }],
    when: (answers) => isPicked(answers, granted.project),
  };
}

/** The question for the key's name, opening on `initial` and refusing each name of `taken`. */
function nameQuestion(text: Line, initial: string, taken: readonly string[]): Question {
  return {
    id: NAME_QUESTION_ID,
    kind: 'text',
    text,
    initial,
    validate: (value) => {
      if (typeof value !== 'string' || !KEY_NAME.test(value)) return INVALID_NAME_TEXT;
      return taken.includes(value)
        ? TAKEN_NAME_TEXT
        : null;
    },
  };
}

/**
 * The questions a login asks once, in their order; see the module note.
 *
 * @param projects - What the person may grant, as the hub lists it.
 * @param hostname - The machine's hostname.
 */
export function loginQuestionnaire(projects: readonly HubGrantableProject[], hostname: string): Questionnaire {
  const pickable = pickableProjects(projects);
  return {
    questions: [
      projectsQuestion(pickable),
      ...pickable.map(levelQuestion),
      nameQuestion(line('Name of the key:'), keyNameOf(hostname), []),
    ],
  };
}

/** The name `answers` hold; the empty string, which no hub takes, when they hold none. */
function nameIn(answers: Answers): string {
  const name = answers[NAME_QUESTION_ID];
  return typeof name === 'string'
    ? name
    : '';
}

/** The picks `answers` hold, in the hub's order. */
function picksIn(answers: Answers, projects: readonly HubGrantableProject[]): readonly HubKeyPick[] {
  return projects.flatMap(({ project }) => {
    const level = HUB_KEY_LEVELS.find((known) => known === answers[levelQuestionId(project)]);
    return isPicked(answers, project) && level !== undefined
      ? [{ project, level }]
      : [];
  });
}

/**
 * Asks the login's questions and makes the key they describe, asking for
 * another name while the hub finds the one given taken.
 *
 * @param asker - Whatever asks a person, `activeAsker()` in the command.
 * @param options - The projects, the hostname and how a key is made.
 * @returns How it ended. After `declined`, `unanswered` and `nothing-to-grant` no key was made.
 *
 * @example
 * const made = await createAskedKey(activeAsker(), {
 *   projects,
 *   hostname: hostname(),
 *   create: (name, picks) => client.createKey(signIn, name, picks),
 * });
 */
export async function createAskedKey(asker: Asker, { projects, hostname, create }: AskedKeyOptions): Promise<AskedKeyResult> {
  const pickable = pickableProjects(projects);
  if (pickable.length === 0) return { outcome: 'nothing-to-grant' };

  const asked = await askThrough(asker, loginQuestionnaire(pickable, hostname));
  if (asked.outcome !== 'answered') return asked;
  const picks = picksIn(asked.answers, pickable);

  let name = nameIn(asked.answers);
  let taken: readonly string[] = [];
  for (;;) {
    const made = await create(name, picks);
    if (made.outcome !== 'name-taken') return made;
    taken = [...taken, name];
    const text = line(`The name ${name} is taken on this hub. Another name for the key:`);
    const again = await askThrough(asker, { questions: [nameQuestion(text, name, taken)] });
    if (again.outcome !== 'answered') return again;
    name = nameIn(again.answers);
  }
}

/**
 * The arguments of `rafa-hub keys` (`cli-keys-args.ts`): the `--project`
 * flags each subcommand refuses, the argument lists that name no command,
 * and what each command reads. `cli-keys.test.ts` covers what is then sent.
 */
import { describe, expect, it } from 'bun:test';

import { KEYS_SUBCOMMANDS, KEYS_USAGE, keysCommandOf } from './cli-keys-args.js';

const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const PASTED = 'rafa_PastedKeyValue0000000000000000000000000';

const FORM = '--project=<id>:<level>, the level read or full';
const SEE = 'run rafa-hub keys projects for the projects you may grant';

describe('keysCommandOf, refusing a --project', () => {
  it.each([
    ['no pick on create', ['create', 'ci'], `a key is created with at least one ${FORM}; ${SEE}`],
    ['no pick on grant', ['grant', 'ci'], `grant takes one ${FORM}; ${SEE}`],
    ['no project on revoke', ['revoke', 'ci'], 'revoke takes one --project=<id>; rafa-hub keys list shows those a key holds'],
    ['an unknown level', ['create', 'ci', `--project=${FIRST}:write`], `project ${FIRST} has an unknown level; write it as ${FORM}`],
    ['a level in capitals', ['grant', 'ci', '--project=default:FULL'], `project default has an unknown level; write it as ${FORM}`],
    ['a pick with no level', ['create', 'ci', `--project=${FIRST}`], `project ${FIRST} has no level; write it as ${FORM}`],
    ['a pick with an empty level', ['grant', 'ci', `--project=${FIRST}:`], `project ${FIRST} has no level; write it as ${FORM}`],
    ['a wrong pick after a good one', ['create', 'ci', `--project=${FIRST}:read`, `--project=${SECOND}`], `project ${SECOND} has no level; write it as ${FORM}`],
    ['two picks on grant', ['grant', 'ci', `--project=${FIRST}:read`, `--project=${SECOND}:read`], `grant takes one ${FORM}; ${SEE}`],
    ['two projects on revoke', ['revoke', 'ci', `--project=${FIRST}`, `--project=${SECOND}`], 'revoke takes one --project=<id>; rafa-hub keys list shows those a key holds'],
    ['a level on revoke', ['revoke', 'ci', `--project=${FIRST}:full`], 'revoke takes no level; write the project as --project=<id>'],
    ['--project on list', ['list', `--project=${FIRST}:full`], 'list takes no --project'],
    ['--project on projects', ['projects', `--project=${FIRST}`], 'projects takes no --project'],
    ['--project on pause', ['pause', 'ci', `--project=${FIRST}`], 'pause takes no --project'],
    ['--project on delete', ['delete', 'ci', `--project=${FIRST}`], 'delete takes no --project'],
    ['a project given twice', ['create', 'ci', `--project=${FIRST}:read`, `--project=${SECOND}:read`, `--project=${FIRST}:full`], `project ${FIRST} is given twice; give each project once`],
    ['a pick with no project', ['create', 'ci', '--project=:full'], `a --project names no project's id; ${SEE}`],
    ['a project\'s name for its id', ['grant', 'ci', '--project=open-tomato/rafa:full'], `a --project names no project's id; ${SEE}`],
    ['a path for an id on revoke', ['revoke', 'ci', '--project=..'], 'a --project names no project\'s id; rafa-hub keys list shows those a key holds'],
  ] as const)('refuses %s', (_why, args, refused) => {
    expect(keysCommandOf(args)).toEqual({ subcommand: args[0], refused });
  });

  it.each([
    ['create', `--project=${PASTED}`],
    ['create', `--project=${PASTED}:full`],
    ['grant', `--project=default:${PASTED}`],
    ['revoke', `--project=${PASTED}`],
    ['revoke', `--project=default:${PASTED}`],
  ] as const)('never repeats a key pasted into %s %s', (subcommand, flag) => {
    const read = keysCommandOf([subcommand, 'ci', flag]);
    expect(read).toHaveProperty('refused');
    expect(JSON.stringify(read)).not.toContain(PASTED);
  });
});

describe('keysCommandOf', () => {
  it.each([
    [[]],
    [['show']],
    [['list', 'ci']],
    [['projects', 'ci']],
    [['create']],
    [['grant', `--project=${FIRST}:full`]],
    [['create', 'ci', 'laptop', `--project=${FIRST}:full`]],
    [['create', 'ci', '--project']],
    [['pause', 'ci', '--hub']],
    [['pause', 'ci', '--hub=']],
    [['pause', 'ci', '--url=https://hub.example.org']],
    [['list', '--hub=https://a.example.org', '--hub=https://b.example.org']],
  ] as const)('reads no command in %p', (args) => {
    expect(keysCommandOf(args)).toBeNull();
  });

  it.each([
    [['list'], { subcommand: 'list', hub: null }],
    [['projects', '--hub=http://127.0.0.1:7373'], { subcommand: 'projects', hub: 'http://127.0.0.1:7373' }],
    [['create', 'ci', '--project=default:full'], { subcommand: 'create', name: 'ci', picks: [{ project: 'default', level: 'full' }], hub: null }],
    [
      [`--project=${SECOND}:read`, 'create', '--hub=https://hub.example.org', 'ci', `--project=${FIRST}:full`],
      { subcommand: 'create', name: 'ci', picks: [{ project: SECOND, level: 'read' }, { project: FIRST, level: 'full' }], hub: 'https://hub.example.org' },
    ],
    [['grant', 'ci', `--project=${FIRST}:read`], { subcommand: 'grant', name: 'ci', pick: { project: FIRST, level: 'read' }, hub: null }],
    [['revoke', 'ci', `--project=${FIRST}`], { subcommand: 'revoke', name: 'ci', project: FIRST, hub: null }],
    [['revoke', 'ci', '--project=*'], { subcommand: 'revoke', name: 'ci', project: '*', hub: null }],
    [['pause', 'ci', '--hub=https://hub.example.org'], { subcommand: 'pause', name: 'ci', hub: 'https://hub.example.org' }],
    [['--hub=http://127.0.0.1:7373', 'delete', 'projects'], { subcommand: 'delete', name: 'projects', hub: 'http://127.0.0.1:7373' }],
  ] as const)('reads %p', (args, command) => {
    expect(keysCommandOf(args) as unknown).toEqual(command);
  });
});

describe('KEYS_USAGE', () => {
  it('names every subcommand', () => {
    for (const subcommand of KEYS_SUBCOMMANDS) expect(KEYS_USAGE).toMatch(new RegExp(`[<| ]${subcommand}\\b`));
  });
});

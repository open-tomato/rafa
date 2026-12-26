/**
 * Tests for `rafa module list` (`list.ts`).
 *
 * Each case plants a project of its own under a temporary directory of
 * this file's own, beside an empty home, and modules as real directories
 * there. The invocation runs as `src/rafa.ts` runs it: the modules loaded
 * for the project first (`packages/rafa/src/modules/load.ts`), then dispatched over the
 * core registry with their command entries and warnings, so `mounted` is
 * read off the registry the dispatcher really mounted. The manifests are
 * held to rafa 0.1.0 through the manifest seams, handed to the loader and
 * to the command alike. The seams also hold a registration of the running
 * rafa's entries that does nothing, since the real one would last for
 * every file bun runs after this one.
 */
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { ModuleLoadSeams } from '@open-tomato/rafa/modules/load';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { PORT_VERSIONS } from '@open-tomato/rafa/core/adapters';
import { loadInvocationModules } from '@open-tomato/rafa/modules/load';

import { dispatch } from '../../cli/dispatch.js';
import { eventsOf, plantProject } from '../../tests/cli-capture.js';
import { CORE_COMMANDS, CORE_SUBJECTS } from '../index.js';

import { createModuleListCommand, renderModuleList } from './list.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-module-list-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The seams every load runs with. */
const SEAMS: ModuleLoadSeams = { manifest: { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS }, registerEntries: () => {} };

/** A command entry exporting one working command. */
const COMMANDS_SOURCE = [
  'export default [{',
  '  name: "demo hello", subject: "demo", action: "hello", summary: "say hello", description: "Says hello.",',
  '  args: [], flags: [], outputs: ["text"], needsProject: false,',
  '  examples: [{ cmd: "rafa module exec demo hello", note: "says hello" }],',
  '  run: async (context) => { context.output.info("hello from demo"); },',
  '}];',
  '',
].join('\n');

/** Writes a module directory providing a `demo` tracker and `commandsSource` as its command entry. */
function plantModule(name: string, commandsSource: string = COMMANDS_SOURCE): string {
  return plantModuleAt(mkdtempSync(join(tempBase, 'module-')), name, { commandsSource });
}

/** Writes a module named `name` into `dir`, which it creates, its manifest asking for the rafa versions `range` takes. */
function plantModuleAt(
  dir: string,
  name: string,
  { commandsSource = COMMANDS_SOURCE, range = '>=0.1 <1' }: { readonly commandsSource?: string; readonly range?: string } = {},
): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name,
    version: '0.3.0',
    rafa: {
      manifestVersion: 1,
      types: ['tracker', 'commands'],
      provides: { tracker: { kind: name, entry: './tracker.ts' }, commands: { entry: './commands.ts' } },
      requires: { rafa: range, ports: { tracker: 1 } },
    },
  }));
  writeFileSync(join(dir, 'tracker.ts'), 'export default () => ({});\n');
  writeFileSync(join(dir, 'commands.ts'), commandsSource);
  return dir;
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

/** A project holding `configText`, in a folder of its own, beside an empty home. */
function plantScratchProject(configText: string) {
  const project = plantProject(mkdtempSync(join(tempBase, 'project-')), configText);
  mkdirSync(project.home, { recursive: true });
  return project;
}

/** Dispatches `rafa <words>` from a project holding `configText`. */
async function run(configText: string, words: readonly string[]) {
  return runIn(plantScratchProject(configText), words);
}

/** Dispatches `rafa <words>` from `project`, loading its modules first as `src/rafa.ts` does. */
async function runIn(project: ReturnType<typeof plantScratchProject>, words: readonly string[]) {
  const loaded = await loadInvocationModules({ cwd: project.root, home: project.home }, SEAMS);
  const commands = CORE_COMMANDS.map((command) => command.subject === 'module' && command.action === 'list'
    ? createModuleListCommand(SEAMS)
    : command);
  const stdout = memoryStream();
  const stderr = memoryStream();
  const { exitCode } = await dispatch(words, {
    registry: createCommandRegistry({ subjects: CORE_SUBJECTS, commands }),
    modules: loaded.commands,
    warnings: loaded.warnings,
    env: {},
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => new Date('2026-09-15T12:00:00.000Z'),
    cwd: project.root,
    home: project.home,
  });
  return { exitCode, stdout: stdout.text(), stderr: stderr.text() };
}

describe('rafa module list', () => {
  it('says no module is configured when modules: is empty', async () => {
    const result = await run('version: 1\n', ['module', 'list']);

    expect(result).toEqual({ exitCode: 0, stdout: 'No modules configured.\n', stderr: '' });
  });

  it('lists a loaded module with its adapter and mounted commands, a disabled one and a refused github source', async () => {
    const demo = plantModule('demo');
    const other = plantModule('other');
    const config = [
      'version: 1',
      'modules:',
      `  - path: ${demo}`,
      `  - path: ${other}`,
      '  - github: "someone/rafa-obsidian"',
      'allowList: [demo]',
      '',
    ].join('\n');

    const result = await run(config, ['module', 'list']);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe([
      'Modules:',
      `  demo 0.3.0: loaded, enabled; types tracker, commands; from path ${demo}`,
      '    adapter: tracker/demo',
      `    commands: ${join(demo, 'commands.ts')} (mounted)`,
      `  other 0.3.0: disabled, disabled; types tracker, commands; from path ${other}`,
      '  someone/rafa-obsidian (no version): disabled, disabled; types no types read; from github someone/rafa-obsidian',
      '    problem: github source "someone/rafa-obsidian" is refused: phase 1 loads path sources alone, and installing a package or a repository is phase 7\'s',
      '',
    ].join('\n'));
  });

  it('gives the modules as the result data in json mode, each with mounted', async () => {
    const demo = plantModule('demo');

    const result = await run(`version: 1\nmodules:\n  - path: ${demo}\nallowList: [demo]\n`, ['module', 'list', '--output=json']);

    expect(result.exitCode).toBe(0);
    const events = eventsOf(result.stdout);
    expect(events.map((event) => event.type)).toEqual(['start', 'result']);
    expect(events[1]).toEqual({
      type: 'result',
      ok: true,
      data: {
        modules: [{
          at: 'modules[0]',
          source: { kind: 'path', location: demo, ref: null },
          name: 'demo',
          version: '0.3.0',
          directory: demo,
          types: ['tracker', 'commands'],
          enabled: true,
          state: 'loaded',
          adapters: ['tracker/demo'],
          commands: join(demo, 'commands.ts'),
          problems: [],
          mounted: true,
        }],
      },
      ts: '2026-09-15T12:00:00.000Z',
    });
  });

  it('reads a loaded module whose command entry the dispatcher skipped as not mounted, the warning naming the file', async () => {
    const broken = plantModule('broken', COMMANDS_SOURCE.replace('}];', '}'));
    const control = plantModule('control');
    const config = `version: 1\nmodules:\n  - path: ${broken}\n  - path: ${control}\nallowList: [broken, control]\n`;

    const result = await run(config, ['module', 'list']);

    expect(result.exitCode).toBe(0);
    const lines = result.stdout.split('\n');
    expect(lines[0]).toStartWith(`warn: module "broken": skipped "${join(broken, 'commands.ts')}": import failed: `);
    expect(lines).toContain(`    commands: ${join(broken, 'commands.ts')} (not mounted)`);
    expect(lines).toContain(`    commands: ${join(control, 'commands.ts')} (mounted)`);
  });

  it('refuses an argument, and a config that cannot be used, with exit code 1', async () => {
    const argument = await run('version: 1\n', ['module', 'list', 'demo']);
    const config = await run('version: 1\nallowList: 3\n', ['module', 'list']);

    expect(argument.exitCode).toBe(1);
    expect(argument.stderr).toBe('❌ Expected no argument, got 1: demo\nUsage: rafa module list\n');
    expect(config.exitCode).toBe(1);
    expect(config.stdout).toBe('');
    expect(config.stderr).toStartWith('❌ rafa module list: the config cannot be used:\n  ');
  });
});

describe('rafa module list with an npm source', () => {
  const NAME = '@rafa-fixture/npm-demo';
  const refusedRow = `  ${NAME} (no version): refused, enabled; types no types read; from npm ${NAME}`;

  /** A config giving `name` as an `npm` source and naming it on `allowList:`. */
  function configOf(name: string = NAME): string {
    return `version: 1\nmodules:\n  - npm: "${name}"\nallowList: ["${name}"]\n`;
  }

  /** What `rafa module list` writes in `project`: the warnings ahead of the list, and the list's own lines. */
  async function listIn(project: ReturnType<typeof plantScratchProject>) {
    const { exitCode, stdout, stderr } = await runIn(project, ['module', 'list']);
    const lines = stdout.split('\n').slice(0, -1);
    const start = lines.indexOf('Modules:');
    return { exitCode, stderr, warnings: lines.slice(0, start), rows: lines.slice(start + 1) };
  }

  /** The reading of a refused module: its warning, its row and its problem. */
  function refusal(row: string, problem: string, name: string = NAME) {
    return { exitCode: 0, stderr: '', warnings: [`warn: module "${name}": ${problem}`], rows: [row, `    problem: ${problem}`] };
  }

  it('lists the package the project installed as loaded, with its adapter and mounted commands', async () => {
    const project = plantScratchProject(configOf());
    const directory = plantModuleAt(join(project.root, 'node_modules', NAME), NAME);

    expect(await listIn(project)).toEqual({
      exitCode: 0,
      stderr: '',
      warnings: [],
      rows: [
        `  ${NAME} 0.3.0: loaded, enabled; types tracker, commands; from npm ${NAME}`,
        `    adapter: tracker/${NAME}`,
        `    commands: ${join(directory, 'commands.ts')} (mounted)`,
      ],
    });
  });

  it.each(['../x', '/etc/x'])('says %p is no package name', async (name) => {
    expect(await listIn(plantScratchProject(configOf(name)))).toEqual(refusal(
      `  ${name} (no version): refused, enabled; types no types read; from npm ${name}`,
      `npm source "${name}" is refused: it is not a valid npm package name`,
      name,
    ));
  });

  it('says the package is not installed in the project', async () => {
    const project = plantScratchProject(configOf());

    expect(await listIn(project)).toEqual(refusal(
      refusedRow,
      `npm source "${NAME}" is refused: it is not installed in the project ${project.root}, and rafa installs no module itself`,
    ));
  });

  it('names the path of a package found outside the project', async () => {
    const project = plantScratchProject(configOf());
    const above = plantModuleAt(join(dirname(project.root), 'node_modules', NAME), NAME);

    expect(await listIn(project)).toEqual(refusal(
      refusedRow,
      `npm source "${NAME}" is refused: it was found at ${above}, outside the project ${project.root}`,
    ));
  });

  it('says the user scope gave it, though the project installed the package', async () => {
    const project = plantScratchProject('version: 1\n');
    plantModuleAt(join(project.root, 'node_modules', NAME), NAME);
    mkdirSync(join(project.home, '.rafa'), { recursive: true });
    writeFileSync(join(project.home, '.rafa', 'config.yaml'), configOf());

    expect(await listIn(project)).toEqual(refusal(
      refusedRow,
      `npm source "${NAME}" is refused: the user scope's config gives it, and only a project's own config can name a module installed in that project`,
    ));
  });

  it('names both names when the package.json holds another', async () => {
    const project = plantScratchProject(configOf());
    const directory = plantModuleAt(join(project.root, 'node_modules', NAME), 'other');

    expect(await listIn(project)).toEqual(refusal(
      `  ${NAME} 0.3.0: refused, enabled; types tracker, commands; from npm ${NAME}`,
      `${join(directory, 'package.json')}: name is "other", expected "${NAME}", the name the npm source gives`,
    ));
  });

  it('names the range and the running version when requires.rafa is not met', async () => {
    const project = plantScratchProject(configOf());
    const directory = plantModuleAt(join(project.root, 'node_modules', NAME), NAME, { range: '>=0.2 <1' });

    expect(await listIn(project)).toEqual(refusal(
      `  ${NAME} 0.3.0: refused, enabled; types no types read; from npm ${NAME}`,
      `${join(directory, 'package.json')}: rafa.requires.rafa is ">=0.2 <1", which the running rafa 0.1.0 does not satisfy`,
    ));
  });
});

describe('renderModuleList', () => {
  it('names a github source with its ref, and a module with no name by where the config gives it', () => {
    const lines = renderModuleList({
      modules: [{
        at: 'modules[2]',
        source: { kind: 'github', location: 'someone/rafa-obsidian', ref: 'v0.3.0' },
        name: null,
        version: null,
        directory: null,
        types: [],
        enabled: false,
        state: 'disabled',
        adapters: [],
        commands: null,
        problems: [],
        mounted: false,
      }],
    });

    expect(lines).toEqual(['Modules:', '  modules[2] (no version): disabled, disabled; types no types read; from github someone/rafa-obsidian@v0.3.0']);
  });
});

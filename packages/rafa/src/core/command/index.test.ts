/**
 * Tests for the `index.ts` barrel: it exports every name `ask.ts`,
 * `command.ts`, `confirm.ts`, `define.ts`, `global-flags.ts`, `lazy.ts`,
 * `registry-types.ts`, `running.ts`, `shared-flags.ts`, `spends.ts`,
 * `types.ts` and `version.ts` export, each once, as the same binding,
 * and no other name.
 *
 * The barrel spells its names, so a name added to one of the twelve files
 * and not to the barrel is a name no file outside `packages/rafa/src/core/` can import.
 * Nothing here is spelled a second time: both sides are read off the
 * modules, the runtime names off their namespaces and the type names
 * with the TypeScript checker, as `packages/rafa/src/core/config/sections.test.ts`
 * reads its barrel.
 *
 * The twelve files hold no name in common, which the second case holds on
 * its own: were one name on two files, the barrel could export one of
 * the two bindings only, and the joined list below would hide which.
 *
 * Nineteen names are held by name, so a reading that came back empty, or
 * one that saw runtime names alone, fails rather than agreeing with
 * itself: `Asker`, a type of `ask.ts`, and `askThrough`, a function of
 * it; `RafaCommand`, a type of `command.ts`; `Prompter`, a type of
 * `confirm.ts`; `CommandDefinition`, a type of `define.ts`, and
 * `defineCommand`, a function of it; `GlobalFlag`, a type of `global-flags.ts`, and
 * `GLOBAL_FLAGS`, a value of it; `CommandDeclaration`, a type of `lazy.ts`, and
 * `lazyCommand`, a function of it; `CommandRegistry`, a type of `registry-types.ts`, which
 * exports no runtime name; `RunningCommand`, a type of `running.ts`, and
 * `runningCommand`, a function of it; `HINT_FLAG_SPEC`, a value of
 * `shared-flags.ts`, which exports no type; `CommandSpend`, a type of
 * `spends.ts`, and `spendsMark`, a function of it; `CliContext`, a type
 * of `types.ts`, which exports no runtime name; `versionLine`, a
 * function of `version.ts`, which exports no type; and `CommandExit`,
 * the class every command refuses with.
 */
import { resolve } from 'node:path';

import { beforeAll, describe, expect, it } from 'bun:test';
import ts from 'typescript';

import * as ask from './ask.js';
import * as command from './command.js';
import * as confirm from './confirm.js';
import * as define from './define.js';
import * as globalFlags from './global-flags.js';
import * as lazy from './lazy.js';
import * as registryTypes from './registry-types.js';
import * as running from './running.js';
import * as sharedFlags from './shared-flags.js';
import * as spends from './spends.js';
import * as types from './types.js';
import * as version from './version.js';

import * as barrel from './index.js';

const ROOT = resolve(import.meta.dir, '../../../../..');

const BARREL = 'packages/rafa/src/core/command/index.ts';
const ASK = 'packages/rafa/src/core/command/ask.ts';
const COMMAND = 'packages/rafa/src/core/command/command.ts';
const CONFIRM = 'packages/rafa/src/core/command/confirm.ts';
const DEFINE = 'packages/rafa/src/core/command/define.ts';
const GLOBAL_FLAGS = 'packages/rafa/src/core/command/global-flags.ts';
const LAZY = 'packages/rafa/src/core/command/lazy.ts';
const REGISTRY_TYPES = 'packages/rafa/src/core/command/registry-types.ts';
const RUNNING = 'packages/rafa/src/core/command/running.ts';
const SHARED_FLAGS = 'packages/rafa/src/core/command/shared-flags.ts';
const SPENDS = 'packages/rafa/src/core/command/spends.ts';
const TYPES = 'packages/rafa/src/core/command/types.ts';
const VERSION = 'packages/rafa/src/core/command/version.ts';

/** Every path a case reads the export names of, in the order the cases first name them. */
const EXPORT_PATHS: readonly string[] = [ASK, COMMAND, CONFIRM, DEFINE, GLOBAL_FLAGS, LAZY, REGISTRY_TYPES, RUNNING, SHARED_FLAGS, SPENDS, TYPES, VERSION, BARREL];

/**
 * Every export name of each file, types included, sorted. Runs once,
 * from the `beforeAll`, over {@link EXPORT_PATHS}, so no case pays for
 * the compile inside its own timeout.
 *
 * @param paths - Repository-relative paths of the modules to read.
 * @returns The names by path.
 * @throws When `tsconfig.json` does not parse or a path is no module.
 */
function readExportNames(paths: readonly string[]): Record<string, string[]> {
  const files = paths.map((path) => resolve(ROOT, path));
  const parsed = ts.getParsedCommandLineOfConfigFile(
    resolve(ROOT, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error('tsconfig.json did not parse');
  const program = ts.createProgram(files, parsed.options);
  const checker = program.getTypeChecker();
  const names: Record<string, string[]> = {};
  for (const [index, file] of files.entries()) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile === undefined) throw new Error(`not in program: ${file}`);
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol === undefined) throw new Error(`not a module: ${file}`);
    names[paths[index] ?? file] = checker
      .getExportsOfModule(moduleSymbol)
      .map((symbol) => symbol.name)
      .sort();
  }
  return names;
}

let exportNames: Record<string, string[]> | null = null;

/**
 * The export names by path, once `beforeAll` has read them.
 *
 * @returns The names by path of every file in {@link EXPORT_PATHS}.
 * @throws When the `beforeAll` never ran.
 */
function storedExportNames(): Record<string, string[]> {
  if (exportNames === null) throw new Error('the export names were never read');
  return exportNames;
}

/**
 * The names more than one of the lists holds, sorted.
 *
 * @param lists - The lists to compare.
 * @returns Each name found in two lists or more, once.
 */
function onTwo(lists: readonly (readonly string[])[]): string[] {
  const all = lists.flat();
  return [...new Set(all.filter((name, index) => all.indexOf(name) !== index))].sort();
}

/** The runtime bindings of the twelve files; the second case holds that no name is lost to the spread. */
const BEHIND: Readonly<Record<string, unknown>> = {
  ...ask,
  ...command,
  ...confirm,
  ...define,
  ...globalFlags,
  ...lazy,
  ...registryTypes,
  ...running,
  ...sharedFlags,
  ...spends,
  ...types,
  ...version,
};

describe('the command barrel', () => {
  beforeAll(() => {
    exportNames = readExportNames(EXPORT_PATHS);
  }, 30_000);

  it('exports the runtime names of the twelve files, each once, and no other', () => {
    const expected = [
      ...Object.keys(ask),
      ...Object.keys(command),
      ...Object.keys(confirm),
      ...Object.keys(define),
      ...Object.keys(globalFlags),
      ...Object.keys(lazy),
      ...Object.keys(registryTypes),
      ...Object.keys(running),
      ...Object.keys(sharedFlags),
      ...Object.keys(spends),
      ...Object.keys(types),
      ...Object.keys(version),
    ].sort();

    expect(Object.keys(ask)).toEqual([
      'activeAsker',
      'askThrough',
      'defineQuestionnaire',
      'effectsOfChange',
      'linePromptAsker',
      'runWithAsker',
    ]);
    expect(Object.keys(command)).toContain('CommandExit');
    expect(Object.keys(confirm)).toContain('createLinePrompter');
    expect(Object.keys(define)).toEqual(['defineCommand']);
    expect(Object.keys(globalFlags)).toEqual(['GLOBAL_FLAGS']);
    expect(Object.keys(lazy)).toEqual(['lazyCommand']);
    expect(Object.keys(registryTypes)).toEqual([]);
    expect(Object.keys(running)).toContain('runningCommand');
    expect(Object.keys(sharedFlags)).toContain('HINT_FLAG_SPEC');
    expect(Object.keys(spends)).toContain('spendsMark');
    expect(Object.keys(types)).toEqual([]);
    expect(Object.keys(version)).toContain('versionLine');
    expect(Object.keys(barrel).sort()).toEqual(expected);
  });

  it('reads twelve files that hold no name in common, type or runtime', () => {
    const names = storedExportNames();

    expect(names[ASK]?.length).toBeGreaterThan(0);
    expect(names[COMMAND]?.length).toBeGreaterThan(0);
    expect(names[CONFIRM]?.length).toBeGreaterThan(0);
    expect(names[DEFINE]?.length).toBeGreaterThan(0);
    expect(names[GLOBAL_FLAGS]?.length).toBeGreaterThan(0);
    expect(names[LAZY]?.length).toBeGreaterThan(0);
    expect(names[REGISTRY_TYPES]?.length).toBeGreaterThan(0);
    expect(names[RUNNING]?.length).toBeGreaterThan(0);
    expect(names[SHARED_FLAGS]?.length).toBeGreaterThan(0);
    expect(names[SPENDS]?.length).toBeGreaterThan(0);
    expect(names[TYPES]?.length).toBeGreaterThan(0);
    expect(names[VERSION]?.length).toBeGreaterThan(0);
    expect(onTwo([['a', 'b'], ['b', 'c'], ['c']])).toEqual(['b', 'c']);
    expect(onTwo([
      names[ASK] ?? [],
      names[COMMAND] ?? [],
      names[CONFIRM] ?? [],
      names[DEFINE] ?? [],
      names[GLOBAL_FLAGS] ?? [],
      names[LAZY] ?? [],
      names[REGISTRY_TYPES] ?? [],
      names[RUNNING] ?? [],
      names[SHARED_FLAGS] ?? [],
      names[SPENDS] ?? [],
      names[TYPES] ?? [],
      names[VERSION] ?? [],
    ])).toEqual([]);
  });

  it('exports each runtime name as the binding its file declares', () => {
    const exported: Readonly<Record<string, unknown>> = barrel;

    expect(Object.keys(BEHIND).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(BEHIND)) {
      expect([name, exported[name] === value]).toEqual([name, true]);
    }
  });

  it('exports the type names of the twelve files with the runtime ones, each once, and no other', () => {
    const names = storedExportNames();
    const expected = [
      ...(names[ASK] ?? []),
      ...(names[COMMAND] ?? []),
      ...(names[CONFIRM] ?? []),
      ...(names[DEFINE] ?? []),
      ...(names[GLOBAL_FLAGS] ?? []),
      ...(names[LAZY] ?? []),
      ...(names[REGISTRY_TYPES] ?? []),
      ...(names[RUNNING] ?? []),
      ...(names[SHARED_FLAGS] ?? []),
      ...(names[SPENDS] ?? []),
      ...(names[TYPES] ?? []),
      ...(names[VERSION] ?? []),
    ].sort();

    expect(names[ASK]).toContain('Asker');
    expect(names[COMMAND]).toContain('RafaCommand');
    expect(names[CONFIRM]).toContain('Prompter');
    expect(names[DEFINE]).toEqual(['Answer', 'CommandDefinition', 'ReportView', 'defineCommand']);
    expect(names[GLOBAL_FLAGS]).toEqual(['GLOBAL_FLAGS', 'GlobalFlag']);
    expect(names[LAZY]).toContain('CommandDeclaration');
    expect(names[REGISTRY_TYPES]).toContain('CommandRegistry');
    expect(names[RUNNING]).toContain('RunningCommand');
    expect(names[SHARED_FLAGS]).toContain('HINT_FLAG_SPEC');
    expect(names[SPENDS]).toContain('CommandSpend');
    expect(names[TYPES]).toContain('CliContext');
    expect(names[VERSION]).toContain('versionLine');
    expect(Object.keys(ask)).not.toContain('Asker');
    expect(Object.keys(command)).not.toContain('RafaCommand');
    expect(Object.keys(confirm)).not.toContain('Prompter');
    expect(Object.keys(define)).not.toContain('CommandDefinition');
    expect(Object.keys(globalFlags)).not.toContain('GlobalFlag');
    expect(Object.keys(lazy)).not.toContain('CommandDeclaration');
    expect(Object.keys(running)).not.toContain('RunningCommand');
    expect(Object.keys(spends)).not.toContain('CommandSpend');
    expect(names[BARREL]).toEqual(expected);
  });
});

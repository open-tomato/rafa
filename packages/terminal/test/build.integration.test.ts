/**
 * The folder `bun run build` publishes: it is built into a scratch folder and
 * copied to one with no `node_modules` in reach, and a program that draws a
 * live line runs from that copy.
 */
import type { PtyRun } from './pty.js';

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { BUNDLE_COMMAND, NOTICES_FILE, noticesText, packageDirsOf, reachedDeclarations, readNotice } from '../scripts/build.js';

import { STILL, expectLeft, expectStill } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(60_000);

const PACKAGE_DIR = resolve(import.meta.dir, '..');
const SIZE_LIMIT_BYTES = 600_000;

/** What React's own code says and nobody else's does. */
const REACT_MARK = 'Symbol.for("react.';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-build-test-')));
/** Where the package is built. */
const built = join(scratch, 'built');
/** Holds a copy of the built folder as `src/`, where the fixture beside it looks for the package. */
const elsewhere = join(scratch, 'elsewhere');
const copy = join(elsewhere, 'src');

function runBuild(out: string): { readonly code: number; readonly said: string } {
  // With the `NODE_ENV=test` of the runner, which a bundle must not depend on.
  const run = Bun.spawnSync([process.execPath, 'scripts/build.ts', '--out', out], {
    cwd: PACKAGE_DIR,
    env: { ...process.env, NODE_ENV: 'test' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: run.exitCode, said: `${run.stdout.toString()}${run.stderr.toString()}` };
}

/** The files of the copied folder, relative to it. */
function builtFiles(): string[] {
  return readdirSync(copy, { recursive: true, encoding: 'utf8' }).filter((file) => statSync(join(copy, file)).isFile());
}

function readBuilt(file: string): string {
  return readFileSync(join(copy, file), 'utf8');
}

/** A new folder in the scratch one, holding `files` by their names. */
function planted(name: string, files: Readonly<Record<string, string>>): string {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

beforeAll(() => {
  const { code, said } = runBuild(built);
  if (code !== 0) throw new Error(`the build exited ${code}: ${said}`);
  cpSync(built, copy, { recursive: true });
  for (const fixture of ['live-lines.ts', 'program.ts']) {
    cpSync(join(PACKAGE_DIR, 'test/fixtures', fixture), join(elsewhere, 'test/fixtures', fixture));
  }
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('a copy of the built folder', () => {
  /** Runs `file` of the copy. bun would fetch a package it does not find, but for `--no-install`. */
  function runElsewhere(file: string, ...args: readonly string[]): PtyRun {
    return runInPty([process.execPath, '--no-install', join(elsewhere, file), ...args], { env: STILL });
  }

  it('has no node_modules in reach, and a package it needed would be missed', async () => {
    const reach: string[] = [];
    for (let dir = elsewhere; dir !== dirname(dir); dir = dirname(dir)) {
      reach.push(join(dir, 'node_modules'));
    }
    writeFileSync(join(elsewhere, 'needs-ink.ts'), 'import { render } from \'ink\';\nrender(null);\n');

    await using run = runElsewhere('needs-ink.ts');

    expect(reach.filter((dir) => existsSync(dir))).toEqual([]);
    expect(await run.exited).toBe(1);
    expect(run.output()).toContain('Cannot find package \'ink\'');
  });

  it('draws live lines, and settles one', async () => {
    await using run = runElsewhere('test/fixtures/live-lines.ts', 'settle');

    await expectStill(run, ['Built first', 'Building second']);
  });

  it('settles what is still live when it closes, and ends', async () => {
    await using run = runElsewhere('test/fixtures/live-lines.ts', 'close');

    await expectLeft(run, 0, ['Building first', 'Building second']);
  });
});

describe('the built folder', () => {
  it('is under 0.6 MB', () => {
    const bytes = builtFiles().reduce((sum, file) => sum + statSync(join(copy, file)).size, 0);

    expect(bytes).toBeLessThan(SIZE_LIMIT_BYTES);
  });

  it('holds React in no chunk that is loaded with the entry', () => {
    const loaded = new Set(['index.js']);
    for (const file of loaded) {
      for (const [, chunk = ''] of readBuilt(file).matchAll(/(?:from|import)\s*"\.\/([^"]+)"/g)) loaded.add(chunk);
    }
    const withReact = builtFiles().filter((file) => file.endsWith('.js') && readBuilt(file).includes(REACT_MARK));

    // The entry shares code with the chunk that draws, so it has one of its own beside it.
    expect(loaded.size).toBeGreaterThan(1);
    expect(withReact).not.toEqual([]);
    expect(withReact.filter((file) => loaded.has(file))).toEqual([]);
  });

  it('names no folder of the machine it was built on', () => {
    const checkout = resolve(PACKAGE_DIR, '../..');

    expect(builtFiles().filter((file) => [checkout, scratch].some((dir) => readBuilt(file).includes(dir)))).toEqual([]);
  });

  it('declares the interface with neither React nor Ink', () => {
    const declarations = builtFiles().filter((file) => file.endsWith('.d.ts'));

    expect(declarations.sort()).toEqual(reachedDeclarations(copy).sort());
    expect(readBuilt('types.d.ts')).toContain('export interface Renderer {');
    // Ink as a name: `kind: 'ink'` is a word of the interface.
    expect(declarations.filter((file) => /\bReact|\bInk\b|\bJSX\b|['"]react/.test(readBuilt(file)))).toEqual([]);
  });

  it('holds what the manifest exports, and the manifest publishes it with the notices', () => {
    const { exports, files } = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as {
      readonly exports: { readonly '.': { readonly types: string; readonly import: string } };
      readonly files: readonly string[];
    };
    const { types, import: entry } = exports['.'];

    expect([types, entry]).toEqual(['./dist/index.d.ts', './dist/index.js']);
    expect([types, entry].map((path) => existsSync(join(copy, path.replace('./dist/', ''))))).toEqual([true, true]);
    expect(files).toEqual(expect.arrayContaining(['dist', NOTICES_FILE]));
  });
});

describe('the notices', () => {
  it('name every package in the bundle', () => {
    const metafile = join(scratch, 'metafile.json');
    const run = Bun.spawnSync([process.execPath, ...BUNDLE_COMMAND, `--outdir=${join(scratch, 'again')}`, `--metafile=${metafile}`], { cwd: PACKAGE_DIR });
    expect(run.exitCode).toBe(0);
    const { inputs } = JSON.parse(readFileSync(metafile, 'utf8')) as { readonly inputs: Readonly<Record<string, unknown>> };
    const bundled = Object.keys(inputs).flatMap((input) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1] ?? []);

    const named = Array.from(readBuilt(NOTICES_FILE).matchAll(/^## (\S+) \d/gm), ([, name = '']) => name);

    expect(named).toEqual(expect.arrayContaining(['ink', 'react', 'react-reconciler', 'yoga-layout']));
    expect([...new Set(named)].sort()).toEqual([...new Set(bundled)].sort());
  });

  it('are the tracked ones: run `bun run build` in packages/terminal when they are not', () => {
    expect(readFileSync(join(PACKAGE_DIR, NOTICES_FILE), 'utf8')).toBe(readBuilt(NOTICES_FILE));
  });

  it('give the licence and the repository of a package with no licence file', () => {
    const manifest = { name: 'bare', version: '1.0.0', license: 'MIT', repository: { url: 'git@github.com:owner/bare.git' } };

    const text = noticesText([readNotice(planted('bare', { 'package.json': JSON.stringify(manifest) }))]);

    expect(text).toEndWith('## bare 1.0.0\n\n- Licence: MIT\n- Repository: <https://github.com/owner/bare>\n- The package ships no licence file.\n');
  });

  it('hold the licence and the notice of a package as they stand, backticks included', () => {
    const dir = planted('full', {
      'package.json': JSON.stringify({ name: 'full', version: '2.0.0' }),
      'LICENSE.txt': 'Do as you like.\n```\n',
      'NOTICE': 'Holds the work of others.\r\n',
      'license-check.js': 'not a licence',
    });

    expect(noticesText([readNotice(dir)])).toEndWith([
      '## full 2.0.0\n',
      '````text\nDo as you like.\n```\n````\n',
      '```text\nHolds the work of others.\n```\n',
    ].join('\n'));
  });
});

describe('the build refuses', () => {
  it('a package with neither a licence file nor a license in its manifest', () => {
    const dir = planted('unlicensed', { 'package.json': JSON.stringify({ name: 'unlicensed', version: '3.0.0' }), 'NOTICE': 'Mine.' });

    expect(() => readNotice(dir)).toThrow('unlicensed 3.0.0 has neither a licence file nor a license');
  });

  it('code that is in neither src/ nor a package', () => {
    const own = ['src/index.ts', '../../node_modules/.bun/a@1.0.0/node_modules/@scope/a/build/index.js'];

    expect(packageDirsOf([...own, 'node_modules/b/node_modules/c/index.js', 'node_modules/b/node_modules/c/other.js'], '/repo/packages/terminal')).toEqual([
      '/repo/node_modules/.bun/a@1.0.0/node_modules/@scope/a',
      '/repo/packages/terminal/node_modules/b/node_modules/c',
    ]);
    expect(() => packageDirsOf([...own, '../rafa/src/index.ts'], '/repo/packages/terminal')).toThrow('../rafa/src/index.ts');
  });

  it('declarations that import a package', () => {
    const dir = planted('declared', {
      'index.d.ts': 'export type { View } from \'./view.js\';\n',
      'view.d.ts': 'import type { ReactNode } from \'react\';\nexport type View = ReactNode;\n',
    });

    expect(() => reachedDeclarations(dir)).toThrow('the declarations of view.d.ts import react');
  });

  it('a folder that holds something, and leaves it there', () => {
    const { code, said } = runBuild(planted('taken', { 'mine.txt': 'mine' }));

    expect(code).toBe(1);
    expect(said).toContain('is not empty');
    expect(readdirSync(join(scratch, 'taken'))).toEqual(['mine.txt']);
  });
});

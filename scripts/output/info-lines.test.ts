import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { git, plant } from '../survey/test-index-scratch';

import {
  compareInfoLines,
  countInfoLines,
  INFO_LINES_FILE,
  infoLinesChangeLine,
  listInfoLineFiles,
  main,
  readInfoLines,
  readStoredInfoLines,
} from './info-lines';

const roots: string[] = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { force: true, recursive: true }));
});

/** Plants a repository whose files are all staged and none committed. */
function plantRepository(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'info-lines-'));
  roots.push(root);
  git(root, ['init', '--quiet']);
  for (const [path, text] of Object.entries(files)) {
    plant(root, path, text);
  }
  git(root, ['add', '-A']);
  return root;
}

/** A source holding `count` calls. */
function calls(count: number): string {
  return 'out.info(\'x\');\n'.repeat(count);
}

/** Runs the command in-process and answers its exit code and lines. */
function run(root: string, ...args: string[]): { code: number; lines: string[] } {
  const lines: string[] = [];
  const code = main(args, root, (line) => lines.push(line));
  return { code, lines };
}

/** The stored file's text. */
function storedText(root: string): string {
  return readFileSync(join(root, INFO_LINES_FILE), 'utf8');
}

describe('countInfoLines', () => {
  test.each([
    ['a call on an output', 'out.info(\'x\');', 1],
    ['a call on the active output', 'activeOutput().info(\'x\');', 1],
    ['a call on a nested receiver', 'context.output.info(\'x\');', 1],
    ['an optional call', 'out?.info(\'x\');', 1],
    ['a call split over lines', 'activeOutput()\n  .info(\n    \'x\',\n  );', 1],
    ['a call inside another call\'s callback', 'out.info(rows.map((row) => out.info(row)));', 2],
    ['a call inside a template\'s slot', 'const a = `${out.info(\'x\')}`;', 1],
    ['a call beside a console call', 'console.info(\'x\');\nout.info(\'x\');', 1],
  ])('counts %s', (_name, text, count) => {
    expect(countInfoLines('src/a.ts', text)).toBe(count);
  });

  test.each([
    ['a console call', 'console.info(\'x\');'],
    ['a call in a line comment', '// out.info(\'x\');'],
    ['a call in a block comment', '/** out.info(\'x\'); */\nconst a = 1;'],
    ['a call inside a string', 'const a = "out.info(\'x\')";'],
    ['a call inside a template\'s text', 'const a = `out.info(\'x\')`;'],
    ['a call of another method', 'out.warn(\'x\');\nout.information(\'x\');'],
    ['a plain function named info', 'info(\'x\');'],
    ['the method read and not called', 'const say = out.info;'],
  ])('leaves out %s', (_name, text) => {
    expect(countInfoLines('src/a.ts', text)).toBe(0);
  });

  test('parses a .tsx file as one', () => {
    expect(countInfoLines('src/a.tsx', 'const a = <p>{out.info(\'x\')}</p>;')).toBe(1);
  });
});

describe('readInfoLines', () => {
  test('counts the tracked source files under the four roots, sorted, and leaves out those with none', () => {
    const root = plantRepository({
      'src/b.ts': calls(2),
      'src/a.ts': calls(1),
      'src/none.ts': 'console.info(\'x\');\n',
      'packages/one/src/c.ts': calls(3),
      'packages/one/build.mjs': calls(1),
      'addons/rafa-d2c/src/d.ts': calls(1),
      'addons/atlas/rafa-atlas/src/e.ts': calls(1),
      'addons/atlas/ui/src/f.ts': calls(1),
      'scripts/g.ts': calls(1),
      'src/notes.md': calls(1),
    });

    expect(Object.entries(readInfoLines(root))).toEqual([
      ['addons/atlas/rafa-atlas/src/e.ts', 1],
      ['addons/rafa-d2c/src/d.ts', 1],
      ['packages/one/build.mjs', 1],
      ['packages/one/src/c.ts', 3],
      ['src/a.ts', 1],
      ['src/b.ts', 2],
    ]);
  });

  test('leaves out tests and test support', () => {
    const root = plantRepository({
      'src/a.ts': calls(1),
      'src/a.test.ts': calls(1),
      'src/a.sweep.test.ts': calls(1),
      'src/gh-fake.ts': calls(1),
      'src/tests/helper.ts': calls(1),
      'packages/one/src/testdata/data.ts': calls(1),
      'addons/rafa-d2c/src/fixtures/page.ts': calls(1),
    });

    expect(readInfoLines(root)).toEqual({ 'src/a.ts': 1 });
  });

  test('leaves out an untracked file and a tracked one gone from the working tree', () => {
    const root = plantRepository({ 'src/a.ts': calls(1), 'src/gone.ts': calls(1) });
    rmSync(join(root, 'src/gone.ts'));
    plant(root, 'src/untracked.ts', calls(1));

    expect(listInfoLineFiles(root)).toEqual(['src/a.ts']);
  });

  test('throws outside a git repository', () => {
    const root = mkdtempSync(join(tmpdir(), 'info-lines-'));
    roots.push(root);

    expect(() => readInfoLines(root)).toThrow('git ls-files failed');
  });
});

describe('compareInfoLines', () => {
  test('names each file that differs, sorted, and no file that agrees', () => {
    const changes = compareInfoLines({ 'src/c.ts': 1, 'src/b.ts': 3, 'src/same.ts': 2 }, { 'src/same.ts': 2, 'src/b.ts': 4, 'src/a.ts': 1 });

    expect(changes.map(infoLinesChangeLine)).toEqual([
      'src/a.ts: 1 live, none stored (a new file, or one that held none)',
      'src/b.ts: 4 live, 3 stored (the count rose)',
      'src/c.ts: 0 live, 1 stored (the count fell)',
    ]);
  });
});

describe('readStoredInfoLines', () => {
  test('answers null when there is no stored file', () => {
    expect(readStoredInfoLines(plantRepository({}))).toBeNull();
  });

  test.each(['[]', 'null', '{ "src/a.ts": "1" }', '{ "src/a.ts": 0 }', '{ "src/a.ts": 1.5 }'])('throws on %s', (text) => {
    expect(() => readStoredInfoLines(plantRepository({ [INFO_LINES_FILE]: text }))).toThrow(INFO_LINES_FILE);
  });
});

describe('--write --first', () => {
  test('writes the first counts, sorted by path', () => {
    const root = plantRepository({ 'src/b.ts': calls(2), 'src/a.ts': calls(1) });

    expect(run(root, '--write', '--first')).toEqual({
      code: 0,
      lines: [`Wrote ${INFO_LINES_FILE}: 3 info( calls in 2 files.`],
    });
    expect(storedText(root)).toBe('{\n  "src/a.ts": 1,\n  "src/b.ts": 2\n}\n');
  });

  test('refuses when a stored file exists, and leaves it unchanged', () => {
    const root = plantRepository({ 'src/a.ts': calls(1), [INFO_LINES_FILE]: '{ "src/a.ts": 4 }' });

    const { code, lines } = run(root, '--write', '--first');

    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('--first is refused');
    expect(storedText(root)).toBe('{ "src/a.ts": 4 }');
  });
});

describe('--write', () => {
  test('refuses when nothing is stored, naming --first', () => {
    const root = plantRepository({ 'src/a.ts': calls(1) });

    const { code, lines } = run(root, '--write');

    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('--write --first');
    expect(existsSync(join(root, INFO_LINES_FILE))).toBe(false);
  });

  test('stores a lower count and drops a file that holds none now', () => {
    const root = plantRepository({ 'src/a.ts': calls(3), 'src/b.ts': calls(1), 'src/c.ts': calls(1) });
    run(root, '--write', '--first');
    plant(root, 'src/a.ts', calls(2));
    plant(root, 'src/b.ts', 'export {};\n');

    expect(run(root, '--write').code).toBe(0);
    expect(storedText(root)).toBe('{\n  "src/a.ts": 2,\n  "src/c.ts": 1\n}\n');
  });

  test('refuses a rise with the stored file unchanged, even beside a lower count', () => {
    const root = plantRepository({ 'src/a.ts': calls(1), 'src/b.ts': calls(2) });
    run(root, '--write', '--first');
    const before = storedText(root);
    plant(root, 'src/a.ts', calls(2));
    plant(root, 'src/b.ts', calls(1));

    const { code, lines } = run(root, '--write');

    expect(code).toBe(1);
    expect(lines).toContain('  src/a.ts: 2 live, 1 stored (the count rose)');
    expect(lines.join('\n')).not.toContain('src/b.ts');
    expect(storedText(root)).toBe(before);
  });

  test('refuses a new file with the stored file unchanged', () => {
    const root = plantRepository({ 'src/a.ts': calls(1) });
    run(root, '--write', '--first');
    const before = storedText(root);
    plant(root, 'src/new.ts', calls(1));
    git(root, ['add', '-A']);

    const { code, lines } = run(root, '--write');

    expect(code).toBe(1);
    expect(lines).toContain('  src/new.ts: 1 live, none stored (a new file, or one that held none)');
    expect(storedText(root)).toBe(before);
  });
});

describe('the arguments', () => {
  test.each([[[]], [['--first']], [['--write', '--frist']]])('prints the usage and writes nothing for %j', (args) => {
    const root = plantRepository({ 'src/a.ts': calls(1) });

    const { code, lines } = run(root, ...args);

    expect(code).toBe(1);
    expect(lines).toEqual(['Usage: bun scripts/output/info-lines.ts --write [--first]']);
    expect(existsSync(join(root, INFO_LINES_FILE))).toBe(false);
  });
});

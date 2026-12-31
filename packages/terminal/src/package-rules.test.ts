/**
 * The rules the package holds as a whole, read off its files: it imports
 * nothing from rafa, React and Ink stay inside `src/ink/` and the `/ink`
 * entry, the sample imports the package's two entries by name and nothing
 * else, every type of `types.ts` is exported by the main entry, and the
 * manifest installs nothing on whoever uses it. Each reading of the imports has a control planted beside
 * it, so an empty answer cannot come from a reader that sees nothing. The one
 * rule only the type checker holds, the `leaves` of a screen, is asked of it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'bun:test';
import ts from 'typescript';

const PACKAGE_DIR = resolve(import.meta.dir, '..');

/** The folders the package's own code sits in. */
const CODE_FOLDERS = ['src', 'test', 'scripts', 'sample'];

/** The one folder that may name the drawing libraries. */
const INK_FOLDER = 'src/ink/';

/** The one file outside it that may: the entry that hands them out. */
const INK_ENTRY = 'src/ink-entry.ts';

/** The folder of the program written as somebody outside the package would. */
const SAMPLE_FOLDER = 'sample/';

/** All that such a program may import. */
const PUBLIC_ENTRIES = ['@open-tomato/terminal', '@open-tomato/terminal/ink'];

/** One import: the file that holds it, relative to the package, and the specifier it names. */
interface NamedImport {
  readonly file: string;
  readonly specifier: string;
}

/** Every specifier `source` imports, `import type` and `import()` included. */
function importsOf(file: string, source: string): NamedImport[] {
  return ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => ({ file, specifier: fileName }));
}

/** The package's code files, relative to it, sorted. */
function codeFiles(): string[] {
  return CODE_FOLDERS
    .filter((folder) => existsSync(join(PACKAGE_DIR, folder)))
    .flatMap((folder) => readdirSync(join(PACKAGE_DIR, folder), { recursive: true, encoding: 'utf8' })
      .map((path) => `${folder}/${path}`))
    .filter((path) => /\.tsx?$/.test(path))
    .sort();
}

/** The imports that reach rafa: by a package name, or by a relative path that leaves the package. */
function rafaImports(imports: readonly NamedImport[]): NamedImport[] {
  return imports.filter(({ file, specifier }) => specifier.startsWith('.')
    ? relative(PACKAGE_DIR, resolve(PACKAGE_DIR, dirname(file), specifier)).startsWith('..')
    : specifier.startsWith('@open-tomato/rafa'));
}

/** The imports of React or Ink in a file of `src/` that is neither under `src/ink/` nor the `/ink` entry. */
function strayDrawingImports(imports: readonly NamedImport[]): NamedImport[] {
  return imports.filter(({ file, specifier }) => file.startsWith('src/')
    && !file.startsWith(INK_FOLDER)
    && file !== INK_ENTRY
    && /^(?:react|ink)(?:\/|$)/.test(specifier));
}

/** The imports of the sample that are no entry of the package by its name. */
function straySampleImports(imports: readonly NamedImport[]): NamedImport[] {
  return imports.filter(({ file, specifier }) => file.startsWith(SAMPLE_FOLDER) && !PUBLIC_ENTRIES.includes(specifier));
}

const liveImports = codeFiles().flatMap((file) => importsOf(file, readFileSync(join(PACKAGE_DIR, file), 'utf8')));

describe('the imports of @open-tomato/terminal', () => {
  it('are read from the entry on', () => {
    expect(liveImports).toContainEqual({ file: 'src/index.ts', specifier: './types.js' });
  });

  it('name nothing of rafa', () => {
    expect(rafaImports(liveImports)).toEqual([]);
  });

  it('control: a planted type import, a relative path out and a dynamic import read as rafa\'s', () => {
    const planted = importsOf('src/planted.ts', [
      'import type { Line } from \'@open-tomato/rafa/ports\';',
      'import { say } from \'../../rafa/src/core/output/say.js\';',
      'export const late = () => import(\'@open-tomato/rafa-core\');',
      'export type { Screen } from \'./types.js\';',
    ].join('\n'));

    const named = rafaImports(planted).map(({ specifier }) => specifier);

    expect(named.sort()).toEqual([
      '../../rafa/src/core/output/say.js',
      '@open-tomato/rafa-core',
      '@open-tomato/rafa/ports',
    ]);
  });

  it('name React and Ink under src/ink/ and in src/ink-entry.ts alone', () => {
    expect(strayDrawingImports(liveImports)).toEqual([]);
  });

  it('control: the same planted imports read as stray in src/, and as at home in src/ink/ and src/ink-entry.ts', () => {
    const source = 'import { render } from \'ink\';\nimport type { ReactNode } from \'react\';\n';

    expect(strayDrawingImports(importsOf('src/rich.ts', source))).toHaveLength(2);
    expect(strayDrawingImports(importsOf('src/ink-entry-types.ts', source))).toHaveLength(2);
    expect(strayDrawingImports(importsOf('src/ink/app.tsx', source))).toEqual([]);
    expect(strayDrawingImports(importsOf('src/ink-entry.ts', source))).toEqual([]);
  });

  it('are the two entries by their names in the sample, and nothing else', () => {
    const inSample = liveImports.filter(({ file }) => file === 'sample/main.ts').map(({ specifier }) => specifier);

    expect([...new Set(inSample)].sort()).toEqual(PUBLIC_ENTRIES);
    expect(straySampleImports(liveImports)).toEqual([]);
  });

  it('control: a planted path into src/, a library, a builtin and another subpath read as stray in the sample', () => {
    const source = [
      'import type { Line } from \'@open-tomato/terminal\';',
      'import { viewScreen } from \'@open-tomato/terminal/ink\';',
      'import type { Renderer } from \'../src/index.js\';',
      'import { Box } from \'ink\';',
      'export { join } from \'node:path\';',
      'export const late = () => import(\'@open-tomato/terminal/package.json\');',
    ].join('\n');

    const named = straySampleImports(importsOf('sample/planted.ts', source)).map(({ specifier }) => specifier);

    expect(named.sort()).toEqual(['../src/index.js', '@open-tomato/terminal/package.json', 'ink', 'node:path']);
    expect(straySampleImports(importsOf('test/planted.ts', source))).toEqual([]);
  });
});

describe('the entry of @open-tomato/terminal', () => {
  it('exports every type of types.ts', () => {
    const types = readFileSync(join(PACKAGE_DIR, 'src/types.ts'), 'utf8');
    const entry = readFileSync(join(PACKAGE_DIR, 'src/index.ts'), 'utf8');
    const declared = Array.from(types.matchAll(/^export (?:interface|type) (\w+)/gm), (match) => match[1] ?? '');
    const list = /export type \{([^}]*)\} from '\.\/types\.js';/.exec(entry)?.[1] ?? '';
    const exported = Array.from(list.matchAll(/\w+/g), (match) => match[0]);

    expect(declared).toContain('Renderer');
    expect(exported.sort()).toEqual(declared.sort());
  });
});

/** What `tsc` reports for each of `sources`, read as files beside `types.ts`, in the order given. */
function typeErrorsOf(sources: readonly string[]): string[][] {
  const planted = new Map(sources.map((source, index) => [join(PACKAGE_DIR, `src/planted-${index}.ts`), source]));
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const program = ts.createProgram([...planted.keys()], options, {
    ...host,
    fileExists: (path) => planted.has(path) || host.fileExists(path),
    getSourceFile: (path, language) => {
      const source = planted.get(path);
      return source === undefined
        ? host.getSourceFile(path, language)
        : ts.createSourceFile(path, source, language);
    },
  });
  return Array.from(planted.keys(), (path) => ts
    .getPreEmitDiagnostics(program, program.getSourceFile(path))
    .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n')));
}

describe('the types of @open-tomato/terminal', () => {
  it('require leaves of the body of a screen', () => {
    const opening = (ending: string): string => [
      'import type { Renderer } from \'./types.js\';',
      'declare const renderer: Renderer;',
      `await renderer.screen({ fit: 'content' }, async () => (${ending}));`,
    ].join('\n');

    // The second is the control: the same call with the line, which type-checks.
    const [without, withIt] = typeErrorsOf([opening('{ value: 1 }'), opening('{ value: 1, leaves: { parts: [] } }')]);

    expect(without?.join('\n')).toContain('Property \'leaves\' is missing');
    expect(withIt).toEqual([]);
  }, 30_000);
});

describe('the manifest of @open-tomato/terminal', () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as Record<string, unknown>;

  it('publishes, and installs nothing on whoever uses it', () => {
    expect(manifest.name).toBe('@open-tomato/terminal');
    expect(manifest).not.toHaveProperty('private');
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      expect(Object.keys((manifest[field] ?? {}) as object)).toEqual([]);
    }
  });

  it('declares no sideEffects, under which bun 1.3.14 writes a splitting bundle that does not parse', () => {
    expect(manifest).not.toHaveProperty('sideEffects');
  });
});

/**
 * What the package ships, held against the root `package.json` `exports`.
 * An installed copy reaches core as the published `@open-tomato/rafa`, not
 * through the source map of `tsconfig.packages.json`, so a subpath that
 * resolves here can be missing there. A value import needs a runtime
 * target, and a type import needs a runtime or a types target.
 *
 * A relative specifier must land on a shipped file, and a `node:`, `bun:`
 * or `bun` one is the runtime's own. Any other specifier fails, since the
 * package declares no dependency beside its peer.
 *
 * The shipped files are the ones `bun pm pack --dry-run` lists, so the
 * manifest's `files`, negations included, is read by the packer itself.
 * TypeScript's parser finds the specifiers and says which are types.
 */
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'bun:test';
import ts from 'typescript';

const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));
const ROOT_MANIFEST = new URL('../../../package.json', import.meta.url);
const PEER = '@open-tomato/rafa';
const PACK_TIMEOUT_MS = 30_000;
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const RUNTIME_CONDITIONS = new Set(['bun', 'node', 'import', 'require', 'default']);
const TYPES_CONDITION = 'types';

type Use = 'value' | 'type';

interface Import {
  readonly specifier: string | undefined;
  readonly use: Use;
  readonly text: string;
}

interface Targets {
  readonly runtime: boolean;
  readonly types: boolean;
}

function useOf(typeOnly: boolean): Use {
  return typeOnly
    ? 'type'
    : 'value';
}

function literalOf(node: ts.Node | undefined): string | undefined {
  return node !== undefined && ts.isStringLiteralLike(node)
    ? node.text
    : undefined;
}

/** The import `node` makes, if it makes one. `specifier` is undefined when it is not a literal. */
function importOf(node: ts.Node, source: ts.SourceFile): Import | undefined {
  const made = (specifier: ts.Node | undefined, typeOnly: boolean): Import => ({
    specifier: literalOf(specifier),
    use: useOf(typeOnly),
    text: node.getText(source),
  });

  // `import { type A }` keeps its `import 'x'` under `verbatimModuleSyntax`: only the clause's own `type` erases it.
  if (ts.isImportDeclaration(node)) return made(node.moduleSpecifier, node.importClause?.isTypeOnly ?? false);
  if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) return made(node.moduleSpecifier, node.isTypeOnly);
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return made(node.moduleReference.expression, node.isTypeOnly);
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return made(node.argument.literal, true);
  if (ts.isCallExpression(node)) {
    const loads = node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require');
    if (loads) return made(node.arguments[0], false);
  }
  return undefined;
}

function importsIn(file: string, text: string): Import[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Import[] = [];
  const visit = (node: ts.Node): void => {
    const made = importOf(node, source);
    if (made !== undefined) found.push(made);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** What an `exports` value offers. A bare string is a built `.js`, with its declarations beside it. */
function targetsOf(entry: unknown): Targets {
  if (typeof entry === 'string') return { runtime: true, types: true };
  if (entry === null || typeof entry !== 'object') return { runtime: false, types: false };

  return Object.entries(entry).reduce<Targets>((found, [condition, value]) => {
    const nested = targetsOf(value);
    if (condition === TYPES_CONDITION) return { ...found, types: found.types || nested.types };
    if (!RUNTIME_CONDITIONS.has(condition)) return found;
    return { runtime: found.runtime || nested.runtime, types: found.types || nested.types };
  }, { runtime: false, types: false });
}

/** Whether a relative `specifier` of `file` lands on one of the `shipped` files. */
function isShippedTarget(file: string, specifier: string, shipped: readonly string[]): boolean {
  const target = posix.join(posix.dirname(file), specifier);
  return [target, target.replace(/\.js$/, '.ts'), `${target}.ts`].some((path) => shipped.includes(path));
}

/** Why an installed copy could not satisfy this import, or `undefined` when it can. */
function faultOf(
  file: string,
  { specifier, use }: Import,
  exported: Readonly<Record<string, unknown>>,
  shipped: readonly string[],
): string | undefined {
  if (specifier === undefined) return 'its specifier is not a string literal';
  if (specifier.startsWith('.')) {
    return isShippedTarget(file, specifier, shipped)
      ? undefined
      : 'the package ships no such file';
  }
  if (specifier === 'bun' || specifier.startsWith('node:') || specifier.startsWith('bun:')) return undefined;
  if (specifier !== PEER && !specifier.startsWith(`${PEER}/`)) return 'the package declares no dependency that provides it';

  const subpath = `.${specifier.slice(PEER.length)}`;
  if (!(subpath in exported)) return `the root exports no ${subpath}`;
  const { runtime, types } = targetsOf(exported[subpath]);
  if (use === 'value') {
    return runtime
      ? undefined
      : `a value import needs a runtime target, and ${subpath} has none`;
  }
  return runtime || types
    ? undefined
    : `a type import needs a runtime or a types target, and ${subpath} has neither`;
}

/** Every import of `text` an installed copy could not satisfy, each naming the file and the specifier. */
function faultsIn(
  file: string,
  text: string,
  exported: Readonly<Record<string, unknown>>,
  shipped: readonly string[],
): string[] {
  return importsIn(file, text).flatMap((made) => {
    const fault = faultOf(file, made, exported, shipped);
    return fault === undefined
      ? []
      : [`${file}: ${made.specifier ?? made.text}: ${fault}`];
  });
}

function packedFiles(): string[] {
  const pack = Bun.spawnSync([process.execPath, 'pm', 'pack', '--dry-run'], { cwd: PACKAGE_DIR });
  if (pack.exitCode !== 0) throw new Error(`bun pm pack --dry-run failed: ${pack.stderr.toString()}`);
  return [...pack.stdout.toString().matchAll(/^packed \S+ (.+)$/gm)]
    .map((match) => match[1] ?? '')
    .sort();
}

let shipped: string[] = [];
let exported: Record<string, unknown> = {};

beforeAll(async () => {
  shipped = packedFiles();
  exported = (await Bun.file(ROOT_MANIFEST).json() as { exports: Record<string, unknown> }).exports;
}, PACK_TIMEOUT_MS);

describe('the published entries the package imports', () => {
  it('reads the sources the package ships, and no test file or test support', () => {
    expect(shipped).toEqual(expect.arrayContaining(['package.json', 'src/client.ts', 'src/state.ts', 'src/sync.ts', 'src/token.ts']));
    expect(shipped.filter((file) => file.endsWith('.test.ts') || file.startsWith('src/testdata/'))).toEqual([]);
  });

  it('imports nothing an installed copy could not load', async () => {
    const code = shipped.filter((file) => CODE_FILE.test(file));
    const texts = await Promise.all(code.map(async (file) => ({ file, text: await Bun.file(`${PACKAGE_DIR}${file}`).text() })));
    const peerImports = texts.flatMap(({ file, text }) => importsIn(file, text))
      .filter((made) => made.specifier?.startsWith(PEER));

    // Both kinds are read, so an empty fault list is not an empty reading.
    expect(new Set(peerImports.map((made) => made.use))).toEqual(new Set<Use>(['value', 'type']));
    expect(texts.flatMap(({ file, text }) => faultsIn(file, text, exported, shipped))).toEqual([]);
  });
});

describe('the reading, over planted imports', () => {
  const planted = (text: string): string[] => faultsIn('src/planted.ts', text, exported, ['src/planted.ts', 'src/client.ts']);

  it.each([
    'import { x } from \'@open-tomato/rafa/store/store-identity\';',
    'import type { X } from \'@open-tomato/rafa/store/store-identity\';',
    'export * from \'@open-tomato/rafa/store/store-identity\';',
    'type X = import(\'@open-tomato/rafa/store/store-identity\').X;',
    'await import(\'@open-tomato/rafa/store/store-identity\');',
  ])('fails an unexported subpath: %s', (text) => {
    expect(planted(text)).toEqual([
      'src/planted.ts: @open-tomato/rafa/store/store-identity: the root exports no ./store/store-identity',
    ]);
  });

  it.each([
    'import { x } from \'@open-tomato/rafa/store/check-rows\';',
    'import { type X } from \'@open-tomato/rafa/store/check-rows\';',
    'import \'@open-tomato/rafa/store/check-rows\';',
    'export { x } from \'@open-tomato/rafa/store/check-rows\';',
    'require(\'@open-tomato/rafa/store/check-rows\');',
  ])('fails a value import of the types-only ./store/check-rows: %s', (text) => {
    expect(planted(text)).toEqual([
      'src/planted.ts: @open-tomato/rafa/store/check-rows: a value import needs a runtime target, and ./store/check-rows has none',
    ]);
  });

  it.each([
    'import type { X } from \'@open-tomato/rafa/store/check-rows\';',
    'export type { X } from \'@open-tomato/rafa/store/check-rows\';',
    'import { x } from \'@open-tomato/rafa/store\';',
    'import type { X } from \'@open-tomato/rafa/ports\';',
    'import { x } from \'./client.js\';',
    'import { x } from \'node:fs\';',
    'import { x } from \'bun:sqlite\';',
  ])('passes %s', (text) => {
    expect(planted(text)).toEqual([]);
  });

  it.each([
    ['import { x } from \'zod\';', 'zod: the package declares no dependency that provides it'],
    ['import { x } from \'./testdata/stand-in-hub.js\';', './testdata/stand-in-hub.js: the package ships no such file'],
    ['await import(name);', 'import(name): its specifier is not a string literal'],
  ])('fails %s', (text, fault) => {
    expect(planted(text)).toEqual([`src/planted.ts: ${fault}`]);
  });
});

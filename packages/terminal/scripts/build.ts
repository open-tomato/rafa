/**
 * Builds what the package publishes: the bundle with Ink and React in it,
 * the declarations, and the notices of the packages the bundle holds.
 *
 * Usage:
 *
 *   bun scripts/build.ts [--out <dir>]
 *
 * With no `--out` the bundle and the declarations replace `dist/`, and the
 * notices replace the tracked `THIRD-PARTY-NOTICES.md` beside it. With one,
 * all three go into that folder, which has to be empty or not there yet, and
 * nothing else is touched. A build that fails leaves both as they were.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import ts from 'typescript';

const PACKAGE_DIR = resolve(import.meta.dir, '..');
const DEFAULT_OUT = join(PACKAGE_DIR, 'dist');

/** The file the notices are written to. */
export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.md';

/**
 * The `bun build` command, but for where it writes.
 *
 * `--production` and not a `NODE_ENV` define, under which the bundle calls a
 * `jsxDEV` that React's production build does not have. The devtools are an
 * optional peer of Ink's, which it looks for only when `DEV` is `true`.
 */
export const BUNDLE_COMMAND: readonly string[] = [
  'build',
  'src/index.ts',
  '--target=bun',
  '--production',
  '--splitting',
  '--external',
  'react-devtools-core',
];

const LICENCE_FILE = /^(?:licen[cs]e|copying)(?:-\w+)?(?:\.(?:md|txt))?$/i;
const NOTICE_FILE = /^notice(?:\.(?:md|txt))?$/i;

/** What the notices say of one bundled package. */
export interface PackageNotice {
  readonly name: string;
  readonly version: string;
  /** The `license` of its manifest, or `null` when it names none. */
  readonly licence: string | null;
  /** Where its source is, or `null` when its manifest does not say. */
  readonly repository: string | null;
  /** Its licence files and then its notice files, each as it stands. */
  readonly texts: readonly string[];
}

/** The part of a package's manifest the notices need. */
interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly license?: unknown;
  readonly repository?: string | { readonly url?: string };
}

/** Runs bun in the package's folder, and throws with what it said when it fails. */
function runBun(args: readonly string[]): void {
  // `bun test` hands its children `NODE_ENV=test`, and with any value but
  // `production` bun compiles the JSX for `jsxDEV`, `--production` or not.
  const env = { ...process.env, NODE_ENV: undefined };
  const run = Bun.spawnSync([process.execPath, ...args], { cwd: PACKAGE_DIR, env, stdout: 'pipe', stderr: 'pipe' });
  if (run.exitCode === 0) return;
  throw new Error(`bun ${args.join(' ')} exited ${run.exitCode}:\n${run.stdout.toString()}${run.stderr.toString()}`);
}

/**
 * The folders of the packages that `inputs` belong to, each once.
 *
 * @param inputs - The inputs of a metafile, as paths relative to `packageDir`.
 * @param packageDir - The folder the bundle was built in. Its own `src/` is no package.
 * @returns The folders, as absolute paths.
 * @throws For an input of neither, whose licence nobody could name.
 */
export function packageDirsOf(inputs: readonly string[], packageDir: string): string[] {
  const dirs = inputs.flatMap((input) => {
    const path = resolve(packageDir, input).split(sep)
      .join('/');
    // The greedy start finds the innermost package of a nested one.
    const dir = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(path)?.[0];
    if (dir !== undefined) return [dir];
    if (relative(packageDir, path).startsWith(`src${sep}`)) return [];
    throw new Error(`the bundle holds ${input}, which is in neither src/ nor a package of node_modules`);
  });
  return [...new Set(dirs)];
}

/** `repository` of a manifest as an address a browser opens. npm takes `owner/name` for one on GitHub. */
function repositoryUrl(repository: PackageManifest['repository']): string | null {
  const given = typeof repository === 'string'
    ? repository
    : repository?.url;
  if (given === undefined) return null;
  const onGitHub = /^(?:github:|git@github\.com:)?([\w.-]+\/[\w.-]+)$/.exec(given)?.[1];
  const url = onGitHub === undefined
    ? given.replace(/^git\+/, '')
    : `https://github.com/${onGitHub}`;
  return url.replace(/\.git$/, '');
}

/**
 * Reads what the notices say of the package in `dir`.
 *
 * @param dir - The folder that holds its `package.json`.
 * @returns Its name, version, licence, repository and licence texts.
 * @throws When it has neither a licence file nor a `license` in its manifest.
 */
export function readNotice(dir: string): PackageNotice {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as PackageManifest;
  const { name, version, license, repository } = manifest;
  const files = readdirSync(dir).sort();
  const licenceFiles = files.filter((file) => LICENCE_FILE.test(file));
  const licence = typeof license === 'string' && license.trim() !== ''
    ? license
    : null;
  if (licence === null && licenceFiles.length === 0) {
    throw new Error(`${name} ${version} has neither a licence file nor a license in its package.json, so it cannot be bundled`);
  }
  return {
    name,
    version,
    licence,
    repository: repositoryUrl(repository),
    texts: [...licenceFiles, ...files.filter((file) => NOTICE_FILE.test(file))]
      .map((file) => readFileSync(join(dir, file), 'utf8')),
  };
}

/** `text` as a block of code, which no backticks inside it can end. */
function fenced(text: string): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), ([ticks]) => ticks.length));
  const fence = '`'.repeat(longest + 1);
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  return `${fence}text\n${lines.join('\n').trim()}\n${fence}`;
}

/** The part of the notices about one package. */
function noticeSection({ name, version, licence, repository, texts }: PackageNotice): string {
  const facts = [
    ...(licence === null
      ? []
      : [`- Licence: ${licence}`]),
    ...(repository === null
      ? []
      : [`- Repository: <${repository}>`]),
    ...(texts.length === 0
      ? ['- The package ships no licence file.']
      : []),
  ];
  return [`## ${name} ${version}`, ...(facts.length === 0
    ? []
    : [facts.join('\n')]), ...texts.map(fenced)].join('\n\n');
}

/**
 * The text of {@link NOTICES_FILE}.
 *
 * @param notices - The bundled packages, in any order.
 * @returns One section for each, sorted by name and then by version.
 */
export function noticesText(notices: readonly PackageNotice[]): string {
  const sections = notices
    .map((notice) => ({ key: `${notice.name} ${notice.version}`, text: noticeSection(notice) }))
    .sort((left, right) => (left.key < right.key
      ? -1
      : 1))
    .map(({ text }) => text);
  return `${[
    '# Third-party notices',
    [
      'The bundle of `@open-tomato/terminal` holds code of the packages below, each',
      'under its own licence. `bun run build` writes this file from what the bundle',
      'holds, so do not edit it by hand.',
    ].join('\n'),
    ...sections,
  ].join('\n\n')}\n`;
}

/**
 * The declarations a program that imports the entry reads: the entry's, and
 * those they import from each other.
 *
 * `tsc` also writes those of `src/ink/`, which name Ink and React. Nothing
 * the entry exports reaches them, so they are left out.
 *
 * @param dir - The folder `tsc` wrote to.
 * @returns The files, relative to `dir`.
 * @throws When one of them imports a package, which nobody who installs this one would have.
 */
export function reachedDeclarations(dir: string): string[] {
  const reached = new Set(['index.d.ts']);
  // The loop also visits what is added while it runs.
  for (const file of reached) {
    const { importedFiles } = ts.preProcessFile(readFileSync(join(dir, file), 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith('.')) throw new Error(`the declarations of ${file} import ${fileName}`);
      reached.add(join(dirname(file), fileName.replace(/\.js$/, '.d.ts')));
    }
  }
  return [...reached];
}

/** Writes the bundle into `out`, and answers its inputs. */
function buildBundle(out: string, metafilePath: string): string[] {
  runBun([...BUNDLE_COMMAND, `--outdir=${out}`, `--metafile=${metafilePath}`]);
  const { inputs } = JSON.parse(readFileSync(metafilePath, 'utf8')) as { readonly inputs: Readonly<Record<string, unknown>> };
  return Object.keys(inputs);
}

/** Writes the declarations into `out`, by way of the folder `scratch`. */
function buildDeclarations(out: string, scratch: string): void {
  const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
  runBun([tsc, '-p', 'tsconfig.build.json', '--outDir', scratch]);
  for (const file of reachedDeclarations(scratch)) {
    cpSync(join(scratch, file), join(out, file));
  }
}

/**
 * Builds the package.
 *
 * @param out - The folder for everything the build writes, or `null` for the package's own.
 * @throws When a step fails, and when `out` already holds something.
 */
export function build(out: string | null): void {
  if (out !== null && existsSync(out) && readdirSync(out).length > 0) {
    throw new Error(`${out} is not empty, and the build deletes nothing there`);
  }
  const scratch = mkdtempSync(join(tmpdir(), 'terminal-build-'));
  try {
    const built = join(scratch, 'built');
    const inputs = buildBundle(built, join(scratch, 'metafile.json'));
    buildDeclarations(built, join(scratch, 'declarations'));
    const notices = noticesText(packageDirsOf(inputs, PACKAGE_DIR).map(readNotice));

    if (out === null) rmSync(DEFAULT_OUT, { recursive: true, force: true });
    const folder = out ?? DEFAULT_OUT;
    mkdirSync(folder, { recursive: true });
    cpSync(built, folder, { recursive: true });
    writeFileSync(join(out ?? PACKAGE_DIR, NOTICES_FILE), notices);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' } } });
    build(values.out === undefined
      ? null
      : resolve(values.out));
  } catch (error) {
    console.error(`build: ${error instanceof Error
      ? error.message
      : String(error)}`);
    process.exit(1);
  }
}

/**
 * The installed copy of `packages/rafa-sync-service` a test gives a
 * scratch project: the package packed with `bun pm pack` and unpacked
 * into the project's `node_modules`, as a package manager would leave it,
 * with no registry reached.
 *
 * So the copy holds what the package ships and nothing else: no test file
 * and no `testdata/`. It gets no `node_modules` of its own and no copy of
 * `@open-tomato/rafa`, which leaves its imports of core to the running
 * rafa.
 *
 * It imports nothing of this repository, so a test of a workspace package
 * can take it too.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The `name` of the package, what an `npm` source and `allowList:` give. */
export const SYNC_SERVICE_NAME = '@open-tomato/rafa-sync-service';

/** The package's folder in this repository, what is packed. */
export const SYNC_SERVICE_PACKAGE: string = fileURLToPath(new URL('../../packages/rafa-sync-service', import.meta.url));

/** How long packing or unpacking may take before it is killed. */
const PACK_TIMEOUT_MS = 30_000;

/** An installed copy: its folder, and what the folder holds. */
export interface InstalledPackage {
  /** `<project root>/node_modules/@open-tomato/rafa-sync-service`. */
  readonly directory: string;
  /** Every file under it, relative to it with `/` between segments, sorted. */
  readonly files: readonly string[];
}

/** Runs one step of the install in `cwd`, throwing what it said when it failed. */
function run(cwd: string, command: readonly string[]): void {
  const ran = Bun.spawnSync([...command], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: PACK_TIMEOUT_MS });
  if (ran.exitCode === 0) return;
  throw new Error(`${command.join(' ')} in ${cwd} exited ${String(ran.exitCode)}: ${ran.stderr.toString()}${ran.stdout.toString()}`);
}

/** Every file under `directory`, relative to it, sorted. */
function filesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep)
      .join('/'))
    .sort();
}

/**
 * Packs the sync module and unpacks it into the `node_modules` of the
 * project at `projectRoot`, a directory that exists. The tarball goes into
 * a temporary folder of its own, removed before this returns. Throws when
 * the pack or the unpacking fails.
 */
export function installSyncService(projectRoot: string): InstalledPackage {
  const packed = mkdtempSync(join(tmpdir(), 'rafa-sync-service-pack-'));
  try {
    run(SYNC_SERVICE_PACKAGE, [process.execPath, 'pm', 'pack', '--destination', packed, '--quiet']);
    const [tarball, ...others] = readdirSync(packed);
    if (tarball === undefined || others.length > 0) {
      throw new Error(`bun pm pack left ${String(readdirSync(packed).length)} files in ${packed}, expected one tarball`);
    }
    const directory = join(projectRoot, 'node_modules', SYNC_SERVICE_NAME);
    mkdirSync(directory, { recursive: true });
    // Every entry of a package tarball sits under `package/`, which is cut.
    run(directory, ['tar', '-xzf', join(packed, tarball), '--strip-components=1']);
    return { directory, files: filesUnder(directory) };
  } finally {
    rmSync(packed, { recursive: true, force: true });
  }
}

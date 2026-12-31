/**
 * The readings about the install `rafa doctor` warns by, moved here
 * whole from `./doctor.ts` so that file stays under its line cap: where
 * `~/.rafa/bin` sits on the `PATH` handed in (`../project/bin-path.ts`),
 * an effort store left under `.ralph/effort/`
 * (`../effort/store/legacy.ts`), a `plan.dir` or `specs.dir` still
 * naming a pre-init directory (`../project/pre-init-dirs.ts`), a
 * `writtenFor` a major behind the installed rafa (`../moves/pin.ts`), and
 * the previous copies under `specs.dir` (`./doctor-previous.ts`).
 *
 * `doctor` reads them before its preflight and writes them after it,
 * whatever it did, a refusal included; `./doctor.ts`'s module note says
 * what each warns about. A reading that cannot be taken is a warning or
 * a null, never a failure, and none changes the exit code.
 */
import type { PreviousCopiesReading } from './doctor-previous.js';
import type { PinReading } from '../moves/pin.js';
import type { PreInitDirsReading } from '../project/pre-init-dirs.js';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { BinPathReading } from '@open-tomato/rafa/project/bin-path';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { LegacyStoreReading } from '@open-tomato/rafa/store/legacy';

import { RAFA_VERSION } from '@open-tomato/rafa/core/command';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { readBinPath } from '@open-tomato/rafa/project/bin-path';
import { readLegacyStore } from '@open-tomato/rafa/store/legacy';

import { readPin } from '../moves/pin.js';
import { readPreInitDirs } from '../project/pre-init-dirs.js';

import { readPreviousCopies } from './doctor-previous.js';

/**
 * The directories of the project the readings take: its root, the home
 * its `~/.rafa/bin` is under, and the state root its stores and a
 * `specs.dir` under `.rafa/` are read from, `root` when left out.
 */
type InstallProject = Pick<ProjectFound, 'root' | 'home'> & Partial<Pick<ProjectFound, 'stateRoot'>>;

/** `project`'s root and state root, the state root defaulting to the root. */
function rootsOf(project: InstallProject): Pick<ProjectFound, 'root' | 'stateRoot' | 'home'> {
  return { root: project.root, stateRoot: project.stateRoot ?? project.root, home: project.home };
}

/** What a case swaps in the install readings; left out, it is the runner's own. */
export interface DoctorInstallSeams {
  /** The installed rafa version `writtenFor` is read against. `RAFA_VERSION` when left out. */
  readonly installedVersion?: string;
}

/** The readings about the install, read before the preflight. */
export interface InstallReadings {
  readonly binPath: BinPathReading;
  readonly legacyStore: LegacyStoreReading | null;
  /** Which of `plan.dir` and `specs.dir` still name a pre-init directory; null for a config that could not be loaded. */
  readonly preInitDirs: PreInitDirsReading | null;
  /** `writtenFor` against the installed rafa version; null for a config that could not be loaded. */
  readonly pin: PinReading | null;
  /** How many previous copies `previous/` under `specs.dir` holds; null when they could not be counted. */
  readonly previousCopies: PreviousCopiesReading | null;
  /** Why the effort directories could not be checked, as a warning; null when they were. */
  readonly storeProblem: string | null;
}

/**
 * Which of `plan.dir` and `specs.dir` still name a pre-init directory,
 * or null for a config that cannot be loaded, which the preflight
 * refuses on its own. The config is loaded a second time here, before
 * the preflight loads it, with the warnings dropped so a person reads
 * each of them once: `resolvedConfig` writes them.
 */
async function readPreInit(project: InstallProject): Promise<PreInitDirsReading | null> {
  try {
    const { config } = await loadConfig(rootsOf(project), {}, () => undefined);
    return readPreInitDirs(config);
  } catch {
    return null;
  }
}

/** `writtenFor` against `installed`; null for a config that could not be loaded, as {@link readPreInit} has it. */
async function readWrittenFor(project: InstallProject, installed: string): Promise<PinReading | null> {
  try {
    const { config } = await loadConfig(rootsOf(project), {}, () => undefined);
    return readPin(config, installed);
  } catch {
    return null;
  }
}

/** The previous-copy count under `specs.dir`; null for a config that could not be loaded or a `previous/` that could not be read. */
async function readPrevious(project: InstallProject): Promise<PreviousCopiesReading | null> {
  try {
    const roots = rootsOf(project);
    const { config } = await loadConfig(roots, {}, () => undefined);
    return readPreviousCopies(roots, config);
  } catch {
    return null;
  }
}

/** Every reading about the install; a store that cannot be checked is a warning, not a failure. */
export async function readInstall(
  context: Pick<RafaContext, 'env'>,
  project: InstallProject,
  seams: DoctorInstallSeams = {},
): Promise<InstallReadings> {
  const binPath = readBinPath(context.env['PATH'], project.home);
  const preInitDirs = await readPreInit(project);
  const pin = await readWrittenFor(project, seams.installedVersion ?? RAFA_VERSION);
  const previousCopies = await readPrevious(project);
  try {
    return { binPath, legacyStore: readLegacyStore(rootsOf(project).stateRoot), preInitDirs, pin, previousCopies, storeProblem: null };
  } catch (error) {
    const storeProblem = `rafa doctor: the effort store directories could not be checked: ${messageOf(error)}`;
    return { binPath, legacyStore: null, preInitDirs, pin, previousCopies, storeProblem };
  }
}

/** Writes each warning the readings carry, and in text mode the line saying the `PATH` order holds. */
export function writeInstall(context: Pick<RafaContext, 'output' | 'outputMode'>, install: InstallReadings): void {
  const { binPath, legacyStore, preInitDirs, pin, previousCopies, storeProblem } = install;
  if (storeProblem !== null) context.output.warn(storeProblem);
  if (legacyStore !== null && legacyStore.warning !== null) context.output.warn(legacyStore.warning);
  if (preInitDirs !== null && preInitDirs.warning !== null) context.output.warn(preInitDirs.warning);
  if (pin !== null && pin.warning !== null) context.output.warn(pin.warning);
  if (previousCopies !== null && previousCopies.warning !== null) context.output.warn(previousCopies.warning);
  if (binPath.warning !== null) {
    context.output.warn(binPath.warning);
    return;
  }
  if (context.outputMode !== 'json') {
    context.output.info(`${binPath.rafaBin} is on PATH, and ${binPath.bunBin} is not ahead of it.`);
  }
}

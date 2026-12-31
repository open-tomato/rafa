/**
 * Whether the version a project pins is a major behind the installed rafa:
 * the reading `rafa doctor` warns by.
 *
 * The pin is `writtenFor`, the rafa version a project was written for.
 * While it stands, an entry of rafa's own record whose `validTo` is after
 * it reads as `valid`, past its expiry too (`./stage.ts`). So a pin nobody
 * raises keeps an old name valid for good, and no check says so.
 * {@link readPin} is where that is said.
 *
 * It compares the major alone, since an expiry is always a major version:
 * a pin behind by a minor or a patch has outlived no expiry yet. A pin
 * above the installed version gets no warning, and neither does a project
 * that pins none.
 *
 * A pin is a choice, so the warning is no fault and `doctor` keeps its exit
 * code. This module prints nothing and reads what it is given alone.
 */
import type { RafaConfig } from '@open-tomato/rafa/core/config';

import { parseSemanticVersion } from '@open-tomato/rafa/project/semantic-version';

/** What {@link readPin} answers. */
export interface PinReading {
  /** `writtenFor` as the config holds it, or null when the project pins none. */
  readonly pin: string | null;
  /** The installed rafa version the pin was read against. */
  readonly installed: string;
  /** The sentence to warn with, or null when the pin is not a major behind. */
  readonly warning: string | null;
}

/** The major of `raw`. Throws naming `what` when it is no version, which the config reader never lets through. */
function majorOf(raw: string, what: string): number {
  const parsed = parseSemanticVersion(raw);
  if (parsed === null) throw new Error(`${what} is "${raw}", which is no version`);
  return parsed.major;
}

/** The warning for a pin a major behind `installed`. */
function pinWarning(pin: string, installed: string): string {
  return `writtenFor is ${pin}, a major behind the installed rafa ${installed}. While it stands, every name rafa`
    + ` moved after ${pin} still reads as valid under its old spelling; move this project to the new names,`
    + ` then raise writtenFor in its config to ${installed}.`;
}

/**
 * The pin of `config` against `installed`, the installed rafa version, and
 * the warning to print when the pin's major is the lower one. See the
 * module note.
 */
export function readPin(config: Pick<RafaConfig, 'writtenFor'>, installed: string): PinReading {
  const pin = config.writtenFor;
  const behind = pin !== null && majorOf(pin, 'writtenFor') < majorOf(installed, 'the installed rafa version');
  return Object.freeze({
    pin,
    installed,
    warning: behind
      ? pinWarning(pin, installed)
      : null,
  });
}

/**
 * The refusal of a `rafa hub` command: exit code 1 on one line, whatever
 * the messages it carries were split over.
 */
import { CommandExit } from '@open-tomato/rafa/core/command';

/** `sentences` as one line, each closed by one full stop. */
function oneLine(sentences: readonly string[]): string {
  return sentences
    .map((sentence) => `${sentence.replace(/\s+/g, ' ').replace(/[. ]+$/, '')}.`)
    .join(' ');
}

/**
 * A refusal of `command` on one line holding `sentences`.
 *
 * @param command - The command's spelling, such as `rafa hub login`.
 *
 * @example
 * throw hubRefusal('rafa hub lock', 'the hub answers no id', 'Upgrade the hub');
 */
export function hubRefusal(command: string, ...sentences: readonly string[]): CommandExit {
  return new CommandExit(1, `❌ ${command}: ${oneLine(sentences)}`);
}

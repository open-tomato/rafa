/**
 * What the run package says while it works: one function per message, each
 * taking the message's data and answering the typed message to hand to
 * `sayTo`. The words are in `messages.en.ts`.
 *
 * Each group of the loop's messages has a file of its own, and this one
 * names them all: `messages-task.ts` for a task and its report,
 * `messages-checks.ts` for the suite, lint and type checks,
 * `messages-setup.ts` for the lines ahead of the first task,
 * `messages-wrap-up.ts` for what follows the last one, and
 * `messages-follow-up.ts` for what a task or a run left behind.
 *
 * A message's `summary` is the string the json output writes as a `log`
 * record's `message`, which a reader outside this repository matches on.
 * So it is the lines the message draws, joined by a newline, a blank first
 * line included. English is the only language `words` in `message-parts.ts`
 * is given, so the summary is English in every output language.
 */
export * from './messages-checks.js';
export * from './messages-follow-up.js';
export * from './messages-setup.js';
export * from './messages-task.js';
export * from './messages-wrap-up.js';

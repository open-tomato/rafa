/**
 * The English words of what the run package says while it works, by
 * message name: the words of each group of messages, joined. `messages.ts`
 * beside it holds one function per message and is the file a module
 * imports.
 *
 * A `{slot}` is where a value goes, and each function's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line: a blank line around them is the message's to draw.
 */
import { MESSAGES_CHECKS_EN } from './messages-checks.en.js';
import { MESSAGES_FOLLOW_UP_EN } from './messages-follow-up.en.js';
import { MESSAGES_SETUP_EN } from './messages-setup.en.js';
import { MESSAGES_TASK_EN } from './messages-task.en.js';
import { MESSAGES_WRAP_UP_EN } from './messages-wrap-up.en.js';

/** The run package's words, and the source its other languages are typed from. */
export const MESSAGES_EN: typeof MESSAGES_CHECKS_EN & typeof MESSAGES_FOLLOW_UP_EN & typeof MESSAGES_SETUP_EN & typeof MESSAGES_TASK_EN & typeof MESSAGES_WRAP_UP_EN = {
  ...MESSAGES_CHECKS_EN,
  ...MESSAGES_FOLLOW_UP_EN,
  ...MESSAGES_SETUP_EN,
  ...MESSAGES_TASK_EN,
  ...MESSAGES_WRAP_UP_EN,
};

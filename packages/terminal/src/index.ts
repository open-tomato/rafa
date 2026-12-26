/**
 * `@open-tomato/terminal`: draws lines, live lines, questions and full
 * screens on a real terminal, and prints plainly anywhere else.
 *
 * The entry holds the types a program needs to hand lines over and to name
 * what comes back. `./types.ts` documents each one.
 */
export type {
  Answers,
  AnswerValue,
  AskOutcome,
  Choice,
  Line,
  LineMark,
  LinePart,
  LineTone,
  LiveState,
  Question,
  Questionnaire,
  Renderer,
  RendererOptions,
  Screen,
  ScreenKey,
  ScreenView,
} from './types.js';

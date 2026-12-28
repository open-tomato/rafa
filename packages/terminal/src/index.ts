/**
 * `@open-tomato/terminal`: draws lines, live lines, questions and full
 * screens on a real terminal, and prints plainly anywhere else.
 *
 * The entry holds `createRenderer`, the plain renderer and the colour
 * functions behind it, and the types a program needs to hand lines over and
 * to name what comes back, each documented in `./types.ts`.
 */
export type { PaintOptions } from './paint.js';
export type {
  AnswerEffect,
  Answers,
  AnswerValue,
  AskOutcome,
  Choice,
  Dependency,
  EffectsOfChange,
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

export { colourEnabled } from './colour.js';
export { createRenderer } from './create.js';
export { paintLine } from './paint.js';
export { createPlainRenderer } from './plain.js';

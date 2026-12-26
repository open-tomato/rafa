/**
 * Cuts a child's captured text into whole lines, so each piece that is
 * written ends at a newline and a live line can stand below it.
 */

/** A character of one column, in the range Unicode gives to nobody, that marks where a text ends. */
const END = '\uE000';

/** The controls that take no column, which would come between the codes that are looked for. */
const COLUMNLESS = /[\b\t\n\r]/g;

/** What turns a colour or a link on, and what turns it off again. */
interface OpenCodes {
  readonly open: string;
  readonly close: string;
}

/** The colours and the link still on where `text` ends, both empty for one that turned off all it turned on. */
function openAtEnd(text: string): OpenCodes {
  const marked = `${text.replace(COLUMNLESS, '')}${END}`;
  const width = Bun.stringWidth(marked);
  const [open = '', close = ''] = Bun.sliceAnsi(marked, width - 1, width).split(END);
  return { open, close };
}

/**
 * Holds what a child's text has not finished yet.
 *
 * The text is written as it came. When a colour or a link is still on at the
 * end of a line, it is turned off behind the line and on again before the
 * next one, so what the renderer draws in between keeps its own colours.
 */
export class EchoedText {
  /** The line that has had no newline yet. */
  #unfinished = '';
  /** What turns on what the last whole line left on. */
  #open = '';

  /**
   * Takes the next piece, which may begin and end anywhere.
   *
   * @returns Every line that is whole now, to be written as it is. It is empty when there is none.
   */
  take(text: string): string {
    const end = text.lastIndexOf('\n') + 1;
    if (end === 0) {
      this.#unfinished += text;
      return '';
    }
    const lines = `${this.#open}${this.#unfinished}${text.slice(0, end)}`;
    const { open, close } = openAtEnd(lines);
    this.#unfinished = text.slice(end);
    this.#open = open;
    return `${lines}${close}`;
  }

  /**
   * Ends the text.
   *
   * @returns The unfinished line with a newline behind it. It is empty when there is none, and for one that would show nothing.
   */
  end(): string {
    const last = Bun.stripANSI(this.#unfinished) === ''
      ? ''
      : this.take('\n');
    this.#unfinished = '';
    this.#open = '';
    return last;
  }
}

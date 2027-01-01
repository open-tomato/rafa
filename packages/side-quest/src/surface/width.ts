/**
 * What makes a host's text fit one row of a terminal, whose width is
 * counted in columns: a character may take none, one or two of them.
 */

/** Takes the escape sequences out of a text, and puts a space for each other control character. */
export function toPlainLine(text: string): string {
  return Bun.stripANSI(text).replace(/\p{Cc}/gu, ' ');
}

/** Cuts a text to a number of columns, never inside a character. */
export function cutToWidth(text: string, cols: number): string {
  let cut = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (Bun.stringWidth(cut + segment) > cols) break;
    cut += segment;
  }
  return cut;
}

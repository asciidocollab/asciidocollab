/**
 * Clamps a 1-based line number to the document's valid range — the "closest
 * valid line" rule, applied when going to a line that the document may no longer have.
 *
 * @param line - The 1-based line number that is asked for.
 * @param totalLines - The document's current line count.
 * @returns A line number within `[1, totalLines]`.
 */
export function clampToValidLine(line: number, totalLines: number): number {
  return Math.min(Math.max(line, 1), totalLines);
}

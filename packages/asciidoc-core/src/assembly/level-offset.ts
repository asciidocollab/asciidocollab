/** How the entry `:leveloffset:` moves the titles below it, for the include assembler. */
import { LEVELOFFSET_ENTRY_RE } from './line-patterns';

/**
 * Finds the level offset below a line.
 *
 * @param line - Any line of a file.
 * @param current - The offset above it.
 * @returns The offset: that of an entry, added where the entry has a sign, or else the one above.
 */
export function applyLevelOffsetEntry(line: string, current: number): number {
  const match = LEVELOFFSET_ENTRY_RE.exec(line);
  if (match === null) return current;
  const [, before, behind, value] = match;
  if (before === '!' || behind === '!' || value === '') return 0;
  const number = Number.parseInt(value, 10) || 0;
  return /^[+-]/.test(value) ? current + number : number;
}

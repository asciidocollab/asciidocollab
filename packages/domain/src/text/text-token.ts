import { createHash, randomUUID } from 'node:crypto';
import type { FileStamp } from '../ports/storage/file-stamp';

/**
 * How old a stamp has to be before it stands for one content alone, in ms. A file system keeps its times only so
 * exactly, so two writes shortly after one another can leave the same stamp.
 */
export const STAMP_SETTLES_AFTER_MS = 2000;

/**
 * Names what some parts make up together.
 *
 * @param parts - The parts, whose order counts.
 * @returns The same name for the same parts, and for no others.
 */
export function tokenOfParts(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 22);
}

/**
 * Names the text that some files hold together, by their stamps.
 *
 * @param stamps - The stamps, taken before the files are read; null for a file that is not there.
 * @param now - When they were taken, in ms since the epoch.
 * @param rest - What else the text depends on.
 * @returns The token, or null while one of the files has changed too recently for its stamp to be trusted.
 */
export function tokenOfStamps(stamps: readonly (FileStamp | null)[], now: number, ...rest: readonly string[]): string | null {
  if (stamps.some((stamp) => stamp !== null && now - stamp.changedAt < STAMP_SETTLES_AFTER_MS)) return null;
  return tokenOfParts([...stamps.map((stamp) => stamp?.value ?? 'none'), ...rest]);
}

/**
 * The token of a text that was read between two looks at its files.
 *
 * @param before - The token before the text was read.
 * @param after - The one after it.
 * @returns That token when nothing changed meanwhile, else one that is never given again, so that the text is read once more.
 */
export function tokenOfReadText(before: string | null, after: string | null): string {
  return before !== null && before === after ? before : `once.${randomUUID()}`;
}

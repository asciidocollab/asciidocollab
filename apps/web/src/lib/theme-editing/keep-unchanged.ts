/**
 * @file Tells which settings a change of a theme file left as they were, so that only the others are drawn
 * again. A theme has hundreds, and one press on a control changes one of them.
 */
import type { Settings } from './setting-origin';

/** Where something is in the file. Every change moves what comes after it, and no control shows it. */
const POSITIONS: ReadonlySet<string> = new Set(['keyFrom', 'keyTo', 'valueFrom', 'valueTo', 'from', 'to']);

const isPlain = (value: unknown): value is object => typeof value === 'object' && value !== null && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

/**
 * Whether two values show the same. Where they are in the file does not count, but their lines do.
 *
 * @param before - Anything made of lists and plain objects.
 * @param now - What it is compared with.
 * @returns False also for what cannot be looked into, such as two maps.
 */
export function showsTheSame(before: unknown, now: unknown): boolean {
  if (Object.is(before, now)) return true;
  if (!isPlain(before) || !isPlain(now) || Array.isArray(before) !== Array.isArray(now)) return false;
  const values = new Map<string, unknown>(Object.entries(now));
  const entries = Object.entries(before);
  return entries.length === values.size && entries.every(([name, value]) => values.has(name) && (POSITIONS.has(name) || showsTheSame(value, values.get(name))));
}

/**
 * Put the settings of before in the place of those that show the same now.
 *
 * What it returns is for showing only. A change of the file needs the settings as they are now, with their
 * places in it.
 *
 * @param before - The settings as they were shown last.
 * @param now - The settings of the file at present.
 * @returns The present settings, where all that show the same are the very objects of before.
 */
export function keepUnchanged(before: Settings, now: Settings): Settings {
  return new Map(
    [...now].map(([key, setting]) => {
      const shown = before.get(key);
      return [key, shown !== undefined && showsTheSame(shown, setting) ? shown : setting];
    }),
  );
}

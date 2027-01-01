import type { KindOfUse } from './use-collector';
import { mayHoldIds } from './inline-ids';
import { titleOf } from './line-grammar';

/**
 * Says of a line of a file whether somebody wants to know how it is read. A line that a condition leaves out takes a
 * reading of its own, which most of them are not worth: they hold nothing but text.
 *
 * @param text - The line.
 * @param below - The next one, if there is any.
 */
export type LinesWanted = (text: string, below: string | undefined) => boolean;

/** An entry, wherever the line has it: that of a cell, or of a directive with a line in it, does not start the line. */
const MAY_SET = /:[^:]+:(?:[\s\]]|$)|\{(?:set|counter)/;

/** A directive with a line in it, which can be a title. */
const HAS_LINE = /^ifn?def::[^[]*\[[^\]]/;

/** Those that can give a name to something: an entry, a title or an anchor. */
export const MAY_NAME: LinesWanted = (text, below) => MAY_SET.test(text) || mayHoldIds(text) || HAS_LINE.test(text) || titleOf(text, below) !== null;

/** Those that can show an image. The value of an entry can have it in a line below, and counts for the first one. */
const MAY_SHOW_IMAGE: LinesWanted = (text) => text.includes('image:') || text.endsWith('\\');

const WANTED_FOR: ReadonlyMap<KindOfUse, LinesWanted> = new Map([['definition', MAY_NAME], ['image', MAY_SHOW_IMAGE]]);

/**
 * Finds the lines that can have a use of an attribute, an image or a file.
 *
 * @param kinds - What the use can be.
 * @returns Null where any line can have it.
 */
export const linesWith = (kinds: ReadonlySet<KindOfUse>): LinesWanted | null => (kinds.size === 1 ? (WANTED_FOR.get([...kinds][0]) ?? null) : null);

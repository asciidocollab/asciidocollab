import type { UsesOfText } from './attribute-uses';
import { placeOf, type TextLine } from './place';
import type { SourceLine } from './source-line';
import { inParts, type Pace } from './steps';
import type { Changeable, MarkupText } from './structure';

/** A text that was noted and may go on. */
export type NotedText = Changeable<MarkupText>;

/** A text that is to be noted. */
export interface TextToNote extends Pick<MarkupText, 'substitutions' | 'isNested' | keyof UsesOfText> {
  /** The lines the render shows. */
  readonly lines: readonly SourceLine[];
  /** The same with those that are dropped for an attribute that is not set, whose markup counts once it is. */
  readonly written: readonly SourceLine[];
}

/**
 * What is kept of a text. There are so many that taking apart and putting together what is known of each would take time.
 *
 * @param text - What is to be noted.
 * @param lines - What there is of it, as {@link textLines} gives it.
 * @param isShown - Whether the render shows them.
 * @param hasUses - Whether to note what the text uses with these lines.
 * @returns A new object, which may still be changed.
 */
export function notedText(text: TextToNote, lines: readonly TextLine[], isShown: boolean, hasUses = true): NotedText {
  const noted: NotedText = { substitutions: text.substitutions, isNested: text.isNested, lines, isShown };
  noteUses(noted, text);
  if (!hasUses) delete noted.uses;
  return noted;
}

/**
 * Notes what is used in a text whose lines are noted already.
 *
 * @param noted - The text.
 * @param found - What there is of it.
 */
export function noteUses(noted: NotedText, { uses, folders, foldersInPassed }: UsesOfText): void {
  if (uses !== undefined) noted.uses = uses;
  if (folders !== undefined) noted.folders = folders;
  if (foldersInPassed !== undefined) noted.foldersInPassed = foldersInPassed;
}

/**
 * Finds the lines of a text that have something in them and stand in a file.
 *
 * @param lines - All lines of the text.
 * @returns Those lines with their places.
 */
export function textLines(lines: readonly SourceLine[]): readonly TextLine[] {
  return lines.flatMap((line) => {
    const place = line.text.trim() === '' ? null : placeOf(line);
    return place === null ? [] : [{ text: line.text, place, source: line }];
  });
}

/**
 * Does the same as {@link textLines} with a pause after some thousand lines each.
 *
 * @param lines - All lines of the text.
 * @param pace - Counts the lines.
 * @returns Those lines with their places.
 */
export function* textLinesInSteps(lines: readonly SourceLine[], pace: Pace): Generator<void, readonly TextLine[]> {
  const found: TextLine[] = [];
  yield* inParts(lines, pace, (part) => {
    for (const line of textLines(part)) found.push(line);
  });
  return found;
}

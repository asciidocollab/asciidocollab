import type { UsesOfText } from './attribute-uses';
import { placeOf, type Place } from './place';
import type { MarkupText, StructureEvent } from './structure';

/** From where to where something is used, and whether anything reads it there. */
interface Stretch {
  readonly place: Place | null;
  readonly end: Place | null;
  readonly isRead: boolean;
}

/** The references with a value, and the folders of images. Null where there are neither. */
function keptUse({ uses, folders }: UsesOfText, { place, end, isRead }: Stretch): StructureEvent | null {
  const references = uses?.filter(({ kind, value }) => kind === 'reference' && value !== undefined) ?? [];
  if (place === null || end === null) return null;
  if (references.length === 0 && folders === undefined) return null;
  return { type: 'use', place, end, uses: references, isRead, folders };
}

function keptOfEvent(event: StructureEvent): StructureEvent | null {
  if (event.type === 'image') return event;
  return event.type === 'use' ? keptUse(event, event) : null;
}

function keptOfText(text: MarkupText): StructureEvent | null {
  const [first] = text.lines;
  const [last] = text.lines.slice(-1);
  const isRead = text.isShown || text.isDropped === true;
  return keptUse(text, { place: placeOf(first.source), end: placeOf(last.source), isRead });
}

/**
 * Finds what is to be kept of a copy of some lines: what stands for the references in it, and where its images are looked
 * for. That can be something else than in the first copy, and all the rest is the same.
 *
 * @param events - What was found in the copy.
 * @param markup - Its texts.
 * @returns The events to keep.
 */
export function usesOfCopy(events: readonly StructureEvent[], markup: readonly MarkupText[]): StructureEvent[] {
  const kept = [...events.map((event) => keptOfEvent(event)), ...markup.map((text) => keptOfText(text))];
  return kept.filter((event) => event !== null);
}

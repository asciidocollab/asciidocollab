import { differsByRender, hasMeaningOfItsOwn, inOneGo, isSetByRender, onlyUses, type AttributeUse, type DocumentPart, type FoundUse, type LineKind, type Place, type Reading, type StructureEvent } from '@asciidocollab/asciidoc-core';
import { tokenOfParts } from '../../text/text-token';
import type { Page, ProjectIds, Render } from './project-ids';
import { xrefAnchorId } from './rename-symbol-rewrite';

/** The names of an attribute before and after its rename. */
export interface AttributeRename {
  /** Without the braces, as the user wrote it. */
  readonly oldName: string;
  /** The same of the new one. */
  readonly newName: string;
}

/** A project before and after a rename that nobody has written yet. */
export interface PlannedRename extends AttributeRename {
  /** The page of the main document before, where the search has read it, with what was noted then. */
  readonly known: { readonly page: Page; readonly notes: PageNotes } | null;
  /** With the texts as they are. */
  readonly before: ProjectIds;
  /** With the texts it would have. */
  readonly after: ProjectIds;
  /** Whether any file gives the old name a value, or shows one it has. */
  readonly hasValue: boolean;
  /** The places that have the new name already. */
  readonly taken: readonly FoundUse[];
  /** Whether something asks for an attribute in which the two renders differ. */
  readonly asksForRender: boolean;
  /** The documents to compare. */
  readonly documents: readonly string[];
  /** Where the old name stands that is changed, in the texts as they are. */
  readonly edited: readonly Place[];
}

/** What to do with a rename: refuse it, ask the user first, or go on where there is nothing to say. */
export type Verdict = { readonly kind: 'refused' | 'question'; readonly text: string } | null;

/** What to say of a rename that nobody can check. */
export const TOO_LARGE: NonNullable<Verdict> = { kind: 'refused', text: 'The project is too large to check this rename.' };

/** What to do where somebody asks again for a rename that has stopped halfway, which nobody can tell from two attributes. */
export const BY_HAND = ' If an earlier try of this rename has stopped halfway, change the places that are left by hand.';

/** Kinds of lines whose text is on the page. */
const ON_THE_PAGE: ReadonlySet<LineKind> = new Set(['text', 'verbatim', 'passthrough', 'item', 'term', 'table', 'block-title', 'title', 'underline']);

/** The id of a title or anchor that is another one after the rename. */
interface ChangedId {
  readonly event: 'heading' | 'anchor';
  readonly place: Place;
  readonly old: string;
  readonly now: string;
}

/** The first differences between two pages. */
interface Differences {
  /** Where the page says or does something else, or null for nowhere. */
  readonly page: Place | null;
  readonly id: ChangedId | null;
  /** A place that is changed although the page shows its line as plain text, with the name in it. */
  readonly plain: Place | null;
  /** Whether a page compared so far has the old name set where it ends. */
  readonly hasOldName: boolean;
}

/**
 * Whether the page and the PDF can take something for different things, as it asks for an attribute that they do not have
 * in common.
 *
 * @param use - A place that uses an attribute.
 */
export const asksForRender = ({ kind, name }: Pick<FoundUse, 'kind' | 'name'>): boolean => (kind === 'condition' || kind === 'reference') && differsByRender(name);

const idOf = (event: StructureEvent): string | null => {
  if (event.type === 'anchor') return event.id;
  return event.type === 'heading' ? (event.id ?? event.madeId?.id ?? null) : null;
};

/** What the page shows at a place, as one text, or that text made short. */
interface Shown {
  readonly place: Place;
  readonly text: string;
}

/** Up to how many characters a text is kept as it is. */
const SHORT = 100;

/** What is noted of a part of a page. */
interface PartNotes {
  /** What its events show. */
  readonly events: readonly Shown[];
  /** The same of its texts. */
  readonly texts: readonly Shown[];
  /** Where it uses one of the two attributes, by offset and file. */
  readonly used: readonly string[];
}

const keyOfPlace = ({ from, file }: Pick<Place, 'from' | 'file'>): string => `${from} ${file}`;

/** Notes what a page shows while it is read, and lets go of the rest: two pages of a book would take too much memory. */
export class PageNotes {
  /** By what is kept of each part. */
  private readonly notes = new WeakMap<DocumentPart, PartNotes>();
  private readonly names: ReadonlySet<string>;

  /** @param rename - The two names, with either of which a page says the same. */
  constructor({ oldName, newName }: AttributeRename) {
    this.names = new Set([oldName.toLowerCase(), newName.toLowerCase()]);
  }

  /** Takes a part, of which only titles, anchors and cross references are kept. */
  readonly keep = (part: DocumentPart): DocumentPart => {
    const kept = onlyUses({ ...part, markup: part.markup.map((text) => ({ ...text, uses: undefined, folders: undefined })) });
    return this.note(part, { ...kept, events: part.events.filter(({ type }) => type !== 'use' && type !== 'image') });
  };

  /** Takes a part of which the uses are kept as well, for a search. */
  readonly keepUses = (part: DocumentPart): DocumentPart => this.note(part, onlyUses(part));

  /** What all of a page shows, first its events and then its texts. */
  of(page: Page): readonly Shown[] {
    const parts = this.partsOf(page);
    return [...parts.flatMap(({ events }) => events), ...parts.flatMap(({ texts }) => texts)];
  }

  /**
   * Finds a place that a page shows as it is written, as an entry that a condition makes a line of text.
   *
   * @param page - One whose parts were noted.
   * @param places - Where one of the two attributes stands.
   * @returns The first of them, or null.
   */
  plainPlace(page: Page, places: readonly Place[]): Place | null {
    const used = new Set(this.partsOf(page).flatMap((part) => part.used));
    return places.find((place) => !used.has(keyOfPlace(place)) && ON_THE_PAGE.has(page.reading.lines.get(place.file)?.[place.line - 1] ?? 'unread')) ?? null;
  }

  private partsOf({ reading, readings }: Page): readonly PartNotes[] {
    return readings.piecesOf(reading).pieces.map(({ found }) => {
      const notes = this.notes.get(found);
      // Two pages of which nothing is known would pass for the same.
      if (notes === undefined) throw new Error('A part of the page was not noted.');
      return notes;
    });
  }

  private note({ events, markup }: DocumentPart, kept: DocumentPart): DocumentPart {
    const uses = [...events.flatMap((event) => (event.type === 'use' ? event.uses : [])), ...markup.flatMap((text) => text.uses ?? [])];
    const entries = events.filter((event) => event.type === 'entry');
    this.notes.set(kept, {
      events: events.map((event) => ({ place: event.place, text: this.named(shownBy(event)) })),
      texts: markup.map(({ isShown, isInDroppedRow, uses: inText = [], folders, foldersInPassed, lines }) => ({ place: lines[0].place, text: this.named(isInDroppedRow ?? [isShown, valuesOf(inText), folders, foldersInPassed]) })),
      used: [...uses, ...entries].flatMap(({ name, namePlace }) => (this.names.has(name.toLowerCase()) ? [keyOfPlace(namePlace)] : [])),
    });
    return kept;
  }

  /** Writes something down for a comparison. Without a value a reference is shown as it is written, with either name. */
  private named(shown: unknown): string {
    const written = JSON.stringify(shown);
    const text = written.includes('{') ? written.replaceAll(/\{([\w-]+)\}/g, (reference, name: string) => (this.names.has(name.toLowerCase()) ? '{}' : reference)) : written;
    return text.length > SHORT ? tokenOfParts([text]) : text;
  }
}

const valuesOf = (uses: readonly AttributeUse[]): unknown => uses.map(({ kind, value, isSetInPdf }) => [kind, value, isSetInPdf]);

/** What an event has the page show, without ids. */
function shownBy(event: StructureEvent): unknown {
  switch (event.type) {
    case 'heading': {
      return [event.role, event.level, event.shownTitle];
    }
    case 'image': {
      return event.folders;
    }
    case 'include': {
      return [event.target, event.outcome];
    }
    case 'use': {
      return [event.isRead, valuesOf(event.uses), event.folders];
    }
    default: {
      return event.type;
    }
  }
}

function changedLine({ lines: before }: Reading, { lines: after }: Reading): Place | null {
  for (const [file, kinds] of before) {
    const now = after.get(file) ?? [];
    const index = kinds.findIndex((kind, at) => kind !== now[at]);
    if (index !== -1) return { file, line: index + 1, from: 0, to: 0 };
  }
  return null;
}

/** Finds the first place that shows something else. */
function changedPlace(before: readonly Shown[], after: readonly Shown[]): Place | null {
  const index = before.findIndex(({ text }, at) => text !== after.at(at)?.text);
  return index === -1 ? (after.at(before.length)?.place ?? null) : before[index].place;
}

function changedId(pages: readonly [Reading, Reading]): ChangedId | null {
  // A search keeps the other events as well.
  const [before, after] = pages.map(({ events }) => events.filter(({ type }) => type !== 'use' && type !== 'image'));
  for (const [index, event] of before.entries()) {
    const old = idOf(event);
    const now = index < after.length ? idOf(after[index]) : null;
    if (old !== null && now !== null && old !== now) return { event: event.type === 'heading' ? 'heading' : 'anchor', place: event.place, old, now };
  }
  return null;
}

/** Finds a cross reference that has led somewhere and does not any more. */
function brokenLink(pages: readonly [Page, Page]): Place | null {
  const [before, after] = pages.map(({ readings, reading }) => inOneGo(readings.idsOfInSteps(reading)));
  const leads = ({ names, titles }: typeof before, target: string): boolean => names.has(target) || titles.has(target);
  const link = after.links.find(({ target }) => leads(before, target) && !leads(after, target));
  return link ? { file: link.fileId, line: link.line, ...link.range } : null;
}

/**
 * Compares the page, and the PDF where that can be another one, of every document that has one of the changed files.
 *
 * @returns Null where that is too much to read.
 */
async function compare({ known, before, after, documents, edited, asksForRender: hasOtherPdf, ...names }: PlannedRename): Promise<Differences | null> {
  const renders: readonly Render[] = hasOtherPdf ? ['html', 'pdf'] : ['html'];
  let id: ChangedId | null = null;
  let plain: Place | null = null;
  let hasOldName = false;
  for (const document of documents) {
    for (const render of renders) {
      const notes = new PageNotes(names);
      const { page: old, notes: notesOfOld } = known !== null && document === before.mainFileId && render === 'html' ? known : { page: await before.pageOf(document, render, notes.keep), notes };
      const now = await after.pageOf(document, render, notes.keep);
      // What is missing in both is no difference that anybody could see.
      if (!before.isComplete || !after.isComplete) return null;
      hasOldName ||= old.reading.attributes.has(names.oldName.toLowerCase());
      const changed = changedId([old.reading, now.reading]);
      const page = changedLine(old.reading, now.reading) ?? changedPlace(notesOfOld.of(old), notes.of(now)) ?? (changed && brokenLink([old, now]));
      if (page !== null) return { page, id: changed, plain: null, hasOldName };
      id ??= changed;
      plain ??= notesOfOld.plainPlace(old, edited);
    }
  }
  return { page: null, id, plain, hasOldName };
}

/** Finds a cross reference to an id, also from a document that does not have it. */
function linkTo(id: string, { documents }: ProjectIds): Pick<Place, 'file' | 'line'> | null {
  for (const { fileId, content } of documents) {
    const lines = content?.includes(id) === true ? content.split('\n') : [];
    const index = lines.findIndex((line) => line.split(/<<|xref:/).slice(1).some((link) => xrefAnchorId(link.split(/[,>[]/, 1)[0]) === id));
    if (index !== -1) return { file: fileId, line: index + 1 };
  }
  return null;
}

/** The underscores in a name that can start or end emphasis: those at one of its ends or next to a hyphen, and two together. */
const MARKS = /(?:^|-)_|_(?:-|$)|__/;

/** Where a text goes on behind a blank line: in the cells of a table, and in a block that says itself what is done to it. */
const HAS_LONG_TEXTS = /^[!,:|]={3}|\bsubs=/m;

/** The names in entries and conditions, which stand in no text. */
const IN_NO_TEXT = /^:[^\n:]+:|^(?:ifn?def|endif)::[^\n[]*/gm;

/**
 * Whether the render can take underscores in the name of an attribute for emphasis. It looks for that before it puts in
 * the values: in `{a__b} and {a__b}` it is what stands between the two. With no other underscore around it a reference
 * is shown as any other.
 */
function canBeEmphasis(name: string, { documents }: ProjectIds, pages: ReadonlySet<string>): boolean {
  if (!MARKS.test(name)) return false;
  const reference = `{${name.toLowerCase()}}`;
  const isEnough = (/(?:^|-)_/.test(name) && /_(?:-|$)/.test(name.slice(1))) || name.split('__').length > 2;
  return documents.some(({ fileId, content }) => {
    const text = content?.toLowerCase() ?? '';
    if (!text.includes(reference)) return false;
    const blocks = HAS_LONG_TEXTS.test(text) ? [text] : text.split(/\n[^\n\S]*\n/);
    return blocks.some((block, index) => {
      if (!block.includes(reference)) return false;
      // The text of another file can stand around it.
      const isOpen = block.includes('include::') || (!pages.has(fileId) && (index === 0 || index === blocks.length - 1));
      return isEnough || isOpen || block.replaceAll(IN_NO_TEXT, '').replace(reference, '').includes('_');
    });
  });
}

const KIND_NAMES: Partial<Readonly<Record<FoundUse['kind'], string>>> = { condition: 'the condition', definition: 'the definition', reference: 'the reference' };

/**
 * Judges the rename of an attribute by what it makes of the page and the PDF, before anything is written.
 *
 * @param rename - The project before and after it.
 * @returns What to say about it, or null where it changes nothing but the name.
 */
export async function judgeRename(rename: PlannedRename): Promise<Verdict> {
  const { oldName, newName, before, after, hasValue, taken } = rename;
  const found = await compare(rename);
  if (found === null) return TOO_LARGE;
  const { page, id, plain, hasOldName } = found;
  const at = ({ file, line }: Pick<Place, 'file' | 'line'>): string => `${before.pathOf(file)}, line ${line}`;
  const [old, now] = [oldName.toLowerCase(), newName.toLowerCase()];
  const isOption = before.renderOptions.has(old);
  const isTaken = taken.length > 0 || before.renderOptions.has(now) || isSetByRender(now);
  // All of it at once: whoever says yes to one question would not see the next one.
  const texts: string[] = [];
  if (page !== null) {
    const change = `${at(page)}, would change`;
    const getsValue = before.renderOptions.has(now) || isSetByRender(now) || taken.some(({ kind }) => kind === 'definition');
    if (isOption) return { kind: 'refused', text: `Cannot rename "${oldName}": the project's settings set it, and ${change}. Rename it in the settings and in the documents by hand.` };
    if (isSetByRender(old)) return { kind: 'refused', text: `Cannot rename "${oldName}": every page is made with this attribute, and ${change}.` };
    if (!getsValue || hasValue || hasOldName) return { kind: 'refused', text: `Cannot rename "${oldName}" to "${newName}": ${isTaken ? `"${newName}" is used already, and ` : ''}${change}.${taken.length > 0 ? BY_HAND : ''}` };
    texts.push(`"${oldName}" has no value anywhere. As "${newName}" it gets one, and ${at(page)}, changes.`);
  }
  const special = [oldName, newName].find((name) => hasMeaningOfItsOwn(name));
  if (special !== undefined) texts.push(`"${special}" has a meaning of its own in Asciidoctor or in the PDF. The page or the PDF can change in a way that is not checked here.`);
  const pages = new Set(rename.documents);
  const marked = ([[oldName, before], [newName, after]] as const).find(([name, project]) => canBeEmphasis(name, project, pages));
  if (marked !== undefined) texts.push(`Asciidoctor can take the underscores in "${marked[0]}" for emphasis. The page or the PDF can change in a way that is not checked here.`);
  if (id !== null) {
    const link = linkTo(id.old, after);
    const what = id.event === 'heading' ? 'The id of the title in' : 'The id in';
    texts.push(`${what} ${at(id.place)}, changes from \`${id.old}\` to \`${id.now}\`. ${link === null ? 'Links to it from outside this project will stop working.' : `The link to it in ${at(link)}, will stop working.`}`);
  }
  if (plain !== null) texts.push(`${at(plain)}, uses "${oldName}" in one setting of the conditions and shows it as plain text in another. That text changes too.`);
  // The value it gets says that already.
  if (page === null && taken.length > 0) {
    const [first] = taken;
    const places = taken.length === 1 ? 'in' : `in ${taken.length} places, for example in`;
    texts.push(`"${newName}" is used already, ${places} ${KIND_NAMES[first.kind]} in ${at(first)}. After this you cannot tell the two apart.`);
  } else if (page === null && before.renderOptions.has(now)) texts.push(`"${newName}" is set in the project's settings already. After this you cannot tell the two apart.`);
  return texts.length === 0 ? null : { kind: 'question', text: `${texts.join(' ')} Rename anyway?` };
}

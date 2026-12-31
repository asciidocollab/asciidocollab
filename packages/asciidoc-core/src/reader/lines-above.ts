import { BlockAttributes } from './block-attributes';
import { IMAGE_FOLDER } from './attribute-uses';
import type { DocumentAttributes } from './document-attributes';
import { asShown } from './entities';
import { readEntryName, readKeptName } from './entry-names';
import { stepsOfValue } from './entry-values';
import { anchorAtEndOf, attributeListOf, blockAnchorOf, blockTitleOf, entryOf, isCommentFence, isLineComment, titleOf, type EntryLine, type TitleLine } from './line-grammar';
import type { LineReader } from './line-reader';
import { partOf, type SourceLine } from './source-line';
import type { NotedText } from './noted-text';
import { placeOf, type Changeable, type HeadingEvent, type UseEvent } from './structure';
import type { StructureRecorder } from './structure-recorder';
import { plainTitle, sectionId } from './section-id';
import { NORMAL_SUBSTITUTIONS, type Substitution } from './substitutions';

/** What the header and the body of a document share. */
export interface DocumentContext {
  /** As conditions see them. */
  readonly attributes: DocumentAttributes;
  /** Learns what is found. */
  readonly recorder: StructureRecorder;
  /** Whether the document is an AsciiDoc cell of a table. */
  readonly isNested: boolean;
}

/** A title at the line that is next. */
export interface TitleAhead extends TitleLine {
  /** The line it stands on. */
  readonly line: SourceLine;
}

/** A title that was read. */
export interface ReadTitle {
  /** The id above it or at its end, or null for none. */
  readonly id: string | null;
  /** Its text, without an anchor at its end. */
  readonly text: string;
  /** Where that stands. */
  readonly written: readonly SourceLine[];
  /** What was noted of it, or null where it stands in no file. */
  readonly noted: NotedText | null;
}

/** What in a title can change an attribute. */
const CAN_SET = /\{|footnote/;

/** Reads what stands above blocks and titles: entries, attribute lists, anchors, block titles and comments. */
export class LinesAboveReader {
  /** The lines that give an attribute a value with an image in it, whose folder is not known yet. */
  private withImages: Array<Changeable<UseEvent>> = [];

  /**
   * Gets ready for one document.
   *
   * @param context - What its header and body share.
   */
  constructor(private readonly context: DocumentContext) {}

  /**
   * Reads the lines above a block and the blank lines between them (`Parser.parseBlockMetadataLines`).
   *
   * @param reader - Stands at the first of them.
   * @param above - Learns what they say.
   * @param isTextOnly - Whether they stand below the text of a list item, where only comments and brackets count.
   * @returns The line below them, which is the next one; undefined when the text ends with them.
   */
  read(reader: LineReader, above: BlockAttributes, isTextOnly = false): SourceLine | undefined {
    for (;;) {
      const line = this.readOn(reader, above, isTextOnly);
      if (line !== null) return line;
      reader.skipBlankLines();
    }
  }

  /**
   * Reads them up to the next long run of blank lines.
   *
   * @param reader - Stands at the first of them.
   * @param above - Learns what they say.
   * @param isTextOnly - Whether only attribute lists and line comments can stand there.
   * @returns What {@link LinesAboveReader.read} gives, or null in such a run, where more of them can follow.
   */
  readOn(reader: LineReader, above: BlockAttributes, isTextOnly = false): SourceLine | null | undefined {
    let line = this.reach(reader);
    while (line !== undefined && this.takes(reader, line, above, isTextOnly)) {
      reader.take();
      if (!reader.skipsBlankLines()) return null;
      line = this.reach(reader);
    }
    return line;
  }

  /** Whether the values of the entries so far have images, whose folder is known at the next block only. */
  get hasImagesToPlace(): boolean {
    return this.withImages.length > 0;
  }

  /** The next line, at which a block or something above it starts. */
  private reach(reader: LineReader): SourceLine | undefined {
    const line = reader.peek();
    if (line !== undefined) this.context.recorder.reach(line, this.context.attributes.levelOffset);
    return line;
  }

  /** Reads the entries in the header and the comments around them (`Parser.processAttributeEntries`). */
  readHeaderEntries(reader: LineReader): void {
    for (this.takeComments(reader); ; this.takeComments(reader)) {
      const line = this.reach(reader);
      const entry = line === undefined ? null : entryOf(line.text);
      if (line === undefined || entry === null) return;
      this.readEntry(reader, line, entry, null);
      reader.take();
    }
  }

  /**
   * The title the next line holds, unless the style above it makes it one of no section (`Parser.isNextLineSection`).
   *
   * @param reader - Stands at the line.
   * @param above - What stands above it.
   * @returns The title, or null.
   */
  titleAhead(reader: LineReader, above: BlockAttributes): TitleAhead | null {
    if (above.style === 'discrete' || above.style === 'float') return null;
    const line = reader.peek();
    if (line === undefined) return null;
    // Asciidoctor looks at the line below each time. For a title with a marker that only counts where the title sets
    // something, as the conditions between the two are decided before it does.
    const marked = CAN_SET.test(line.text) ? null : titleOf(line.text, undefined);
    const title = marked ?? titleOf(line.text, reader.peekBelow(above.style === 'comment')?.text);
    return title && { ...title, line };
  }

  /** What the references in a text are replaced with. Only a `{set:}` or a counter changes any of it. */
  private attributesFor(text: string, attributes = this.context.attributes): DocumentAttributes {
    return text.includes('{') && text.includes(':') ? attributes.copy() : attributes;
  }

  /**
   * Replaces the attribute references in a title, and counts nothing by that.
   *
   * @param text - As it is written.
   * @param seen - The attributes it sees; those of the lines around it by default.
   * @returns What the page has for it here, with its markup and without.
   */
  titlesFor(text: string, seen?: DocumentAttributes): Pick<HeadingEvent, 'shownTitle' | 'namedTitle'> {
    return { namedTitle: asShown(text.includes('{') ? this.attributesFor(text, seen).substitute(text) : text), shownTitle: plainTitle(text, this.attributesFor(text, seen)) };
  }

  /**
   * Takes a title and notes the heading (`Parser.parseSectionTitle`).
   *
   * @param reader - Stands at its line.
   * @param title - What {@link titleAhead} found.
   * @param above - What stands above it, whose id goes before one at the end of the title.
   * @param role - What it is the title of.
   * @param level - Its level in the render.
   * @param waiting - What it sees where the render replaces its references only after all has been read, and makes no id.
   * @returns What it says. What the title of a document uses is known at the end of the header.
   */
  readTitle(reader: LineReader, title: TitleAhead, above: BlockAttributes, role: HeadingEvent['role'], level: number, waiting?: DocumentAttributes): ReadTitle {
    const { recorder, isNested, attributes } = this.context;
    const { line } = title;
    recorder.mark(reader.take(), 'title');
    if (title.isUnderlined) recorder.mark(reader.take(), 'underline');
    // The render takes the anchor off the title of a document, but gives nothing the id.
    const anchor = above.id === null || role === 'document' ? anchorAtEndOf(title.text) : null;
    const text = anchor?.title ?? title.text;
    const place = placeOf(line, title.start, title.start + text.length);
    const written = [partOf(line, title.start, title.start + text.length)];
    const id = above.id?.id ?? anchor?.id ?? null;
    if (place === null) return { id, text, written, noted: null };
    // The render replaces the references of a title at once, so that a `{set:}` in it counts for the lines below, and so
    // does a footnote. One of a section waits when nobody needs an id made of it.
    const isIdMade = role !== 'document' && id === null && attributes.has('sectids');
    const isReadAtOnce = role !== 'document' && (role === 'discrete' || isIdMade || Boolean(id));
    const isWaiting = !isReadAtOnce && waiting !== undefined && id === null;
    let seen = attributes;
    if (isWaiting) seen = waiting;
    else if (role === 'section' && id === '') seen = attributes.inLateTitles;
    const made = isIdMade || (isReadAtOnce && text.includes('{')) ? sectionId(text, this.attributesFor(text), attributes) : null;
    recorder.add({
      type: 'heading', role, level, writtenLevel: title.level, title: text, ...this.titlesFor(text, seen), place, isUnderlined: title.isUnderlined, id, reference: anchor?.reference || above.get('reftext') || null, madeId: isIdMade ? made : null, copies: recorder.copies, isTarget: true, isNested,
    });
    const uses = recorder.usesIn(written, seen, NORMAL_SUBSTITUTIONS);
    // One of no section can get an empty id, which no other block has then.
    const isEmptyId = role === 'discrete' && made?.id === '';
    if (isEmptyId) attributes.takeId('');
    if (isEmptyId || (role !== 'document' && (id || made?.id))) recorder.noteId();
    if (isReadAtOnce || isWaiting) seen.carryOut(written);
    const noted = recorder.addMarkup({ substitutions: NORMAL_SUBSTITUTIONS, isNested, written, ...uses, ...(role === 'document' && { lines: written }) });
    const idPlace = anchor === null ? null : placeOf(line, title.start + anchor.start, title.start + anchor.start + anchor.id.length);
    if (anchor !== null && idPlace !== null) recorder.add({ type: 'anchor', id: anchor.id, reference: null, place: idPlace, isTarget: role !== 'document' || (above.id === null && !isNested), isNested });
    return { id, text, written, noted };
  }

  /** Takes in one line, which is left with the reader. An entry or a comment block leaves its last one. */
  private takes(reader: LineReader, line: SourceLine, above: BlockAttributes, isTextOnly: boolean): boolean {
    const { text } = line;
    if (text.startsWith('[')) return this.takesBrackets(line, above);
    if (text.startsWith('/')) return this.takesComment(reader, line, isTextOnly);
    if (isTextOnly) return false;
    if (text.startsWith('.') && blockTitleOf(text) !== null) {
      above.title = partOf(line, 1);
      this.context.recorder.mark(line, 'block-title');
      return true;
    }
    const entry = entryOf(text);
    if (entry === null) return false;
    this.readEntry(reader, line, entry, above);
    return true;
  }

  private takesBrackets(line: SourceLine, above: BlockAttributes): boolean {
    const { recorder, attributes } = this.context;
    if (line.text.startsWith('[[')) {
      const anchor = blockAnchorOf(line.text);
      if (anchor === null) return false;
      recorder.addUses(line, attributes);
      above.setAnchor(line, anchor, attributes);
    } else {
      const list = attributeListOf(line.text);
      if (list === null) return false;
      recorder.addUses(line, attributes);
      above.addList(line, 1, list, attributes);
    }
    recorder.mark(line, 'attributes');
    return true;
  }

  private takesComment(reader: LineReader, line: SourceLine, isTextOnly: boolean): boolean {
    const { recorder } = this.context;
    if (isLineComment(line.text)) {
      recorder.mark(line, 'comment');
      return true;
    }
    if (isTextOnly || !isCommentFence(line.text)) return false;
    reader.take();
    const { lines, last } = reader.takeUntil({ terminator: line.text, isAsWritten: true, keepsComments: true });
    this.noteComments([line, ...lines], [[line, last]]);
    if (last !== undefined) {
      recorder.mark(last, 'comment');
      reader.putBack([last]);
    }
    return true;
  }

  private takeComments(reader: LineReader): void {
    const { lines, blocks } = reader.takeComments();
    this.noteComments(lines, blocks);
  }

  private noteComments(lines: readonly SourceLine[], blocks: ReadonlyArray<readonly [SourceLine, SourceLine | undefined]>): void {
    const { recorder } = this.context;
    recorder.markAll(lines, 'comment');
    for (const [fence, last] of blocks) recorder.addFenced(fence, { context: 'comment', terminator: fence.text }, last);
  }

  /** Reads an entry with the lines its value is wrapped over (`Parser.processAttributeEntry`). */
  private readEntry(reader: LineReader, first: SourceLine, entry: EntryLine, above: BlockAttributes | null): void {
    const { recorder, attributes, isNested } = this.context;
    const mark = entry.value.slice(-2);
    let last = first;
    recorder.mark(first, 'entry');
    let isOpen = mark === ' \\' || mark === ' +';
    // In parts, of which only the end is looked at: a value can be wrapped over very many lines.
    const start = isOpen ? entry.value.slice(0, -2).trimEnd() : entry.value;
    const parts = [start];
    const written = [partOf(first, entry.name.length + 2)];
    let end = start.slice(-2);
    while (isOpen) {
      reader.take();
      const line = reader.peek();
      if (line === undefined || line.text === '') break;
      recorder.mark(line, 'entry');
      written.push(line);
      last = line;
      const text = line.text.trimStart();
      isOpen = text.endsWith(mark);
      const part = (end === ' +' ? '\n' : ' ') + (isOpen ? text.slice(0, -2).trimEnd() : text);
      parts.push(part);
      end = (end + part).slice(-2);
    }
    const value = parts.join('');
    const { name, isUnset } = readEntryName(entry.name);
    const place = placeOf(first);
    const namePlace = placeOf(first, entry.name.startsWith('!') ? 2 : 1, 1 + entry.name.length - (entry.name.endsWith('!') ? 1 : 0));
    if (place !== null && namePlace !== null) recorder.add({ type: 'entry', name, namePlace, value: isUnset ? null : value, place, end: placeOf(last) ?? place, isNested, ...(!isNested && !attributes.isInHeader && { isInBody: true }) });
    if (!isUnset) this.noteValue(written, { steps: stepsOfValue(name, value), isRead: attributes.takesEntry(readKeptName(entry.name).name) });
    const stored = attributes.store(entry.name, value);
    if (stored === null) return;
    recorder.noteGrowth((stored.value?.length ?? 0) - value.length);
    above?.entries.push(stored);
    recorder.starts?.wait(stored);
  }

  /**
   * Notes what lines use that give an attribute its value.
   *
   * @param lines - The lines, at least one.
   * @param value - What becomes of it.
   * @param value.steps - What is done to it at once; its references are replaced by default.
   * @param value.isRead - Whether the attribute takes the value.
   */
  noteValue(lines: readonly SourceLine[], { steps, isRead }: { readonly steps?: readonly Substitution[]; readonly isRead: boolean }): void {
    const event = this.context.recorder.addValue(lines, this.context.attributes, isRead, steps);
    if (event !== null) this.withImages.push(event);
    // What the value keeps of them is replaced where a list or another entry names the attribute.
    if (steps?.includes('attributes') === false) this.context.recorder.addValue(lines, this.context.attributes, false);
  }

  /**
   * Notes where the images in the values so far are looked for. They show up where a text names the attribute, so that
   * they take the folder the text sees below the entries.
   *
   * @param shown - What the text sees there.
   */
  placeImages(shown: DocumentAttributes): void {
    if (this.withImages.length === 0) return;
    const folders = { html: shown.get(IMAGE_FOLDER) ?? '', pdf: shown.getInPdf(IMAGE_FOLDER) ?? '' };
    for (const event of this.withImages) event.folders = folders;
    this.withImages = [];
  }
}

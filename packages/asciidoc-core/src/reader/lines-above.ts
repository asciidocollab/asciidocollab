import { BlockAttributes } from './block-attributes';
import { asShown, readEntryName, type DocumentAttributes } from './document-attributes';
import { anchorAtEndOf, attributeListOf, blockAnchorOf, blockTitleOf, entryOf, isCommentFence, isLineComment, titleOf, type EntryLine, type TitleLine } from './line-grammar';
import type { LineReader } from './line-reader';
import { partOf, type SourceLine } from './source-line';
import { placeOf, type HeadingEvent, type StructureRecorder } from './structure';
import { plainTitle, sectionId } from './section-id';
import { NORMAL_SUBSTITUTIONS } from './substitutions';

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

/** What in a title can change an attribute. */
const CAN_SET = /\{|footnote/;

/** Reads what stands above blocks and titles: entries, attribute lists, anchors, block titles and comments. */
export class LinesAboveReader {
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
    let line = this.reach(reader);
    while (line !== undefined && this.takes(reader, line, above, isTextOnly)) {
      reader.take();
      reader.skipBlankLines();
      line = this.reach(reader);
    }
    return line;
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
  private attributesFor(text: string): DocumentAttributes {
    const { attributes } = this.context;
    return text.includes('{') && text.includes(':') ? attributes.copy() : attributes;
  }

  /**
   * Replaces the attribute references in a title, and counts nothing by that.
   *
   * @param text - As it is written.
   * @returns What the page has for it here, with its markup and without.
   */
  titlesFor(text: string): Pick<HeadingEvent, 'shownTitle' | 'namedTitle'> {
    return { namedTitle: asShown(text.includes('{') ? this.attributesFor(text).substitute(text) : text), shownTitle: plainTitle(text, this.attributesFor(text)) };
  }

  /**
   * Takes a title and notes the heading (`Parser.parseSectionTitle`).
   *
   * @param reader - Stands at its line.
   * @param title - What {@link titleAhead} found.
   * @param above - What stands above it, whose id goes before one at the end of the title.
   * @param role - What it is the title of.
   * @param level - Its level in the render.
   * @returns The text of the title, without an anchor at its end.
   */
  readTitle(reader: LineReader, title: TitleAhead, above: BlockAttributes, role: HeadingEvent['role'], level: number): string {
    const { recorder, isNested, attributes } = this.context;
    const { line } = title;
    recorder.mark(reader.take(), 'title');
    if (title.isUnderlined) recorder.mark(reader.take(), 'underline');
    // The render takes the anchor off the title of a document, but gives nothing the id.
    const anchor = above.id === null || role === 'document' ? anchorAtEndOf(title.text) : null;
    const text = anchor?.title ?? title.text;
    const place = placeOf(line, title.start, title.start + text.length);
    if (place === null) return text;
    const id = above.id?.id ?? anchor?.id ?? null;
    // The render replaces the references of a title at once, so that a `{set:}` in it counts for the lines below, and so
    // does a footnote. One of a section waits when nobody needs an id made of it.
    const isIdMade = role !== 'document' && id === null && attributes.has('sectids');
    const isReadAtOnce = role !== 'document' && (role === 'discrete' || isIdMade || Boolean(id));
    const made = isIdMade || (isReadAtOnce && text.includes('{')) ? sectionId(text, this.attributesFor(text), attributes) : null;
    recorder.add({
      type: 'heading', role, level, writtenLevel: title.level, title: text, ...this.titlesFor(text), place, isUnderlined: title.isUnderlined, id, reference: anchor?.reference || above.get('reftext') || null, madeId: isIdMade ? made : null, copies: recorder.copies, isTarget: true, isNested,
    });
    const written = [partOf(line, title.start, title.start + text.length)];
    recorder.addMarkup(role === 'document' ? written : attributes.linesShown(written), NORMAL_SUBSTITUTIONS, isNested, attributes, written);
    const idPlace = anchor === null ? null : placeOf(line, title.start + anchor.start, title.start + anchor.start + anchor.id.length);
    if (anchor !== null && idPlace !== null) recorder.add({ type: 'anchor', id: anchor.id, reference: null, place: idPlace, isTarget: role !== 'document' || (above.id === null && !isNested), isNested });
    if (isReadAtOnce) attributes.carryOut(written);
    return text;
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
      above.setAnchor(line, anchor, attributes);
    } else {
      const list = attributeListOf(line.text);
      if (list === null) return false;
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
    let end = start.slice(-2);
    while (isOpen) {
      reader.take();
      const line = reader.peek();
      if (line === undefined || line.text === '') break;
      recorder.mark(line, 'entry');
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
    if (place !== null && namePlace !== null) recorder.add({ type: 'entry', name, namePlace, value: isUnset ? null : value, place, end: placeOf(last) ?? place, isNested });
    const stored = attributes.store(entry.name, value);
    if (stored !== null) above?.entries.push(stored);
  }
}

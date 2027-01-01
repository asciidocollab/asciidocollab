import { BlockAttributes } from './block-attributes';
import { IMAGE_FOLDER } from './attribute-uses';
import type { DocumentAttributes } from './document-attributes';
import { readEntryName, readKeptName } from './entry-names';
import { stepsOfValue } from './entry-values';
import {
  attributeListOf,
  blockAnchorOf,
  blockTitleOf,
  entryOf,
  isCommentFence,
  isLineComment,
  type EntryLine,
} from './line-grammar';
import type { LineReader } from './line-reader';
import { partOf, type SourceLine } from './source-line';
import { placeOf, type Changeable, type UseEvent } from './structure';
import type { StructureRecorder } from './structure-recorder';
import type { Substitution } from './substitutions';

/** What the header and the body of a document share. */
export interface DocumentContext {
  /** As conditions see them. */
  readonly attributes: DocumentAttributes;
  /** Learns what is found. */
  readonly recorder: StructureRecorder;
  /** Whether the document is an AsciiDoc cell of a table. */
  readonly isNested: boolean;
}

/** The value of an entry with the lines it is wrapped over. */
interface WrappedValue {
  /** What gives the attribute its value, as it is written. */
  readonly written: readonly SourceLine[];
  /** The value, with the lines joined. */
  readonly value: string;
  /** The line it ends on. */
  readonly last: SourceLine;
}

/** A line of a wrapped value without what says that it goes on below. */
const withoutMark = (text: string): string => text.slice(0, -2).trimEnd();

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
    const { recorder, attributes } = this.context;
    const { written, value, last } = this.takeWrapped(reader, first, entry);
    const { name, isUnset } = readEntryName(entry.name);
    this.noteEntry(first, last, entry.name, { name, value: isUnset ? null : value });
    if (!isUnset) {
      const isRead = attributes.takesEntry(readKeptName(entry.name).name);
      this.noteValue(written, { steps: stepsOfValue(name, value), isRead });
    }
    const stored = attributes.store(entry.name, value);
    if (stored === null) return;
    recorder.noteGrowth((stored.value?.length ?? 0) - value.length);
    above?.entries.push(stored);
    recorder.starts?.wait(stored);
  }

  /** Takes the lines that the value of an entry is wrapped over, all but the last one. */
  private takeWrapped(reader: LineReader, first: SourceLine, entry: EntryLine): WrappedValue {
    const { recorder } = this.context;
    recorder.mark(first, 'entry');
    const written = [partOf(first, entry.name.length + 2)];
    const mark = entry.value.slice(-2);
    if (mark !== ' \\' && mark !== ' +') return { written, value: entry.value, last: first };
    let last = first;
    const start = withoutMark(entry.value);
    // In parts, of which only the end is looked at: a value can be wrapped over very many lines.
    const parts = [start];
    let end = start.slice(-2);
    let isOpen = true;
    while (isOpen) {
      reader.take();
      const line = reader.peek();
      if (line === undefined || line.text === '') break;
      recorder.mark(line, 'entry');
      written.push(line);
      last = line;
      const text = line.text.trimStart();
      isOpen = text.endsWith(mark);
      const part = (end === ' +' ? '\n' : ' ') + (isOpen ? withoutMark(text) : text);
      parts.push(part);
      end = (end + part).slice(-2);
    }
    return { written, value: parts.join(''), last };
  }

  private noteEntry(
    first: SourceLine,
    last: SourceLine,
    written: string,
    { name, value }: { readonly name: string; readonly value: string | null },
  ): void {
    const { recorder, attributes, isNested } = this.context;
    const place = placeOf(first);
    const nameEnd = written.length + (written.endsWith('!') ? 0 : 1);
    const namePlace = placeOf(first, written.startsWith('!') ? 2 : 1, nameEnd);
    if (place === null || namePlace === null) return;
    const isInBody = !isNested && !attributes.isInHeader;
    const end = placeOf(last) ?? place;
    recorder.add({ type: 'entry', name, namePlace, value, place, end, isNested, ...(isInBody && { isInBody }) });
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

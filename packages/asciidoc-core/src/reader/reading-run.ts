import { BlockReader, type BlockReaderContext, type BodyState, type StopCheck } from './block-reader';
import { NO_ANSWERS } from './conditions';
import { DocumentAttributes, type AnswerSource } from './document-attributes';
import type { ValuesAhead } from './text-body';
import type { DocumentText } from './document-text';
import type { FileStarts } from './file-starts';
import { LineReader } from './line-reader';
import type { Mark } from './mark';
import { IncludedFiles, Preprocessor, type SourcePlace } from './preprocessor';
import type { ReadOptions } from './read-options';
import type { SourceLine } from './source-line';
import type { Spent } from './spent';
import type { Pace } from './steps';
import { StructureRecorder } from './structure-recorder';

/** What a run through a document goes on from, and who follows it. */
export interface RunStart {
  /** Where to go on, or null for the first line. */
  readonly mark: Mark | null;
  /** What was used of the limits above that place, which the run adds to. */
  readonly spent: Spent;
  /** Counts what is read. */
  readonly pace: Pace;
  /** What the render carries out before the text, where an earlier reading has found it. */
  readonly ahead: ValuesAhead | null;
  /**
   * Learns of each attribute and comparison that is looked for.
   *
   * @param name - The name of the attribute, or the text of the comparison.
   */
  readonly look: (name: string) => void;
  /** Told where the included files start, if anybody wants to know. */
  readonly starts?: FileStarts;
}

/** A place between two blocks where a run can be left and gone on with. */
export interface RunPlace extends SourcePlace {
  /** The line that was looked at and is read next. Null where only directives were read since the last block. */
  readonly held: SourceLine | null;
}

/** The attributes before the first line. */
const attributesOf = (
  { attributes = new Map(), locked = new Set(), unset = new Set(), startInText }: ReadOptions,
  answers?: AnswerSource,
): DocumentAttributes =>
  DocumentAttributes.ofDocument(attributes, locked, unset, { answers, isPart: startInText !== undefined });

/**
 * Whether the render leaves out what stands above a document between two lines of `---`.
 *
 * @param options - What the document is read with.
 */
export const skipsFrontMatter = (options: ReadOptions): boolean => attributesOf(options).has('skip-front-matter');

/** Goes once through a document, or from a place in it to its end. */
export class ReadingRun {
  readonly recorder: StructureRecorder;
  readonly source: Preprocessor;
  private readonly context: BlockReaderContext;
  private readonly reader: LineReader;
  private readonly mark: Mark | null;

  /**
   * Gets ready, and reads nothing yet.
   *
   * @param text - The document.
   * @param options - What it is read with.
   * @param start - Where to start.
   */
  constructor(private readonly text: DocumentText, private readonly options: ReadOptions, { mark, spent, pace, ahead, look, starts }: RunStart) {
    const { answers: given = NO_ANSWERS, answersAreAttributes = false, resolveInclude = () => 'unavailable' } = options;
    const find = (name: string, isFound: boolean): boolean | string | undefined => {
      look(name);
      return isFound ? given.get(name) : undefined;
    };
    const inText: AnswerSource = { get: (name) => find(name, answersAreAttributes) };
    this.mark = mark && { ...mark, shown: mark.shown.copy(inText) };
    this.recorder = new StructureRecorder(text.file, spent, starts);
    this.context = {
      attributes: mark === null ? attributesOf(options, inText) : mark.attributes.copy(inText),
      recorder: this.recorder,
      resolveInclude,
      files: options.onlyEffects ?? text.files,
      areShort: options.onlyEffects !== undefined,
      spent,
      mostTaken: options.mostTaken,
      pace,
      included: new IncludedFiles(mark?.included),
      answers: { get: (name) => find(name, true) },
      isNested: false,
      depth: 0,
      ahead,
      startInText: options.startInText,
    };
    this.source = new Preprocessor(text.lines, this.context);
    this.reader = new LineReader(this.source);
    if (mark !== null) this.goTo(mark);
    else if (text.frontMatter !== null) {
      this.recorder.markAll(text.all.slice(0, text.skipped), 'unread');
      this.context.attributes.setFromHeader('front-matter', text.frontMatter);
    }
  }

  private goTo({ document, files, regions, last, held, recorded }: Mark): void {
    this.source.goTo({ document: { ...document, lines: this.text.lines }, files, regions, last });
    if (held !== null) this.reader.putBack([held]);
    this.recorder.goOnFrom(recorded, files);
  }

  /**
   * Reads on to the end, with a pause after some thousand lines each. None comes within the header, within a block that
   * is joined to a list item, and in a run of attribute entries, attribute lists or comments, where ten thousand lines take some ms.
   *
   * @param isEnd - Asked at each place between two blocks of the body.
   * @returns The attributes conditions see at the end, and those the text sees.
   */
  *read(isEnd?: StopCheck): Generator<void, Pick<BodyState, 'shown'> & Pick<Mark, 'attributes'>> {
    const blocks = new BlockReader(this.context);
    const shown = yield* this.mark === null
      ? blocks.readDocument(this.reader, this.options.start !== 'chapter', isEnd)
      : blocks.goOn(this.reader, this.mark, isEnd);
    return { attributes: this.context.attributes, shown };
  }

  /** The file that was included last. */
  get included(): Mark['included'] {
    return this.context.included.last;
  }

  /** How often a file was included so far. */
  timesOf(file: string): number {
    return this.context.included.timesOf(file);
  }

  /** Where the run is, or null where more than the place would be needed to go on from there. */
  get place(): RunPlace | null {
    const held = this.reader.onlyHeld;
    const place = held === null && !this.reader.isEmpty ? null : this.source.placeBetween(held);
    // The first section of a man page can be put back line by line: no line has the index it had then.
    if (place === null || place.document.lines !== this.text.lines) return null;
    if (held === null) return { ...place, held };
    // At the end of a document more can have been looked at than the line: nobody who goes on from here would come to it.
    const { name, repeat, lines, at } = place.files.at(-1) ?? place.document;
    return held.file === name && (held.repeat ?? 0) === repeat && lines.at(at - 1)?.number === held.number ? { ...place, held } : null;
  }

  /**
   * Remembers all that decides how the lines below are read.
   *
   * @param place - Where the run is.
   * @param state - What the blocks above have left.
   * @param above - An older mark, which shares its attributes with this one where they are the same.
   * @returns All that is needed to go on from there in another text.
   */
  markAt({ document, files, regions, last, held }: RunPlace, { shown, introductions, preamble }: BodyState, above: Mark | null): Mark {
    const { attributes } = this.context;
    return {
      // The line that is held, or the include that has brought it: a line put in right below that one stands in this part.
      from: held === null ? document.at : document.at - 1,
      document: { ...document, lines: [] }, files, regions, last, held, included: this.included, recorded: this.recorder.stateWith(files),
      attributes: above?.attributes.isSameAs(attributes) ? above.attributes : attributes.snapshot(),
      shown: above?.shown.isSameAs(shown) ? above.shown : shown.snapshot(),
      introductions: introductions.copy(), preamble: preamble.copy(),
    };
  }
}

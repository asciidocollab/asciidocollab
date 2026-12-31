import type { BlockAttributes } from './block-attributes';
import type { BlockStarter } from './block-starter';
import { ADMONITIONS, CODE, TEXT, type TextContent } from './block-styles';
import type { BlockText, TextContext } from './block-text';
import { fenceOf, isAnyItem, isAttributeLine, isIndented, type ListType } from './line-grammar';
import type { LineLimit, LineReader, TakenLines } from './line-reader';
import { partOf, type SourceLine } from './source-line';

/** Where a paragraph stands, as far as it changes how it is read. */
export interface ParagraphPosition {
  /** Right under a list item without a text so far, where nearly everything is that text. */
  readonly isTextOnly: boolean;
  /** The kind of the list whose item it stands in, right below another line. */
  readonly list: ListType | null;
  /** Whether it becomes part of the text of the list item. */
  readonly isFolded: boolean;
}

/** Reads the blocks between two fences, or those of a quotation. */
export type InnerBlocksReader = (lines: readonly SourceLine[]) => Generator<void, void>;

const ADMONITION_START = new RegExp(String.raw`^(?:${[...ADMONITIONS].join('|')}):[ \t]+`);

/** What starts the last line of a quotation, which says who said it. */
const CREDIT_START = '-- ';

/** The text of a line in a quotation as in Markdown, without the mark before it. */
function withoutMark(line: SourceLine): SourceLine {
  if (line.text === '>') return partOf(line, 1);
  return line.text.startsWith('> ') ? partOf(line, 2) : line;
}

/** Reads paragraphs, and the blocks of another kind that look like one. */
export class ParagraphReader {
  /**
   * Gets ready for one document.
   *
   * @param context - Where to note what is found, and the pace.
   * @param text - Notes their text.
   * @param starter - Notes what stands above them.
   * @param readBlocks - Reads what stands in a quotation.
   */
  constructor(
    private readonly context: TextContext,
    private readonly text: BlockText,
    private readonly starter: BlockStarter,
    private readonly readBlocks: InnerBlocksReader,
  ) {}

  /**
   * Takes the lines of a paragraph (`Parser.readParagraphLines`).
   *
   * @param reader - Stands at the first of them.
   * @param list - The kind of the list whose item it stands in, whose next item ends it.
   * @param limit - What else is different from any other paragraph.
   * @returns The lines.
   */
  *take(reader: LineReader, list: ListType | null, limit: LineLimit = {}): Generator<void, TakenLines> {
    const stop = (line: SourceLine): boolean => {
      if (line.isJoint === true && line.text === '') return true;
      return fenceOf(line.text) !== null || isAttributeLine(line.text) || (list !== null && isAnyItem(line.text));
    };
    const taken = yield* reader.takeUntilInSteps({ stopsAtJoint: true, stop, ...limit });
    this.context.recorder.markAll(taken.comments, 'comment');
    return taken;
  }

  /**
   * Reads one without a style of another block.
   *
   * @param reader - Stands at its first line.
   * @param first - That line.
   * @param above - What stands above it.
   * @param position - Where it stands.
   * @returns Whether it is still a paragraph, which a list item can take into its text.
   */
  *read(
    reader: LineReader,
    first: SourceLine,
    above: BlockAttributes,
    position: ParagraphPosition,
  ): Generator<void, 'paragraph' | 'other'> {
    const { isTextOnly, list, isFolded } = position;
    if (isIndented(first.text) && above.style !== 'normal') {
      const { lines } = yield* this.take(reader, list, { keepsComments: !isTextOnly });
      const isText = isTextOnly || list === 'dlist';
      yield* this.finish(lines, above, isText ? TEXT : CODE, isText && isFolded);
      return isText ? 'paragraph' : 'other';
    }
    const { lines } = yield* this.take(reader, list);
    if (!isTextOnly && (yield* this.readsAsOther(lines, above))) return 'other';
    yield* this.finish(lines, above, TEXT, isFolded);
    yield* this.text.noteAnchors(lines, above);
    return 'paragraph';
  }

  private *finish(
    lines: readonly SourceLine[],
    above: BlockAttributes,
    content: TextContent,
    isFolded = false,
  ): Generator<void, void> {
    this.starter.start(above, { isFolded });
    yield* isFolded ? this.text.goOnWithItem(lines) : this.text.add(lines, content, above.get('subs'));
  }

  /** Reads one that is a block of another kind by how it starts: an admonition, or a quote as in Markdown or in `"`. */
  private *readsAsOther(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, boolean> {
    const [first, ...others] = lines;
    const label = ADMONITION_START.exec(first.text)?.[0];
    if (label !== undefined) {
      this.context.recorder.mark(first, 'text');
      yield* this.finish([partOf(first, label.length), ...others], above, TEXT);
      yield* this.text.noteAnchors(lines, above);
      return true;
    }
    if (first.text.startsWith('> ')) {
      yield* this.readMarkdownQuote(lines, above);
      yield* this.text.noteAnchors(lines, above);
      return true;
    }
    return first.text.startsWith('"') && (yield* this.readsAsQuote(lines, above));
  }

  private *readMarkdownQuote(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, void> {
    this.starter.start(above);
    this.context.recorder.markAll(lines, 'text');
    const quoted = lines.map((line) => withoutMark(line));
    const last = quoted.at(-1);
    const credit = last?.text.startsWith(CREDIT_START) === true ? last : null;
    yield* this.readBlocks(credit === null ? quoted : quoted.slice(0, -1));
    if (credit === null) this.text.addAttribution(above, false);
    else this.text.addCredit(credit);
  }

  private *readsAsQuote(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, boolean> {
    const credit = lines.at(-1);
    const last = lines.at(-2);
    if (credit === undefined || last === undefined) return false;
    if (!credit.text.startsWith(CREDIT_START) || !last.text.endsWith('"')) return false;
    this.context.recorder.markAll(lines, 'text');
    const withoutEnd = [...lines.slice(0, -2), partOf(last, 0, last.text.length - 1)];
    const quoted = withoutEnd.map((line, index) => (index === 0 ? partOf(line, 1) : line));
    yield* this.finish(quoted, above, TEXT);
    this.text.addCredit(credit);
    yield* this.text.noteAnchors(lines.slice(0, -1), above);
    return true;
  }
}

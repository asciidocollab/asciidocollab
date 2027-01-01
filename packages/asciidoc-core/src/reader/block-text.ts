import { anchorsIn, leadingAnchorOf } from './anchor-labels';
import type { BlockAttributes } from './block-attributes';
import type { TextContent } from './block-styles';
import type { DocumentAttributes } from './document-attributes';
import { asShown } from './entities';
import type { FileStarts } from './file-starts';
import type { DocumentContext } from './lines-above';
import type { TextToNote } from './noted-text';
import { partOf, type SourceLine } from './source-line';
import { inOneGo, inParts, Pace } from './steps';
import type { LineKind } from './structure';
import { NORMAL_SUBSTITUTIONS, resolveSubstitutions, type Substitution } from './substitutions';

/** What the text of the blocks of a document needs. */
export interface TextContext extends DocumentContext {
  /** Counts what is read. */
  readonly pace: Pace;
}

/** Whether some steps replace the references in a text before they come to its anchors. */
function replacesBeforeAnchors(steps: readonly Substitution[]): boolean {
  if (!steps.includes('attributes')) return false;
  return !steps.includes('macros') || steps.indexOf('attributes') < steps.indexOf('macros');
}

/**
 * Notes the text of blocks, and carries out what it sets and counts for the text below it.
 */
export class BlockText {
  private seen: DocumentAttributes;
  /** The first line of an item, until it is known whether its text goes on below. */
  private readonly itemStart: SourceLine[] = [];
  /** In a cell, the text whose counters count when the cell ends (`Document.resolveAllTexts`). */
  private readonly countedLater: Array<readonly SourceLine[]> = [];

  /**
   * Gets ready for one document.
   *
   * @param context - Its attributes, where to note what is found, and the pace.
   */
  constructor(private readonly context: TextContext) {
    this.seen = context.attributes;
  }

  /** The attributes as shown text sees them: an entry counts there only from the block below it on. */
  get shown(): DocumentAttributes {
    return this.seen;
  }

  /** Changes what it sees, from the next text on. */
  set shown(seen: DocumentAttributes) {
    this.seen = seen;
    this.starts?.see(seen);
  }

  /** Told where included files start, if anybody wants to know. */
  private get starts(): FileStarts | undefined {
    return this.context.recorder.starts;
  }

  /**
   * Notes what lines are, except for the blank ones among them.
   *
   * @param lines - Where.
   * @param kind - What they are.
   */
  mark(lines: readonly SourceLine[], kind: LineKind): void {
    this.context.recorder.markAll(lines.filter((line) => line.text !== ''), kind);
  }

  /**
   * Adds the text of a block. A `{set:}` or a counter in it counts for the text of the blocks below it, and not for
   * conditions. In a title, a list item or the cell of a table it does not, as Asciidoctor replaces their references ahead
   * of all others.
   *
   * @param lines - The lines between its fences, or those of a paragraph.
   * @param content - What they are, and what is usually done to them.
   * @param subs - What the block asks for instead.
   */
  *add(lines: readonly SourceLine[], [kind, usual]: TextContent, subs: string | undefined): Generator<void, void> {
    const { recorder, pace } = this.context;
    yield* this.markInSteps(lines, kind);
    const text = yield* this.read(lines, resolveSubstitutions(subs, usual), this.shown, pace);
    yield* recorder.addMarkupInSteps(text, pace);
  }

  private *markInSteps(lines: readonly SourceLine[], kind: LineKind): Generator<void, void> {
    yield* inParts(lines, this.context.pace, (part) => {
      this.mark(part, kind);
    });
  }

  /** Finds what is shown of a text and what it uses, and carries out what it sets and counts for those who see the same. */
  private *read(
    lines: readonly SourceLine[],
    substitutions: readonly Substitution[],
    seen: DocumentAttributes,
    pace: Pace,
  ): Generator<void, TextToNote> {
    const { recorder, isNested } = this.context;
    const noted = recorder.usesToNote(this.shown);
    this.starts?.readText(lines, substitutions, seen !== this.shown);
    const shown = yield* seen.carryOutInSteps(lines, substitutions, pace, noted);
    return { lines: shown, substitutions, isNested, written: lines, ...noted.in(lines, seen) };
  }

  /**
   * Adds the text of an item, a term or a cell, whose references are replaced ahead of those in paragraphs.
   *
   * @param lines - Its lines.
   * @param pace - Counts them.
   */
  *addEarly(lines: readonly SourceLine[], pace = this.context.pace): Generator<void, void> {
    this.countLater(lines);
    const text = yield* this.read(lines, NORMAL_SUBSTITUTIONS, this.shown.early, pace);
    yield* this.context.recorder.addMarkupInSteps(text, pace);
  }

  /**
   * Starts the text of an item, which a paragraph below it can go on with.
   *
   * @param line - What stands behind the marker.
   */
  startItem(line: SourceLine): void {
    this.itemStart.push(line);
  }

  /**
   * Adds the text of an item together with the paragraph that goes on with it.
   *
   * @param lines - Those of the paragraph.
   */
  *goOnWithItem(lines: readonly SourceLine[]): Generator<void, void> {
    yield* this.markInSteps(lines, 'text');
    yield* this.addEarly([...this.itemStart.splice(0), ...lines]);
  }

  /** Adds the text of an item that ends with its first line. One line takes no pause. */
  endItem(): void {
    if (this.itemStart.length === 0) return;
    this.context.pace.count();
    inOneGo(this.addEarly(this.itemStart.splice(0), new Pace()));
  }

  /**
   * Remembers text whose counters count for the lines below the table, where the document is a cell of one.
   *
   * @param lines - Those of an item, a plain cell or a title.
   */
  countLater(lines: readonly SourceLine[]): void {
    if (this.context.isNested) this.countedLater.push(lines);
  }

  /** Lets the conditions below a table see what was counted in the text of items, plain cells and titles of this cell. */
  countNow(): void {
    for (const lines of this.countedLater) this.context.attributes.carryOut(lines);
  }

  /**
   * Adds who said it and where, as the list above a quotation has it, whose references are replaced already.
   *
   * @param above - What stands above the quotation.
   * @param hasPlaces - Whether the second and third value of the list say it as well.
   */
  addAttribution(above: BlockAttributes, hasPlaces = true): void {
    for (const line of above.attribution(hasPlaces)) this.addSource(line, true);
  }

  /**
   * Adds who said it, whose references the render replaces at once.
   *
   * @param line - The last line of a quotation, which starts with `-- `.
   */
  addCredit(line: SourceLine): void {
    const credit = partOf(line, 3);
    this.addSource(credit, false);
    this.context.attributes.carryOut([credit]);
  }

  /** Adds a line that says who a quotation is from, with what it uses unless that was noted with the list it stands in. */
  private addSource(line: SourceLine, isNoted: boolean): void {
    const { recorder, isNested, attributes } = this.context;
    const { lines, ...uses } = recorder.usesIn([line], attributes, NORMAL_SUBSTITUTIONS);
    recorder.addMarkup({
      lines,
      substitutions: NORMAL_SUBSTITUTIONS,
      isNested,
      written: [line],
      ...(!isNoted && uses),
    });
  }

  /**
   * Notes the ids of the anchors in a paragraph, and carries out what their labels set and count
   * (`Parser.catalogInlineAnchors`). References in a label are replaced even where those in the text are not, or come later.
   *
   * @param lines - The paragraph.
   * @param above - What stands above it, which can ask for other steps than the usual ones.
   */
  *noteAnchors(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, void> {
    const { recorder, attributes, pace } = this.context;
    const isReplaced = replacesBeforeAnchors(resolveSubstitutions(above.get('subs'), NORMAL_SUBSTITUTIONS));
    const noteThoseIn = (line: SourceLine): void => {
      for (const { id, label, written: [start, end] } of anchorsIn(line.text)) {
        if (!isReplaced && label.includes('{')) recorder.addUses(partOf(line, start, end), attributes);
        recorder.addTaken(id, line, asShown(attributes.substitute(label)) || null);
      }
    };
    yield* inParts(lines, pace, (part) => {
      for (const line of part) noteThoseIn(line);
    });
  }

  /**
   * Notes the id of the anchor that a term, an item or a cell starts with.
   *
   * @param line - The first line of it.
   * @param text - What of the line belongs to it.
   * @param isTerm - Whether it is a term, where an anchor without a label has the text behind it.
   */
  noteLeadingAnchor(line: SourceLine | undefined, text = line?.text ?? '', isTerm = false): void {
    const anchor = leadingAnchorOf(text);
    if (line === undefined || anchor === null) return;
    const { attributes, recorder } = this.context;
    const label = attributes.substitute(isTerm && anchor.label === '' ? anchor.behind.trimStart() : anchor.label);
    recorder.addTaken(anchor.id, line, asShown(label) || null);
  }
}

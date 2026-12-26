import { attributeListOf, blockTitleOf, entryOf, fenceOf, isIndented } from '../reader/line-grammar';
import { readAttributeList, textOf } from '../reader/attribute-list';
import { cutStyle, keepsBlockAttributes } from './list-scope';
import { isParagraphStyle, VERBATIM_STYLES } from '../reader/block-styles';
import { NORMAL_SUBSTITUTIONS, resolveSubstitutions, VERBATIM_SUBSTITUTIONS, type Substitution } from '../reader/substitutions';

/** The styles that make a title a heading outside the sections. */
const DISCRETE_STYLES = new Set(['discrete', 'float']);

/** The styles that leave a section what its marker says. */
const LEVEL_STYLE_RE = /^sect\d$/;

/** The style in `style#id.role%option`. */
const styleIn = (shorthand: string): string => cutStyle(shorthand.split(/[.#%]/, 1)[0]);

/** What a paragraph shows of the markup in it: as `usual` all but where it is literal, or the same in both cases. */
type MarkupAbove = 'usual' | 'live' | 'hidden';

/** Whether some steps replace neither macros nor attributes. */
const hides = (steps: readonly Substitution[]): boolean => !steps.includes('macros') && !steps.includes('attributes');

/** What the `subs` of a block says of its markup. */
function markupUnder(written: string): MarkupAbove {
  // Nobody knows here what an attribute stands for.
  if (written.includes('{')) return 'live';
  if (hides(resolveSubstitutions(written, NORMAL_SUBSTITUTIONS))) return 'hidden';
  return hides(resolveSubstitutions(written, VERBATIM_SUBSTITUTIONS)) ? 'usual' : 'live';
}

/** Collects what the attribute lines above a block say of its kind. */
export class StyleAbove {
  private style: string | undefined;
  private markup: MarkupAbove = 'usual';

  /**
   * One of its own that knows the same.
   *
   * @returns A copy whose reading leaves this one as it is.
   */
  copy(): StyleAbove {
    return Object.assign(new StyleAbove(), this);
  }

  /**
   * Takes in an attribute line. One without a style of its own leaves the style above it.
   *
   * @param line - The line, which can be an anchor too.
   */
  add(line: string): void {
    const listed = readAttributeList(attributeListOf(line.trimEnd()) ?? '');
    const first = listed.get('1');
    // `[,x]` takes a style above away and `[""]` puts an empty one in its place, but `[.role]` leaves it.
    if (first !== undefined) this.style = first.text ? styleIn(first.text) || this.style : first.text ?? undefined;
    const substitutions = textOf(listed, 'subs');
    if (substitutions !== undefined) this.markup = markupUnder(substitutions);
  }

  /** Forgets everything, as the block it belongs to has started. */
  clear(): void {
    this.style = undefined;
    this.markup = 'usual';
  }

  /**
   * Whether a title below cannot be that of the document.
   *
   * @returns `true` below any style.
   */
  isStyled(): boolean {
    return Boolean(this.style);
  }

  /**
   * Whether a title below is a heading of its own, outside the sections.
   *
   * @returns `true` below `[discrete]`.
   */
  isDiscrete(): boolean {
    return DISCRETE_STYLES.has(this.style ?? '');
  }

  /**
   * The level of a title below. A style makes it a special section, which has at least level 1, and the abstract of a
   * book is a chapter. An empty style is one too, but the title of a document may stand below it.
   *
   * @param level - What its marker and the level offset say.
   * @param mayBeDocumentTitle - Whether no block stands above it.
   * @param isBook - Says whether the document is a book.
   * @returns The level the render gives it.
   */
  levelOf(level: number, mayBeDocumentTitle: boolean, isBook: () => boolean): number {
    if (this.style === undefined || (this.style === '' && mayBeDocumentTitle) || this.isDiscrete() || LEVEL_STYLE_RE.test(this.style)) return level;
    return this.style === 'abstract' && isBook() ? 1 : Math.max(1, level);
  }

  /**
   * Whether a line below starts a paragraph that shows everything up to a blank line as it is, attribute lines too.
   *
   * @param line - The line, without its newline.
   * @returns `true` below the style of a listing, literal text or a verse.
   */
  opensVerbatim(line: string): boolean {
    return VERBATIM_STYLES.has(this.style ?? '') && fenceOf(line.trimEnd()) === null && blockTitleOf(line) === null && entryOf(line) === null && !keepsBlockAttributes(line) && !line.startsWith('include::');
  }

  /**
   * Whether no markup counts in a paragraph below: the steps it asks for replace neither macros nor
   * attributes, or it is indented below a style that no paragraph has. What an attribute gives is not known, so
   * there it counts.
   *
   * @param line - The first line of the paragraph.
   * @returns `false` for text.
   */
  hidesMarkup(line: string): boolean {
    if (this.markup !== 'usual') return this.markup === 'hidden';
    const { style } = this;
    return style !== undefined && !style.includes('{') && style !== 'normal' && !isParagraphStyle(style) && isIndented(line);
  }
}

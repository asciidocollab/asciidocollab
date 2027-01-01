import type { BlockAttributes } from './block-attributes';
import type { DocumentAttributes } from './document-attributes';
import { asShown } from './entities';
import { anchorAtEndOf, titleOf, type TitleLine } from './line-grammar';
import type { LineReader } from './line-reader';
import type { DocumentContext } from './lines-above';
import type { NotedText } from './noted-text';
import { plainTitle, sectionId } from './section-id';
import { partOf, type SourceLine } from './source-line';
import { placeOf, type HeadingEvent, type MadeId } from './structure';
import { NORMAL_SUBSTITUTIONS } from './substitutions';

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

/** What a title is read as. */
interface TitleUse {
  /** What it is the title of. */
  readonly role: HeadingEvent['role'];
  /** Its level in the render. */
  readonly level: number;
  /** What it sees where the render replaces its references only after all has been read, and makes no id. */
  readonly waiting?: DocumentAttributes;
}

/** When the render replaces the references of a title, and what it sees then. */
interface TitleSight {
  /** Whether the render makes an id of it. */
  readonly isIdMade: boolean;
  /** Whether it is read where it stands. */
  readonly isReadAtOnce: boolean;
  /** Whether what it sets counts for the lines below. */
  readonly isCarriedOut: boolean;
  /** The attributes it sees. */
  readonly seen: DocumentAttributes;
}

/** What in a title can change an attribute. */
const CAN_SET = /\{|footnote/;

type Anchor = NonNullable<ReturnType<typeof anchorAtEndOf>>;

/** The anchor at the end of a title. The render takes it off the title of a document, but gives nothing the id. */
const anchorOf = ({ text }: TitleAhead, { id }: BlockAttributes, { role }: TitleUse): Anchor | null =>
  id === null || role === 'document' ? anchorAtEndOf(text) : null;

/** Takes the titles of documents, sections and blocks, and notes the headings. */
export class TitleReader {
  /**
   * Gets ready for one document.
   *
   * @param context - What its header and body share.
   */
  constructor(private readonly context: DocumentContext) {}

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

  /**
   * Replaces the attribute references in a title, and counts nothing by that.
   *
   * @param text - As it is written.
   * @param seen - The attributes it sees; those of the lines around it by default.
   * @returns What the page has for it here, with its markup and without.
   */
  titlesFor(text: string, seen?: DocumentAttributes): Pick<HeadingEvent, 'shownTitle' | 'namedTitle'> {
    const named = text.includes('{') ? this.attributesFor(text, seen).substitute(text) : text;
    return { namedTitle: asShown(named), shownTitle: plainTitle(text, this.attributesFor(text, seen)) };
  }

  /**
   * Takes a title and notes the heading (`Parser.parseSectionTitle`).
   *
   * @param reader - Stands at its line.
   * @param title - What {@link TitleReader.titleAhead} found.
   * @param above - What stands above it, whose id goes before one at the end of the title.
   * @param use - What it is read as.
   * @returns What it says. What the title of a document uses is known at the end of the header.
   */
  read(reader: LineReader, title: TitleAhead, above: BlockAttributes, use: TitleUse): ReadTitle {
    const { recorder, isNested } = this.context;
    recorder.mark(reader.take(), 'title');
    if (title.isUnderlined) recorder.mark(reader.take(), 'underline');
    const anchor = anchorOf(title, above, use);
    const text = anchor?.title ?? title.text;
    const place = placeOf(title.line, title.start, title.start + text.length);
    const written = [partOf(title.line, title.start, title.start + text.length)];
    const id = above.id?.id ?? anchor?.id ?? null;
    if (place === null) return { id, text, written, noted: null };

    const sight = this.sightOf(use, id);
    const made = this.madeIdOf(text, sight);
    recorder.add({
      type: 'heading',
      role: use.role,
      level: use.level,
      writtenLevel: title.level,
      title: text,
      ...this.titlesFor(text, sight.seen),
      place,
      isUnderlined: title.isUnderlined,
      id,
      reference: anchor?.reference || above.get('reftext') || null,
      madeId: sight.isIdMade ? made : null,
      copies: recorder.copies,
      isTarget: true,
      isNested,
    });
    const uses = recorder.usesIn(written, sight.seen, NORMAL_SUBSTITUTIONS);
    this.takeId(use.role, id, made);
    if (sight.isCarriedOut) sight.seen.carryOut(written);
    const lines = use.role === 'document' && { lines: written };
    const noted = recorder.addMarkup({ substitutions: NORMAL_SUBSTITUTIONS, isNested, written, ...uses, ...lines });
    if (anchor !== null) this.noteAnchor(anchor, title, use.role !== 'document' || (above.id === null && !isNested));
    return { id, text, written, noted };
  }

  /**
   * The render replaces the references of a title at once, so that a `{set:}` in it counts for the lines below, and so
   * does a footnote. One of a section waits when nobody needs an id made of it.
   */
  private sightOf({ role, waiting }: TitleUse, id: string | null): TitleSight {
    const { attributes } = this.context;
    if (role === 'document') {
      return { isIdMade: false, isReadAtOnce: false, isCarriedOut: false, seen: attributes };
    }
    const isIdMade = id === null && attributes.has('sectids');
    const isReadAtOnce = role === 'discrete' || isIdMade || Boolean(id);
    if (!isReadAtOnce && waiting !== undefined && id === null) {
      return { isIdMade, isReadAtOnce, isCarriedOut: true, seen: waiting };
    }
    const isLate = role === 'section' && id === '';
    return { isIdMade, isReadAtOnce, isCarriedOut: isReadAtOnce, seen: isLate ? attributes.inLateTitles : attributes };
  }

  /** The id the render would make of a title, or null where nothing asks for it. */
  private madeIdOf(text: string, { isIdMade, isReadAtOnce }: TitleSight): MadeId | null {
    if (!isIdMade && !(isReadAtOnce && text.includes('{'))) return null;
    return sectionId(text, this.attributesFor(text), this.context.attributes);
  }

  private takeId(role: HeadingEvent['role'], id: string | null, made: MadeId | null): void {
    const { recorder, attributes } = this.context;
    if (role === 'document') return;
    // One of no section can get an empty id, which no other block has then.
    const isEmptyId = role === 'discrete' && made?.id === '';
    if (isEmptyId) attributes.takeId('');
    if (isEmptyId || id || made?.id) recorder.noteId();
  }

  private noteAnchor({ id, start }: Anchor, title: TitleAhead, isTarget: boolean): void {
    const from = title.start + start;
    const place = placeOf(title.line, from, from + id.length);
    if (place === null) return;
    const { recorder, isNested } = this.context;
    recorder.add({ type: 'anchor', id, reference: null, place, isTarget, isNested });
  }

  /** What the references in a text are replaced with. Only a `{set:}` or a counter changes any of it. */
  private attributesFor(text: string, attributes = this.context.attributes): DocumentAttributes {
    return text.includes('{') && text.includes(':') ? attributes.copy() : attributes;
  }
}

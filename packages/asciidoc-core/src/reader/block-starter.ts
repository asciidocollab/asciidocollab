import { IMAGE_FOLDER } from './attribute-uses';
import type { BlockAttributes } from './block-attributes';
import type { BlockText } from './block-text';
import type { AnswerSource, DocumentAttributes } from './document-attributes';
import { asShown } from './entities';
import type { BlockMacro } from './line-grammar';
import type { DocumentContext, LinesAboveReader } from './lines-above';
import { setsSomething } from './replaced-references';
import type { SourceLine } from './source-line';
import { ASKED_FOR_ID } from './spent';
import { placeOf } from './structure';
import { NORMAL_SUBSTITUTIONS } from './substitutions';

/** How a block starts. */
export interface BlockStart {
  /** Whether the render shows the title above it, or gives it to the block below. Of some blocks it writes the id neither. */
  readonly title?: 'shown' | 'hidden' | 'hidden-with-id' | 'below';
  /** Whether it is part of the item above it, so that nothing above it counts. */
  readonly isFolded?: boolean;
  /** What its title sees; what conditions see by default. */
  readonly seenByTitle?: DocumentAttributes;
}

/** What the start of a block needs. */
export interface StartContext extends DocumentContext {
  /** What conditions are told, which learns that somebody has looked. */
  readonly answers: AnswerSource;
}

/** Notes what the lines above a block give it: its id and its title, and the entries that the text sees from there on. */
export class BlockStarter {
  /**
   * Gets ready for one document.
   *
   * @param context - Its attributes and where to note what is found.
   * @param text - Knows what its text sees.
   * @param linesAbove - Has read the lines above the blocks.
   */
  constructor(
    private readonly context: StartContext,
    private readonly text: BlockText,
    private readonly linesAbove: LinesAboveReader,
  ) {}

  /**
   * Notes what the lines above a block give it, now that it is known to be one.
   *
   * @param above - What they say.
   * @param start - How the block starts.
   */
  start(above: BlockAttributes, start: BlockStart = {}): void {
    if (start.isFolded !== true) {
      this.text.endItem();
      this.replayEntries(above);
    }
    this.noteId(above, start);
    if (above.title !== null && start.title !== 'below') this.noteTitle(above, above.title, start);
  }

  private noteId(above: BlockAttributes, { title = 'shown', isFolded = false }: BlockStart): void {
    if (!above.id?.place) return;
    const { recorder, isNested } = this.context;
    const isNamedByTitle = title !== 'below' && title !== 'hidden';
    recorder.add({
      type: 'anchor',
      id: above.id.id,
      reference: isNamedByTitle ? this.referenceTo(above) : null,
      place: above.id.place,
      isTarget: !isFolded && title !== 'hidden-with-id',
      isNested,
    });
  }

  private noteTitle(above: BlockAttributes, line: SourceLine, start: BlockStart): void {
    const { recorder, isNested, attributes } = this.context;
    const { title = 'shown', isFolded = false, seenByTitle = attributes } = start;
    const written = [line];
    const noted = recorder.addMarkup({
      substitutions: NORMAL_SUBSTITUTIONS,
      isNested,
      written,
      ...recorder.usesIn(written, seenByTitle, NORMAL_SUBSTITUTIONS, this.text.shown),
      ...(isFolded && { lines: [] }),
    });
    if (noted !== null) noted.isShown = title === 'shown';
    above.notedTitle = noted;
  }

  /** What a cross reference can name a block by besides its id (`AbstractBlock.xreftext`). */
  private referenceTo(above: BlockAttributes): string | null {
    const title = above.title === null ? null : asShown(this.context.attributes.copy().substitute(above.title.text));
    return above.get('reftext') || title;
  }

  /**
   * Lets the text see the entries above a block.
   *
   * @param above - What stands there. The entries are gone from it.
   */
  replayEntries(above: BlockAttributes): void {
    const { shown } = this.text;
    for (const entry of above.entries.splice(0)) shown.replay(entry);
    this.context.recorder.starts?.replayed();
    this.linesAbove.placeImages(shown);
  }

  /**
   * Starts an image, whose title is replaced at other times than that of any other block.
   *
   * @param line - The line of the macro.
   * @param macro - What it says.
   * @param above - What stands above it.
   */
  startImage(line: SourceLine, macro: BlockMacro, above: BlockAttributes): void {
    const { attributes } = this.context;
    const { inImageTitles } = this.text.shown;
    const folder = above.get(IMAGE_FOLDER) ?? attributes.get(IMAGE_FOLDER);
    const isLate = above.id?.id === '';
    const timesCalled = this.takeImageId(above);
    this.start(above, { seenByTitle: isLate ? attributes.inLateTitles : inImageTitles });
    this.noteImage(line, macro, folder);
    if (above.title === null) return;
    // The title is not replaced before the whole document is read.
    if (isLate) attributes.carryOutLate(above.title, this.text.shown, timesCalled > 0);
    else inImageTitles.carryOut([above.title]);
    // Asciidoctor reads the title each time it asks what the block is called.
    const timesRead = isLate ? timesCalled : 1;
    for (let time = 0; time < timesRead; time++) this.text.countLater([above.title]);
    above.title = null;
  }

  /** Takes the id above an image, and finds how often Asciidoctor asks what the image is called because of it. */
  private takeImageId(above: BlockAttributes): number {
    if (above.id === null) return 0;
    const { attributes, recorder, answers } = this.context;
    const hasReference = Boolean(above.get('reftext'));
    const title = hasReference ? null : above.title?.text;
    const times = recorder.noteId();
    const isTaken = attributes.takeId(above.id.id, title, times);
    if (title && setsSomething(title)) answers.get(times === 1 ? ASKED_FOR_ID.later : ASKED_FOR_ID.first);
    return isTaken && !hasReference ? times : 0;
  }

  /**
   * Notes where an image is looked for. The PDF looks for the folder when it is written, and in no attribute of the macro.
   */
  private noteImage(line: SourceLine, { target, start }: BlockMacro, folder: string | undefined): void {
    const { shown } = this.text;
    const inText = shown.get(IMAGE_FOLDER) ?? '';
    const inPdf = shown.getInPdf(IMAGE_FOLDER) ?? '';
    const place = placeOf(line);
    const targetPlace = placeOf(line, start - 1 - target.length, start - 1);
    if (place === null || targetPlace === null) return;
    const folders = { html: folder ?? inText, pdf: inPdf };
    this.context.recorder.add({ type: 'image', place, target, targetPlace, folders });
  }
}

import { authorAttributes, revisionAttributes, splitAuthors } from './author-and-revision';
import type { AttributeUse } from './attribute-uses';
import { BlockAttributes } from './block-attributes';
import { withEntities } from './entities';
import { anchorAtEndOf, INNER_BREAK } from './line-grammar';
import type { LineReader } from './line-reader';
import type { DocumentContext, LinesAboveReader } from './lines-above';
import { noteUses } from './noted-text';
import { partOf, type SourceLine } from './source-line';
import { NORMAL_SUBSTITUTIONS } from './substitutions';
import type { TitleAhead, TitleReader, ReadTitle } from './title-reader';

/** What the title of a man page is without one. */
const DEFAULT_COMMAND = 'command';

/** The names and the purpose in `name, name - purpose`, or null where one of them is missing (`ManpageNamePurposeRx`). */
function namesAndPurpose(text: string): readonly [string, string] | null {
  // No character of the pattern stands for a break within a line.
  if (INNER_BREAK.test(text)) return null;
  const dash = text.indexOf(' - ', 1);
  const names = text.slice(0, dash).trimEnd();
  const purpose = text.slice(dash + 2).trimStart();
  return dash === -1 || names === '' || purpose === '' ? null : [names, purpose];
}

/** What the author line says. */
interface AuthorLine {
  readonly written: ReadonlyMap<string, string>;
  /** The values its names had after it, which an entry above it or the host may have set before. */
  readonly set: ReadonlyMap<string, string | undefined>;
}

/** The title of a document. */
interface DocumentTitle extends ReadTitle {
  /** The text the render has for it at the end of the header, which an entry can have changed. */
  readonly shown: string;
  /** Whether that is what stands there. */
  readonly isAsWritten: boolean;
  /** What the title of the browser tab uses besides, in which the passthroughs are replaced as well. */
  readonly usesInTab: readonly AttributeUse[];
}

/** What the header leaves for the body. */
export interface ReadHeader {
  /** What stands above the first block. */
  readonly above: BlockAttributes;
  /** Below a title an abstract may stand by itself. */
  readonly hasTitle: boolean;
  /** The title, whose references the render replaces once more before those in the titles of images; empty for one it takes from an attribute. */
  readonly title: readonly SourceLine[];
}

/** Whether what stands above a title makes it the one of a block or a section, as only an id can stand above that of a document. */
const saysMoreThanId = (above: BlockAttributes): boolean => Boolean(above.title !== null || above.style || above.get('style'));

/** Reads the header of a document: its title, authors, revision and entries. */
export class HeaderReader {
  /**
   * Gets ready for one document.
   *
   * @param context - Its attributes and where to note what is found.
   * @param linesAbove - Reads entries and comments for it.
   * @param titles - Takes its titles.
   */
  constructor(
    private readonly context: DocumentContext,
    private readonly linesAbove: LinesAboveReader,
    private readonly titles: TitleReader,
  ) {}

  /**
   * Reads the header, or finds that there is none (`Parser.parseDocumentHeader`).
   *
   * @param reader - Stands at the start of the document.
   * @returns What stands above the first block, and whether there is a title.
   */
  read(reader: LineReader): ReadHeader {
    const { attributes } = this.context;
    let above = new BlockAttributes();
    if (reader.skipBlankLines() !== null) this.linesAbove.read(reader, above);
    const title = this.titles.titleAhead(reader, above);
    // A condition right below is decided before the title and the end of the header change what attributes say, and the
    // first section of a man page can be read a second time from there.
    if (title !== null) reader.peekBelow();
    // A title that the host or an entry above gives is one without a line of its own.
    const hasTitle = Boolean(attributes.get('doctitle'));
    const isTitle = title !== null && title.level + attributes.levelOffset === 0;
    if (isTitle && saysMoreThanId(above)) {
      attributes.setFromHeader('authorcount', '0');
      return { above, hasTitle: false, title: [] };
    }
    let read: DocumentTitle | null = null;
    if (isTitle) {
      read = this.readDocumentTitle(reader, title, above);
      above = new BlockAttributes();
    } else this.nameAuthorsWithoutTitle();
    if (attributes.doctype === 'manpage') this.readNameSection(reader, above);
    // The render writes the title last, when a counter in it has counted already.
    if (read !== null) this.showTitle(read);
    return { above, hasTitle: isTitle || hasTitle, title: read?.isAsWritten === true ? read.written : [] };
  }

  /** Notes what the page has for the title, and what that uses. */
  private showTitle({ shown, written, noted, usesInTab }: DocumentTitle): void {
    const { attributes, recorder } = this.context;
    recorder.showDocumentTitle(this.titles.titlesFor(shown));
    const found = recorder.usesIn(written, attributes, NORMAL_SUBSTITUTIONS);
    if (noted === null) return;
    const { uses = [] } = found;
    const onlyInTab = usesInTab.filter(({ place }) => !uses.some((use) => use.place.from === place.from));
    noteUses(noted, onlyInTab.length === 0 ? found : { ...found, uses: [...uses, ...onlyInTab] });
  }

  /** Reads the title and the lines right below it. */
  private readDocumentTitle(reader: LineReader, title: TitleAhead, above: BlockAttributes): DocumentTitle {
    const { attributes, recorder } = this.context;
    this.noteIdAbove(above, above.get('reftext') ?? null);
    const read = this.titles.read(reader, title, above, { role: 'document', level: 0 });
    const { uses: usesInTab = [] } = recorder.usesIn(read.written, attributes);
    const given = attributes.get('doctitle');
    const shown = given || attributes.substitute(withEntities(read.text), 'keep');
    attributes.setFromHeader('doctitle', shown);
    this.setByTitle(title, above);
    this.readLinesBelowTitle(reader);
    // An entry can change the title as attributes show it, but not take it away.
    if (!attributes.get('doctitle')) attributes.setFromHeader('doctitle', shown);
    const last = attributes.get('doctitle') ?? shown;
    const isAsWritten = last === shown && !given;
    if (read.id !== null) this.takeTitleId(read.id, read.text, isAsWritten ? above.get('reftext') : null);
    return { ...read, shown: last === shown ? read.text : last, isAsWritten, usesInTab };
  }

  private noteIdAbove({ id }: BlockAttributes, reference: string | null): void {
    if (!id?.place) return;
    const { recorder, isNested } = this.context;
    recorder.add({ type: 'anchor', id: id.id, reference, place: id.place, isTarget: !isNested, isNested });
  }

  /** Sets what the form of the title and the lists above it say. */
  private setByTitle(title: TitleAhead, above: BlockAttributes): void {
    const { attributes } = this.context;
    if (title.isUnderlined && !attributes.isLocked('compat-mode')) attributes.setFromHeader('compat-mode', '');
    const separator = above.get('separator');
    if (separator !== undefined && !attributes.isLocked('title-separator')) {
      attributes.setFromHeader('title-separator', separator);
    }
    for (const name of ['role', 'reftext']) {
      const value = above.get(name);
      if (value !== undefined) attributes.setFromHeader(name, value);
    }
  }

  /**
   * Takes the id of the title.
   *
   * @param id - What it is.
   * @param text - The title as it is written.
   * @param reference - Another name for it, if it has one; null where the page has another title.
   */
  private takeTitleId(id: string, text: string, reference: string | undefined | null): void {
    const { attributes, recorder, isNested } = this.context;
    const isNamed = reference !== null && !isNested && !attributes.has('title') && !reference;
    attributes.takeId(id, isNamed ? text : null, recorder.noteId());
  }

  /** Reads the author line, the revision line and the entries around them (`Parser.parseHeaderMetadata`). */
  private readLinesBelowTitle(reader: LineReader): void {
    const { recorder } = this.context;
    let line: AuthorLine | null = null;
    this.linesAbove.readHeaderEntries(reader);
    const author = reader.peek();
    if (author?.text) {
      recorder.mark(reader.take(), 'author');
      const written = authorAttributes(splitAuthors(author.text), 'line');
      this.linesAbove.noteValue([author], { isRead: this.setsAny(written) });
      line = { written, set: this.setUnlessSet(written) };
      this.linesAbove.readHeaderEntries(reader);
      const below = reader.peek();
      const revision = below?.text ? revisionAttributes(below.text) : null;
      if (below !== undefined && revision !== null) {
        recorder.mark(reader.take(), 'revision');
        for (const [name, value] of revision) {
          const start = below.text.indexOf(value);
          this.linesAbove.noteValue([partOf(below, start, start + value.length)], { isRead: !this.context.attributes.has(name) });
        }
        this.setUnlessSet(revision);
      }
      this.linesAbove.readHeaderEntries(reader);
      reader.skipBlankLines();
    }
    this.nameAuthors(line);
  }

  /** Whether any of these names is not set yet. */
  private setsAny(found: ReadonlyMap<string, string>): boolean {
    return [...found.keys()].some((name) => name !== 'authorcount' && !this.context.attributes.has(name));
  }

  /** Sets what the document or the host has not set yet, and returns the values these names have now. */
  private setUnlessSet(found: ReadonlyMap<string, string>): AuthorLine['set'] {
    const { attributes } = this.context;
    for (const [name, value] of found) {
      if (name === 'authorcount' || !attributes.has(name)) attributes.setFromHeader(name, attributes.substitute(withEntities(value)));
    }
    return new Map([...found.keys()].map((name) => [name, attributes.get(name)]));
  }

  /** Names the authors that entries give, unless they only repeat the author line. */
  private nameAuthors(line: AuthorLine | null): void {
    const { attributes } = this.context;
    const isChanged = (name: string): boolean => attributes.get(name) !== line?.set.get(name);
    const author = attributes.get('author');
    const authors = attributes.get('authors');
    let found: ReadonlyMap<string, string>;
    if (author !== undefined && isChanged('author')) {
      const own = new Map(authorAttributes([author], 'attribute'));
      if (isChanged('authorinitials')) own.delete('authorinitials');
      found = own;
    } else if (authors !== undefined && isChanged('authors')) {
      found = authorAttributes(splitAuthors(authors), 'attribute');
    } else {
      found = authorAttributes(this.numberedAuthors(line), 'attribute');
    }
    if (found.get('authorcount') === '0') {
      if (line === null) attributes.setFromHeader('authorcount', '0');
      return;
    }
    for (const [name, value] of found) attributes.setFromHeader(name, value);
    const email = attributes.get('email_1');
    if (email !== undefined && !attributes.has('email')) attributes.setFromHeader('email', email);
  }

  /** The authors as entries like `author_2` leave them, or none when no such entry changes the author line. */
  private numberedAuthors(line: AuthorLine | null): string[] {
    const { attributes } = this.context;
    const authors: string[] = [];
    let isChanged = false;
    const nameOf = (number: number): string | undefined => attributes.get(`author_${number}`);
    for (let number = 1, name = nameOf(1); name !== undefined; name = nameOf(++number)) {
      const isWritten = name === line?.written.get(`author_${number}`);
      isChanged ||= !isWritten;
      const parts = ['firstname', 'middlename', 'lastname'].map((part) => line?.written.get(`${part}_${number}`)?.replaceAll(' ', '_'));
      authors.push(isWritten ? parts.filter(Boolean).join(' ') : name);
    }
    return isChanged ? authors : [];
  }

  /** Names the authors of a document without a title, which only the host or an entry can do. */
  private nameAuthorsWithoutTitle(): void {
    const { attributes } = this.context;
    const author = attributes.get('author');
    const found = new Map(authorAttributes(author ? [author] : splitAuthors(attributes.get('authors') ?? ''), 'attribute'));
    if (author && attributes.has('authorinitials')) found.delete('authorinitials');
    for (const [name, value] of found) attributes.setFromHeader(name, value);
  }

  /**
   * Reads the first section of a man page, which gives its name and purpose and is no section to the render
   * (`Parser.parseManpageHeader`). Anything else that stands there is read again as the body.
   */
  private readNameSection(reader: LineReader, above: BlockAttributes): void {
    const { attributes, recorder } = this.context;
    const fallback = (): string => attributes.get('docname') ?? DEFAULT_COMMAND;
    this.nameManual(fallback);
    const name = attributes.get('manname');
    if (name !== undefined && attributes.has('manpurpose')) {
      if (!attributes.has('manname-title')) attributes.setFromHeader('manname-title', 'Name');
      attributes.setFromHeader('mannames', name);
      return;
    }
    reader.skipBlankLines();
    const point = recorder.checkpoint();
    const goBack = reader.save();
    this.linesAbove.read(reader, above);
    const heading = this.titles.titleAhead(reader, new BlockAttributes());
    if (heading?.level === 1 && this.readsNameAndPurpose(reader, heading)) return;
    // The first try has taken the id of its title.
    const taken = heading?.level === 1 ? recorder.lastHeadingId : null;
    recorder.goBackTo(point, true);
    if (heading !== null && taken !== null) recorder.addTaken(taken, heading.line);
    goBack();
    if (heading !== null && heading.level !== 1) return;
    attributes.setFromHeader('manname', fallback());
    attributes.setFromHeader('mannames', fallback());
  }

  /** Takes the name and the number of the volume from a title such as `name(1)`. */
  private nameManual(fallback: () => string): void {
    const { attributes } = this.context;
    const written = attributes.get('doctitle');
    const title = written ?? '';
    const open = title.endsWith(')') ? title.indexOf('(', 1) : -1;
    if (open === -1) {
      attributes.setFromHeader('mantitle', written ?? fallback());
      attributes.setFromHeader('manvolnum', '1');
      return;
    }
    const name = attributes.substitute(title.slice(0, open).trimEnd()).toLowerCase();
    attributes.setFromHeader('mantitle', name);
    attributes.setFromHeader('manvolnum', title.slice(open + 1, -1).trim());
  }

  private readsNameAndPurpose(reader: LineReader, heading: TitleAhead): boolean {
    const { attributes, recorder, isNested } = this.context;
    const before = attributes.copy();
    const level = Math.max(0, 1 + attributes.levelOffset);
    const { text: title } = this.titles.read(reader, heading, new BlockAttributes(), { role: 'name', level });
    reader.skipBlankLines();
    const { lines, comments } = reader.takeUntil({ takesBlank: true });
    const found = namesAndPurpose(lines.map((line) => line.text.trimStart()).join(' '));
    if (found === null) return false;
    const [names, purpose] = found;
    recorder.markAll(lines, 'text');
    recorder.markAll(comments, 'comment');
    recorder.addMarkup({
      substitutions: ['attributes'],
      isNested,
      written: lines,
      ...recorder.usesIn(lines, attributes),
      lines,
    });
    const commands = attributes.substitute(names).split(',').map((name) => name.trimStart());
    // A title that gets an id has been read with its line, and counts only once.
    const isRead = before.has('sectids') || anchorAtEndOf(heading.text) !== null;
    if (!attributes.has('manname-title')) {
      attributes.setFromHeader('manname-title', (isRead ? before : attributes).substitute(title));
    }
    attributes.setFromHeader('manname', commands[0]);
    attributes.setFromHeader('mannames', commands.join(','));
    attributes.setFromHeader('manpurpose', attributes.substitute(purpose));
    return true;
  }
}

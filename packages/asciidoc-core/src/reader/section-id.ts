import { readAttributeList } from './attribute-list';
import type { DocumentAttributes } from './document-attributes';
import { asShown, withEntities } from './entities';
import { holdsDirectives } from './include-selection';
import { withoutPassthroughs } from './passthroughs';
import { MAX_QUOTED_LENGTH, withQuotes } from './quotes';
import { nextOf, replaceStretches, type Replaced } from './stretches';
import type { MadeId } from './structure';
import { NORMAL_SUBSTITUTIONS, type Substitution } from './substitutions';

/**
 * Stand for any tag of the render. Which one it is does not matter, only that it ends with `>`, has a blank in it if
 * it has attributes, and a slash at an end, as the patterns below look at that.
 */
const TAG = '<t>';
const TAG_WITH_ATTRIBUTES = '<t a>';
const END_TAG = '</t>';

const tagOf = (_: string, list?: string): readonly [string, string] => [list === undefined ? TAG : TAG_WITH_ATTRIBUTES, END_TAG];

/** Without one of these the letters are shown as they are written. */
const MARKUP = /[&'"*_`#^~+$\\[({<>]|--|\.{3}|:\/\//;

/** What a passthrough leaves behind until the end (`PASS_START` and `PASS_END`). */
const HOLE = /\u{96}(\d+)\u{97}/gu;
const HOLE_MARK = /[\u{96}\u{97}]/gu;

/** Characters that are written with others (`REPLACEMENTS`), with a group for what stays in front of them. */
const REPLACED: ReadonlyArray<readonly [pattern: RegExp, by: string]> = [
  [/()\\?\(C\)/g, '&#169;'],
  [/()\\?\(R\)/g, '&#174;'],
  [/()\\?\(TM\)/g, '&#8482;'],
  [/()(?: |^|\\)--(?: |$)/g, '&#8201;&#8212;&#8201;'],
  [/([\p{Alphabetic}\p{N}\p{Pc}])\\?--(?=[\p{Alphabetic}\p{N}\p{Pc}])/gu, '&#8212;&#8203;'],
  [/()\\?\.{3}/g, '&#8230;&#8203;'],
  [/()\\?`'/g, '&#8217;'],
  [/([\p{Alphabetic}\p{N}])\\?'(?=\p{Alphabetic})/gu, '&#8217;'],
  [/()\\?-&gt;/g, '&#8594;'],
  [/()\\?=&gt;/g, '&#8658;'],
  [/()\\?&lt;-/g, '&#8592;'],
  [/()\\?&lt;=/g, '&#8656;'],
];
/** Without one of these there is nothing to replace. */
const REPLACEABLE = /[(']|--|\.{3}|&(?:[gl]t|amp);/;
const ENTITY = /\\?&amp;(?=(?:[a-zA-Z][a-zA-Z]+\d{0,2}|#\d{2,5}|#x[\da-fA-F]{2,5});)/g;

/** What opens a macro, up to its target, or to its text where it has no target. */
const KEY_OR_BUTTON = /\\?(?:kbd|btn):\[/g;
const MENU = /\\?menu:(?=[\p{Alphabetic}\p{N}\p{Pc}&])/gu;
const MENU_IN_QUOTES = /\\?"(?=[\p{Alphabetic}\p{N}\p{Pc}&])/gu;
const IMAGE = /\\?i(mage|con):(?=[^:\s[])/g;
const INDEX_TERM = /\\?(?:indexterm(2?):\[|\(\()/g;
const URL = /(^|link:|[ \t\u{A0}]|\\?&lt;(?=\\?(?:https?|file|ftp|irc):)|[>()[\];"'])(\\?)((?:https?|file|ftp|irc):\/\/)(?=[^\s[\]])/gu;
const LINK = /\\?(?:link|(mailto)):(?!:)/g;
const ANCHOR = /\\?(?:\[\[[\p{Alphabetic}_:][\p{Alphabetic}\p{N}\p{Pc}\-:.]*(?: ?\]\]|(,))|(anchor):(?=[\p{Alphabetic}_:]))/gu;
const CROSS_REFERENCE = /\\?(?:&lt;&lt;|(xref):)(?=[\p{Alphabetic}\p{N}\p{Pc}#/.:{])/gu;
const FOOTNOTE = /\\?footnote(?:(ref):|:([\p{Alphabetic}\p{N}\p{Pc}-]+)?)\[/gu;

/** What closes them, or ends the target. */
const CLOSING_BRACKET = /(?<!\\)\]/g;
const OPENING_BRACKET = /\[/g;
const BLANK_OR_OPENING_BRACKET = /[\s[]/g;
const BLANK_OR_BRACKET = /[\s[\]]/g;
const NOT_IN_ANCHOR = /[^\p{Alphabetic}\p{N}\p{Pc}\-:.]/gu;

/** What an id has none of besides tags (`InvalidSectionIdCharsRx`). */
const NOT_IN_AN_ID = /&(?:[a-z][a-z]+\d{0,2}|#\d{2,6}|#x[\da-f]{2,5});|[^ \p{Alphabetic}\p{N}\p{Pc}\-.]/gu;

/** What a macro has in its brackets, and in front of them. */
interface Macro {
  /** What opened it. */
  readonly match: RegExpExecArray;
  /** What stands in front of its brackets. */
  readonly target: string;
  /** What stands in them. */
  readonly content: string;
}

/** What some macros have that others have not. */
interface MacroOptions {
  /** What cannot stand in a target, if it takes one. */
  readonly targetEnd?: RegExp;
  /** How many characters its text has at least. */
  readonly least?: number;
  /**
   * Whether it is a macro at all.
   *
   * @param target - What stands between its name and its brackets.
   */
  readonly isTarget?: (target: string) => boolean;
}

/**
 * Replaces the macros of a text. One behind a backslash only loses that.
 *
 * @param text - Where they stand.
 * @param opener - Matches the name of one, and its opening bracket where it takes no target.
 * @param by - Gives what the render shows of it.
 * @param options - What is different from a macro without a target.
 * @returns The text the next step gets.
 */
function withoutMacros(
  text: string,
  opener: RegExp,
  by: (macro: Macro) => string,
  { targetEnd, least = 0, isTarget = () => true }: MacroOptions = {},
): string {
  const endOfTarget = targetEnd && nextOf(text, targetEnd);
  const closing = nextOf(text, CLOSING_BRACKET);
  return replaceStretches(text, opener, (match, end) => {
    const bracket = endOfTarget === undefined ? end - 1 : endOfTarget(end)?.[0];
    if (bracket === undefined || text[bracket] !== '[') return null;
    const close = closing(bracket + 1 + least);
    const target = text.slice(end, bracket);
    if (close === undefined || !isTarget(target)) return null;
    const [to, behind] = close;
    const isEscaped = match[0].startsWith('\\');
    const content = text.slice(bracket + 1, to);
    return { to: behind, by: isEscaped ? text.slice(match.index + 1, behind) : by({ match, target, content }) };
  });
}

/** What the tag of a link has that shows its own address. */
const BARE = ' class="bare"';

/** A tag with an address in it. A tag within that address ends it early, so that the rest of the address stands in the text. */
const tagWith = (target: string, rest = ''): string => (/[<\u{96}]/u.test(target) ? `<a ${target}"${rest}>` : TAG_WITH_ATTRIBUTES);

const endsWithInk = (target: string): boolean => /\S$/.test(target);

const withBrackets = (text: string): string => text.replaceAll(String.raw`\]`, ']');

/** The entries of a menu. The blanks around their names are one separator in an id, whatever stands between them. */
const entriesOf = (items: string, mark: string): string => items.split(mark).join(`${END_TAG} `);

/** The text of a link without what else stands in its brackets (`Substitutors.extractAttributesFromText`). */
function linkText(written: string, hasList: boolean): string {
  const text = withBrackets(written);
  return hasList ? (readAttributeList(text).get('1')?.text ?? '') : text;
}

/** What the attribute `experimental` adds (`Substitutors.subMacros`). */
function withKeysAndMenus(text: string): string {
  const keys = withoutMacros(text, KEY_OR_BUTTON, ({ content }) => TAG + withBrackets(content).trim() + END_TAG, { least: 1 });
  const menus = withoutMacros(keys, MENU, ({ target, content }) => {
    const items = content.replace(/^ +/, '');
    return `${TAG}${target}${END_TAG}${items === '' ? '' : `&#160;${END_TAG} ${entriesOf(withBrackets(items), items.includes('&gt;') ? '&gt;' : ',')}`}`;
  }, { targetEnd: OPENING_BRACKET, isTarget: (target) => target !== '&' && endsWithInk(target) });
  const closing = nextOf(menus, /"/g);
  return replaceStretches(menus, MENU_IN_QUOTES, ({ index, 0: opened }, end) => {
    const closed = closing(end + 1);
    const items = menus.slice(end, closed?.[0]);
    if (closed === undefined || !items.includes(' &gt; ')) return null;
    return { to: closed[1], by: opened.startsWith('\\') ? menus.slice(index + 1, closed[1]) : entriesOf(items, '&gt;') };
  });
}

/** Puts a tag in the place of each anchor. */
function withoutAnchors(text: string): string {
  const closingPair = nextOf(text, /\]\]/g);
  const endOfId = nextOf(text, NOT_IN_ANCHOR);
  const closing = nextOf(text, CLOSING_BRACKET);
  return replaceStretches(text, ANCHOR, ({ index, 0: opened, 1: comma, 2: macro }, end) => {
    const bracket = macro === undefined ? undefined : endOfId(end)?.[0];
    let to: number | undefined = end;
    if (comma !== undefined) to = closingPair(end + 1)?.[1];
    else if (macro !== undefined) to = bracket === undefined || text[bracket] !== '[' ? undefined : closing(bracket + 1)?.[1];
    if (to === undefined) return null;
    return { to, by: opened.startsWith('\\') ? text.slice(index + 1, to) : TAG_WITH_ATTRIBUTES };
  });
}

/** What a path ends with from the last dot in its file name on, or nothing without one. */
function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/') ? path.slice(dot) : '';
}

/** Whether a path names a document by its source, by the file that a macro or the marks of a cross reference take for one. */
const isSource = (path: string, isMacro: boolean): boolean => (isMacro ? path.endsWith('.adoc') : holdsDirectives(path));

/** An address in a text without the punctuation behind it (`Substitutors.subMacros`). */
function bareTarget(written: string): string {
  let end = written.length;
  while (end > 0 && ',.?!)'.includes(written[end - 1])) end--;
  if (end > 0 && ';:'.includes(written[end - 1])) end -= written[end - 2] === ')' ? 2 : 1;
  return written.slice(0, end);
}

/** Leaves out what stands between `<` and `>`, and puts something in its place. */
function withoutTags(text: string, by: string): string {
  const closing = nextOf(text, />/g);
  return replaceStretches(text, /</g, (_, end) => {
    const closed = closing(end);
    return closed === undefined || closed[0] === end ? null : { to: closed[1], by };
  });
}

/** Turns the text of one title into what the render shows of it, with a tag for a tag (`Substitutors.applySubs`). */
class TitleText {
  private readonly passed = new Map<number, { readonly text: string; readonly steps: readonly Substitution[]; readonly isUsed: boolean }>();
  private readonly isCompatible: boolean;

  constructor(private readonly attributes: DocumentAttributes, private readonly notes: DocumentAttributes | null) {
    this.isCompatible = attributes.has('compat-mode');
  }

  shown(title: string): string {
    const text = withoutPassthroughs(title.replaceAll(HOLE_MARK, ''), this.isCompatible, (inner, steps) => {
      const index = this.passed.size;
      this.passed.set(index, { text: inner, steps, isUsed: false });
      return `\u{96}${index}\u{97}`;
    });
    return this.filled(this.after(text, NORMAL_SUBSTITUTIONS));
  }

  private after(text: string, steps: readonly Substitution[]): string {
    let shown = text;
    for (const step of steps) {
      if (shown.length <= MAX_QUOTED_LENGTH) shown = this.afterStep(shown, step);
    }
    return shown;
  }

  private afterStep(text: string, step: Substitution): string {
    switch (step) {
      case 'specialcharacters': {
        return withEntities(text);
      }
      case 'quotes': {
        return withQuotes(text, this.isCompatible, tagOf);
      }
      case 'attributes': {
        return this.attributes.substitute(text);
      }
      case 'replacements': {
        return this.withReplacements(text);
      }
      case 'macros': {
        return this.withMacros(text);
      }
      default: {
        return text;
      }
    }
  }

  /** Puts what was taken out back in, after its own steps (`Substitutors.restorePassthroughs`). */
  private filled(text: string): string {
    return text.replaceAll(HOLE, (_, index: string) => {
      const passed = this.passed.get(Number(index));
      // One in an address stands in its text as well. An attribute can hold the marks of another, even of the one it is in.
      if (passed === undefined) return '';
      this.passed.delete(Number(index));
      const shown = this.filled(this.after(passed.text, passed.steps));
      if (!passed.isUsed) this.passed.set(Number(index), { ...passed, isUsed: true });
      return shown;
    });
  }

  private withReplacements(text: string): string {
    if (!REPLACEABLE.test(text)) return text;
    let shown = text;
    for (const [pattern, by] of REPLACED) {
      shown = shown.replaceAll(pattern, (match: string, before: string) =>
        match.includes('\\') ? match.replaceAll('\\', '') : before + by,
      );
    }
    return shown.replaceAll(ENTITY, '&');
  }

  private withMacros(text: string): string {
    const shown = this.withLinks(this.withIndexTerms(this.withImages(this.attributes.has('experimental') ? withKeysAndMenus(text) : text)));
    return withoutMacros(this.withReferences(withoutAnchors(shown)), FOOTNOTE, ({ match: [opened, isOld, id], content }) => {
      if (content === '' && id === undefined) return `${opened}]`;
      if (this.notes === null) return '';
      const comma = isOld === undefined ? -1 : content.indexOf(',');
      const name = isOld === undefined ? id : content.slice(0, comma === -1 ? undefined : comma);
      const number = this.notes.footnote(name, isOld === undefined ? content !== '' : comma !== -1);
      return TAG_WITH_ATTRIBUTES + (number ?? name ?? '') + END_TAG;
    });
  }

  private withImages(text: string): string {
    return withoutMacros(text, IMAGE, ({ match: [, kind], target, content }) => {
      const isImage = kind === 'mage';
      const list = readAttributeList(withBrackets(content));
      const file = target.slice(target.lastIndexOf('/') + 1);
      const name = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
      const shown = (list.get('alt') ?? (isImage ? list.get('1') : undefined))?.text ?? name.replaceAll(/[_-]/g, ' ');
      return isImage || this.attributes.has('icons') ? tagWith(target, ` alt="${shown}"`) : `${TAG_WITH_ATTRIBUTES}[${shown}&#93;${END_TAG}`;
    }, { targetEnd: OPENING_BRACKET, isTarget: endsWithInk });
  }

  private withIndexTerms(text: string): string {
    const closing = nextOf(text, CLOSING_BRACKET);
    const closingPair = nextOf(text, /\)\)(?!\))/g);
    return replaceStretches(text, INDEX_TERM, ({ index, 0: opened, 1: isShown }, end) => {
      const closed = (isShown === undefined ? closingPair : closing)(end + 1);
      if (closed === undefined) return null;
      const [close, to] = closed;
      const inner = text.slice(end, close);
      const isHidden = isShown === undefined ? inner.startsWith('(') && inner.endsWith(')') : isShown === '';
      if (opened.startsWith('\\')) return { to, by: isShown === undefined && isHidden ? inner : text.slice(index + 1, to) };
      if (isHidden) return { to, by: '' };
      return { to, by: isShown === undefined ? inner.split(/ &(?:gt|amp);&gt; /, 1)[0] : linkText(inner, inner.includes('=')) };
    });
  }

  private withLinks(text: string): string {
    const linked = this.withAddresses(text);
    return withoutMacros(linked, LINK, ({ match: [, mail], target, content }) => {
      const label = linkText(content, !this.isCompatible && content.includes(mail === undefined ? '=' : ','));
      return tagWith(target, label || mail !== undefined ? '' : BARE) + (label || target) + END_TAG;
    }, { targetEnd: BLANK_OR_OPENING_BRACKET });
  }

  /** Makes links of the addresses that name their scheme, with a text in brackets behind them or without. */
  private withAddresses(text: string): string {
    const endOfTarget = nextOf(text, BLANK_OR_BRACKET);
    const closing = nextOf(text, CLOSING_BRACKET);
    const hidesScheme = this.attributes.has('hide-uri-scheme');
    const bareLink = this.bareLinksIn(text, hidesScheme);
    return replaceStretches(text, URL, (match, end) => {
      const bracket = endOfTarget(end)?.[0];
      const closed = bracket === undefined || text[bracket] !== '[' ? undefined : closing(bracket + 1);
      if (bracket === undefined || closed === undefined) return bareLink(match, end);
      const { index, 1: before, 2: slash, 3: scheme } = match;
      const [close, to] = closed;
      if (slash !== '') return { to, by: before + text.slice(index + before.length + 1, to) };
      const content = text.slice(bracket + 1, close);
      const label = linkText(content, !this.isCompatible && content.includes('='));
      const target = text.slice(end, bracket);
      const link = tagWith(target, label ? '' : BARE) + (label || (hidesScheme ? '' : scheme) + target) + END_TAG;
      return { to, by: before === 'link:' ? link : before + link };
    });
  }

  /** Finds what an address without a text in brackets becomes, or null for what is no link. */
  private bareLinksIn(text: string, hidesScheme: boolean): (match: RegExpExecArray, end: number) => Replaced | null {
    const endOfBare = nextOf(text, /[\s[\]<]/g);
    const endInAngles = nextOf(text, /\s|&gt;/g);
    return ({ 1: before, 2: slash, 3: scheme }, end) => {
      const closed = before.endsWith('&lt;') ? endInAngles(end + 1) : undefined;
      const isInAngles = closed !== undefined && text[closed[0]] === '&';
      const written = isInAngles ? text.slice(end, closed[0]) : bareTarget(text.slice(end, endOfBare(end)?.[0]));
      const isLink = slash === '' && !['link:', '"', "'"].includes(before) && written !== '';
      if (!isLink) return null;
      const link = tagWith(written, BARE) + (hidesScheme ? '' : scheme) + written + END_TAG;
      // What it ends before can be the end of an entity, which is none any more then.
      return { to: end + written.length, by: before + link };
    };
  }

  private withReferences(text: string): string {
    const bracket = nextOf(text, OPENING_BRACKET);
    const closing = nextOf(text, CLOSING_BRACKET);
    const closingMarks = nextOf(text, /&gt;&gt;/g);
    return replaceStretches(text, CROSS_REFERENCE, ({ index, 0: opened, 1: macro }, end) => {
      const targetEnd = (macro === undefined ? closingMarks : bracket)(end + 1);
      const closed = macro === undefined || targetEnd === undefined ? targetEnd : closing(targetEnd[1]);
      if (targetEnd === undefined || closed === undefined) return null;
      const [close, to] = closed;
      if (opened.startsWith('\\')) return { to, by: text.slice(index + 1, to) };
      const target = text.slice(end, targetEnd[0]);
      const content = text.slice(targetEnd[1], close);
      const [id, ...rest] = macro === undefined ? target.split(',') : [target];
      const label = macro === undefined ? rest.join(',').replace(/^ +/, '') : linkText(content, !this.isCompatible && content.includes('='));
      return { to, by: tagWith(id) + (label || this.nameOf(id, macro !== undefined)) + END_TAG };
    });
  }

  /** What a cross reference without a text shows: the page of another document, or the id, as if nothing had it yet. */
  private nameOf(target: string, isMacro: boolean): string {
    const { isCompatible } = this;
    const hash = isCompatible ? -1 : target.search(/(?<!&)#/);
    if (hash === 0) return target === '#' ? '[^top]' : target;
    const path = hash === -1 ? target : target.slice(0, hash);
    const extension = extensionOf(path);
    if (hash === -1 && !(isMacro && !isCompatible && extension !== '')) return target;
    const name = isSource(path, isMacro) ? path.slice(0, -extension.length) : path;
    // Marks name a page by any path in front of a `#`, and a macro only by that of a source or one without an extension.
    const isPage = !isMacro || extension === '' || extension === '.adoc';
    const prefix = this.attributes.get('relfileprefix') ?? '';
    return prefix + name + (isPage ? this.pageSuffix : '');
  }

  /** What the names of the pages of other documents end with. */
  private get pageSuffix(): string {
    return this.attributes.get('relfilesuffix') ?? this.attributes.get('outfilesuffix') ?? '.html';
  }
}

/** Puts the separator in the place of blanks, dots and dashes, once for several in a row. */
function separated(text: string, separator: string): string {
  let id = '';
  let isSeparated = false;
  for (const character of text) {
    const separates = character === separator || ' .-'.includes(character);
    if (!separates) id += character;
    else if (!isSeparated) id += separator;
    isSeparated = separates;
  }
  return isSeparated ? id.slice(0, -1) : id;
}

const withTags = (title: string, attributes: DocumentAttributes, notes: DocumentAttributes | null): string =>
  title.length <= MAX_QUOTED_LENGTH && MARKUP.test(title) ? new TitleText(attributes, notes).shown(title) : title;

/**
 * Gives the letters of a title that the page shows, as its contents list has them, but no numbers of footnotes.
 *
 * @param title - The title as it is written.
 * @param attributes - Those at its place, which a `{set:}` in the title changes.
 * @returns The title without its markup.
 */
export const plainTitle = (title: string, attributes: DocumentAttributes): string => asShown(withoutTags(withTags(title, attributes, null), ''));

/**
 * Counts the footnotes in the title of a block, which are read with it where it has a reference to an attribute.
 *
 * @param title - The title as it is written.
 * @param attributes - Those at its place, of which nothing else changes.
 */
export function countFootnotes(title: string, attributes: DocumentAttributes): void {
  if (title.includes('{') && title.includes('footnote')) withTags(title, attributes.copy(), attributes);
}

/**
 * The id the render makes of a title that has none (`Section.generateId`), before a number goes behind one that is taken.
 *
 * @param title - The title as it is written.
 * @param attributes - Those at its place, which a `{set:}` in the title changes.
 * @param notes - Those that number the footnotes.
 * @returns The id, which can be empty.
 */
export function sectionId(title: string, attributes: DocumentAttributes, notes = attributes): MadeId {
  const prefix = attributes.get('idprefix') ?? '_';
  const separator = (attributes.get('idseparator') ?? '_').slice(0, 1);
  const shown = withTags(title, attributes, notes);
  const text = prefix + withoutTags(shown.toLowerCase(), '<').replaceAll(NOT_IN_AN_ID, '');
  if (separator === '') return { id: text.replaceAll(' ', ''), separator };
  const id = separated(text, separator);
  return { id: prefix === '' && id.startsWith(separator) ? id.slice(1) : id, separator };
}

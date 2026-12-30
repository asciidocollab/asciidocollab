import { IdCollector, type FileTexts, type IdsOfReading, type Link } from './ids-of-reading';
import { asShown } from './document-attributes';
import { holdsDirectives } from './include-selection';
import { EXTENSION, hashIn, idsWithValues, leadsToFile, referencesWritten, withValues } from './inline-ids';
import { filesIncluded, NamesInSettings, type NamesOnPage } from './names-in-settings';
import { isShown, kindIn, placesIn, structureAround, type JudgedDocument, type JudgedLines } from './own-readings';
import type { ReadOptions } from './read-options';
import type { ReadingCost, SettingReading } from './setting-readings';
import { linesOf } from './source-line';
import type { StructureEvent } from './structure';

/** Which cross references of a file lead nowhere. */
export interface DeadLinks {
  /** By their places. */
  readonly links: readonly Link[];
  /**
   * Whether each one was looked at in the reading its line is judged by. In a book with a great many conditions that change
   * the text below them this takes too long, and what the texts have as a whole decides about the rest.
   */
  readonly isExact: boolean;
}

/**
 * Tells whether the texts of a project have something with a name, whatever their conditions are.
 *
 * @param target - As the cross reference has it, with the name of a file or without. That of a file alone has a hash behind it.
 */
export type IsNamed = (target: string) => boolean;

/** How many lines are read, and how many bytes taken, for names below the lines of the links. */
const MAX_LINES_READ_ON = 300_000;
const MAX_BYTES_READ_ON = 50_000_000;

/** How many lines are read for names that no text is known to have. */
const MAX_LINES_FOR_UNKNOWN = 60_000;

/** How many links are looked for in readings that are not their own. */
const MAX_TRIES = 1_000_000;

/** How many pieces of the document are read on at first. */
const PIECES_READ_ON = 8;

const ASCIIDOC_EXTENSION = /\.(?:adoc|asciidoc|asc|ad|txt)$/;

/** The path of a file as the document names it, without its extension. */
function pathFrom(document: string, file: string): string {
  const from = document.split('/').slice(0, -1);
  const to = file.split('/');
  let same = 0;
  while (same < Math.min(from.length, to.length - 1) && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/').replace(EXTENSION, '');
}

/** The paths that lead to the page itself: those of the document and of the files it includes as a whole. */
const pathsOfPage = (document: string, events: readonly StructureEvent[]): Set<string> =>
  new Set([document, ...filesIncluded(events).filter((file) => holdsDirectives(file))].map((file) => pathFrom(document, file)));

/**
 * Finds the id a cross reference leads to (`Substitutors.subMacros`).
 *
 * @param target - What it is written with.
 * @param isMacro - Whether that stands in an `xref:` macro and not between angle brackets.
 * @param isOfPage - Whether a path without its extension is one of the page.
 * @returns The id, or null where it leads to the top of a page or to another one.
 */
function idIn(target: string, isMacro: boolean, isOfPage: (path: string) => boolean): string | null {
  const hash = hashIn(target);
  if (hash === 0) return target.slice(1) || null;
  if (hash === -1) return leadsToFile(target, isMacro) ? null : target;
  const written = target.slice(0, hash);
  const path = isMacro ? written.replace(/\.adoc$/, '') : written.replace(ASCIIDOC_EXTENSION, '');
  if (isMacro && path === written && EXTENSION.test(path)) return null;
  return isOfPage(path) ? target.slice(hash + 1) || null : null;
}

/** A cross reference, and the ids it leads to: more than one where it waits in an entry with an attribute in it, none where it names another page. */
interface ReadLink {
  readonly link: Link;
  /** What it is written with, and attributes replaced. */
  readonly target: string;
  readonly ids: readonly string[];
  /** Whether it can also have the text of a title: only one without a hash does, and none in the compatibility mode. */
  readonly canNameTitle: boolean;
}

/** A text that is no id, but can be a title. */
const mayBeTitle = (id: string): boolean => id.includes(' ') || id.toLowerCase() !== id;

const leadsTo = ({ ids, canNameTitle }: ReadLink, names: NamesOnPage): boolean => ids.some((id) => names.has(id) || (canNameTitle && mayBeTitle(id) && names.hasTitle(asShown(id))));

/** Finds the cross references in one file that lead nowhere. */
class LinkJudge {
  private isExact = true;
  private tries = 0;
  private maxLines = MAX_LINES_READ_ON;
  private readonly names: NamesInSettings;
  private readonly before: ReadingCost;
  private readonly paths: ReadonlySet<string>;

  constructor(private readonly judged: JudgedDocument, private readonly ofDocument: IdsOfReading, private readonly texts: FileTexts, private readonly file: string, private readonly isNamed: IsNamed, start: ReadOptions['start']) {
    this.names = new NamesInSettings(judged, texts, start);
    this.before = { ...judged.settings.cost };
    this.paths = pathsOfPage(judged.read.text.file, judged.reading.events);
  }

  *judge(): Generator<void, DeadLinks> {
    const { readings, leftOut, isExact } = yield* this.judged.judgeInSteps(this.file);
    this.isExact = isExact;
    this.before.work = this.judged.settings.cost.work;
    const dead: Link[] = isExact ? [] : this.deadAsWritten(leftOut);
    const waiting = new Map<SettingReading, readonly ReadLink[]>();
    const unnamed = new Map<SettingReading, readonly ReadLink[]>();
    for (const lines of readings) {
      const { setting } = lines;
      const links = this.linksIn(lines);
      const names = this.namesFor(setting, links);
      // The page of a reading can include the file of a cross reference further down.
      const isElsewhere = (one: ReadLink): boolean => one.ids.length === 0 && (this.isInProject(one) || setting === null || hashIn(one.target) < 1);
      for (const one of links) if (isElsewhere(one) && !this.isInProject(one)) dead.push(one.link);
      const left = links.filter((one) => !isElsewhere(one) && !leadsTo(one, names));
      // What stands in no text is in no reading either, so that there is nothing to look for further down.
      if (setting === null) for (const { link } of left) dead.push(link);
      else for (const [all, isNamed] of [[waiting, true], [unnamed, false]] as const) all.set(setting, left.filter((one) => this.isInProject(one) === isNamed));
      yield;
    }
    for (const link of yield* this.search(waiting, () => [])) dead.push(link);
    const { isExact: isExactForNamed } = this;
    Object.assign(this.before, this.judged.settings.cost);
    this.tries = 0;
    this.maxLines = MAX_LINES_FOR_UNKNOWN;
    // Not every name a reading makes is known, such as the id of an image. Where looking for them takes too long, they are most likely not there.
    for (const link of yield* this.search(unnamed, (left) => left)) dead.push(link);
    // A line that two readings are judged by has its links twice.
    const byPlace = new Map(dead.map((link) => [link.range.from, link]));
    return { links: [...byPlace.values()].toSorted((one, other) => one.range.from - other.range.from), isExact: isExactForNamed };
  }

  /** Whether the texts of the project have what a cross reference names. An id with a dot in it is not the file of the same name. */
  private isInProject({ target, ids }: ReadLink): boolean {
    return this.isNamed(ids.length === 0 && hashIn(target) === -1 ? `${target}#` : target);
  }

  private namesFor(setting: SettingReading | null, links: readonly ReadLink[]): NamesOnPage {
    const { names, titles } = this.ofDocument;
    if (setting !== null && links.length > 0) return this.names.in(setting);
    return { has: (id) => names.has(id), hasTitle: (text) => titles.has(text) };
  }

  /** The cross references in the lines that are judged by a reading. Without the paths of its page, those that are known so far count. */
  private linksIn({ setting, reading, lines }: Pick<JudgedLines, 'setting' | 'reading' | 'lines'>, paths: ReadonlySet<string> | null = null): ReadLink[] {
    let found = this.ofDocument.links;
    if (setting !== null) {
      const collector = new IdCollector(this.texts, true);
      collector.takeWritten(reading);
      found = collector.foundLinks;
    }
    const links = found.filter(({ fileId, line }) => fileId === this.file && lines.has(line));
    if (links.length === 0) return [];
    const { read, reading: document } = this.judged;
    const more = setting === null || paths !== null ? null : pathsOfPage(read.text.file, reading.events);
    const known = paths ?? this.paths;
    const isCompatible = reading.attributes.has('compat-mode');
    return links.map((link) => {
      const isMacro = this.texts.of(this.file).startsWith('xref:', link.range.from);
      const target = link.values ? withValues(link.target, link.values) : link.target;
      const id = isCompatible ? target : idIn(target, isMacro, (path) => known.has(path) || more?.has(path) === true);
      const canNameTitle = !isCompatible && id === target;
      if (id === null) return { link, target, ids: [], canNameTitle };
      if (link.values || !id.includes('{')) return { link, target, ids: [id], canNameTitle };
      const events = setting === null ? document.events : [...document.events, ...reading.events];
      return { link, target, ids: [id, ...idsWithValues(new Set([id]), { events, shownAttributes: reading.shownAttributes })], canNameTitle };
    });
  }

  /** The dead ones in lines nobody knows a reading of, by their text alone. */
  private deadAsWritten(lines: ReadonlySet<number>): Link[] {
    return linesOf(this.texts.of(this.file), this.file).flatMap(({ text, number, from }) => (lines.has(number) ? referencesWritten(text) : []).flatMap(({ index, text: written, name }): Link[] => (
      this.isNamed(name) ? [] : [{ kind: 'xref', target: name, fileId: this.file, line: number, range: { from: from + index, to: from + index + written.length } }]
    )));
  }

  /** Finds the links that lead nowhere in any reading that shows them. Where that takes too long, `whenSpent` says which are dead. */
  private *search(waiting: Map<SettingReading, readonly ReadLink[]>, whenSpent: (left: readonly ReadLink[]) => readonly ReadLink[]): Generator<void, readonly Link[]> {
    for (const [setting, links] of waiting) {
      yield;
      waiting.set(setting, yield* this.readOn(setting, links));
    }
    return (yield* this.lookElsewhere(waiting, whenSpent)).map(({ link }) => link);
  }

  private get isSpent(): boolean {
    const { work, bytes } = this.judged.settings.cost;
    const isSpent = work - this.before.work > this.maxLines || bytes - this.before.bytes > MAX_BYTES_READ_ON || this.tries > MAX_TRIES;
    if (isSpent) this.isExact = false;
    return isSpent;
  }

  /** Reads on until the names are found, and gives the links whose names are not. Where that takes too long, {@link lookElsewhere} drops them. */
  private *readOn(setting: SettingReading, links: readonly ReadLink[]): Generator<void, readonly ReadLink[]> {
    let left = links;
    for (let count = PIECES_READ_ON; left.length > 0 && !setting.isAtEnd && !this.isSpent; count *= 2) {
      yield* setting.readOn(count);
      yield;
      const names = this.names.in(setting);
      left = left.filter((link) => !leadsTo(link, names));
    }
    return left;
  }

  /** Where the cross references in some lines stand that lead somewhere in a reading: it can show one as it is written, or let it lead to another page. */
  private livingIn(setting: SettingReading, lines: ReadonlySet<number>, names: NamesOnPage): ReadonlySet<number> {
    const { read, reading: document, parts } = this.judged;
    const events = setting.way.flatMap((one) => ('piece' in one ? [one.piece.found] : parts.slice(one.from, one.to))).flatMap((part) => part.events);
    const reading = structureAround(setting, { lines, steps: setting.steps }, this.file, document);
    return new Set(this.linksIn({ setting, reading, lines }, pathsOfPage(read.text.file, events)).filter((one) => leadsTo(one, names)).map(({ link }) => link.range.from));
  }

  /**
   * Looks for names in the other readings that lines are judged by and that show the link too: what it leads to can need
   * a condition of its own.
   */
  private *lookElsewhere(waiting: ReadonlyMap<SettingReading, readonly ReadLink[]>, whenSpent: (left: readonly ReadLink[]) => readonly ReadLink[]): Generator<void, readonly ReadLink[]> {
    let left = [...waiting.values()].flat();
    const files = new Set(left.length === 0 ? [] : [this.file, ...this.judged.reading.lines.keys()]);
    const tried = new Set<SettingReading>();
    for (const file of files) {
      const { readings } = yield* this.judged.judgeInSteps(file);
      for (const { setting, reading } of readings) {
        for (const other of reading.lines.keys()) files.add(other);
        if (setting === null || tried.has(setting)) continue;
        if (left.length === 0 || this.isSpent) return whenSpent(left);
        tried.add(setting);
        yield* setting.readTo(null);
        yield;
        this.tries += left.length + setting.steps.length;
        const places = placesIn(setting.steps.map(({ piece }) => piece.found), this.file);
        if (places.length === 0) continue;
        const names = this.names.in(setting);
        const perhaps = left.filter((one) => isShown(kindIn(places, one.link.line)) && (one.ids.length === 0 || leadsTo(one, names)));
        if (perhaps.length === 0) continue;
        const living = this.livingIn(setting, new Set(perhaps.map(({ link }) => link.line)), names);
        left = left.filter((one) => !living.has(one.link.range.from));
      }
    }
    return left;
  }
}

/**
 * Finds the cross references of a file that lead nowhere. One that the document shows is judged by the document alone.
 * One that a condition leaves out leads somewhere if any of the readings that lines are judged by shows both it and the name.
 *
 * @param file - One that the document reaches.
 * @param document - The document with the readings of its lines, and what stands on its page.
 * @param isNamed - Says what the texts of the project have. It decides about links to other pages.
 * @returns The links with their places.
 */
export function deadLinksInSteps(file: string, document: { readonly judged: JudgedDocument; readonly ids: IdsOfReading; readonly texts: FileTexts; readonly start: ReadOptions['start'] }, isNamed: IsNamed): Generator<void, DeadLinks> {
  return new LinkJudge(document.judged, document.ids, document.texts, file, isNamed, document.start).judge();
}

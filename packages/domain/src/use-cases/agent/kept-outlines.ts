import { KeptSections, type FileSection, type IncludeResolver, type ReadOptions } from '@asciidocollab/asciidoc-core';
import type { AgentGrant } from '../../entities/agent/agent-grant';
import type { FileNode } from '../../entities/file-node';
import type { CollaborativeReadError } from '../../ports/storage/collaborative-document-service';
import { resolveIncludeTarget } from '../../services/asciidoc-path';
import { tokenOfParts } from '../../text/text-token';
import type { Result } from '../../types/result';
import { pathAllowedByPatterns } from '../../value-objects/agent/path-pattern';
import type { AgentGrantId } from '../../value-objects/ids/agent-grant-id';
import type { FileNodeId } from '../../value-objects/ids/file-node-id';
import type { ProjectId } from '../../value-objects/ids/project-id';
import type { ProjectTexts } from '../content/project-texts';
import { agentPath } from './agent-read-support';
import { othersHaveRun } from '../content/turns';
import { KeptWithin } from './kept-within';

/** How much memory all outlines of a process take together, in bytes. */
export const KEPT_OUTLINES_BYTES = 128 * 1024 * 1024;

/** What a character and a section take in memory. */
const BYTES = { character: 2, section: 250 };

/** The include directives of a text whose targets need no attribute; the others are found while reading. */
const INCLUDES = /^include::([^[\n\r\u2028\u2029]+)\[/gm;

/** No entry of a document changes this in the preview, which shows its title whatever the document says. */
const LOCKED: ReadonlySet<string> = new Set(['showtitle']);

/** Which files somebody may see. */
export type OutlineRights = Pick<AgentGrant, 'scopes' | 'pathPatterns'>;

/** A file whose sections are wanted. */
export interface WantedOutline {
  /** The project it is in. */
  readonly projectId: ProjectId;
  /** The file itself, which the caller has made sure may be read. */
  readonly file: FileNode;
  /** Its text at the version the outline is for, with `\n` line endings. */
  readonly content: string;
  /** What the reader may see of the files it includes. */
  readonly rights: OutlineRights;
  /** The files of the project. */
  readonly nodes: readonly FileNode[];
  /** What is set before the document: by the render, and by the project's render options. */
  readonly attributes: ReadonlyMap<string, string>;
}

/** The sections of a file as its document has them, with the numbers and levels that included files give them. */
export interface KeptOutline {
  /** The sections of the file itself, from the first line to the last. */
  readonly sections: readonly FileSection[];
  /** The paths of the included files it is made of. */
  readonly included: readonly string[];
  /**
   * The paths of the files it includes whose text could not be had, so that sections can be missing and ids and levels
   * can be others. A file the reader may not see is never named.
   */
  readonly unread: readonly string[];
  /** Whether the file can have titles that are not among the sections, as it has too many conditions to follow them all. */
  readonly mayMissTitles: boolean;
  /** Names all this, and so becomes another one when an included file, a render option or a right changes any of it. */
  readonly token: string;
  /** How many lines had to be read for it. */
  readonly linesRead: number;
}

/** To whom an outline was shown, and of what. */
export interface GivenOutline {
  /** Whose it is. */
  readonly grantId: AgentGrantId;
  /** What that one could see. */
  readonly rights: OutlineRights;
  /** The file. */
  readonly fileId: FileNodeId;
  /** The version of its text. */
  readonly version: number;
}

/** A section that was shown: the name it had and the lines it spans. */
export interface SectionLines {
  /** Its id as the render makes it, or null when it has none. */
  readonly id: string | null;
  /** Its first and last line, from 1. */
  readonly lines: { readonly from: number; readonly to: number };
}

/** What is known of the text of a file. */
type KnownText = { readonly token: string; readonly content: string } | 'missing' | 'unavailable';

interface KeptReading {
  /** What the next one goes on from; null when it is too large, or a limit was reached. */
  readonly sections: KeptSections | null;
  readonly outline: KeptOutline;
  /** The text of the file itself. */
  readonly content: string;
  /** What was found at the paths it includes. The outline is the same as long as all this is. */
  readonly found: ReadonlyMap<string, string>;
  /** The files it was made of, which are asked for at once the next time. */
  readonly files: readonly string[];
}

/** A reading that is going. */
interface GoingReading {
  readonly content: string;
  /** The texts it reads, as far as it has them. */
  readonly included: IncludedTexts;
  /** Resolves when it is over, also when it failed. */
  readonly end: Promise<void>;
}

/** Which files somebody may see at all, for the name of what is kept for them: others with the same rights see the same. */
const nameOfRights = ({ scopes, pathPatterns }: OutlineRights): readonly unknown[] => [scopes.includes('files:read'), pathPatterns.map(({ value }) => value)];

/**
 * Tells whether two may see the same files.
 *
 * @param one - What one may see.
 * @param other - What the other may see.
 * @returns True when an outline made for one is right for the other.
 */
export const seeTheSame = (one: OutlineRights, other: OutlineRights): boolean => JSON.stringify(nameOfRights(one)) === JSON.stringify(nameOfRights(other));

const nameOfGiven = ({ grantId, rights, fileId, version }: GivenOutline): string => JSON.stringify(['given', grantId.value, nameOfRights(rights), fileId.value, version]);

const lengthOf = (texts: Iterable<string>): number => {
  let characters = 0;
  for (const text of texts) characters += text.length;
  return characters * BYTES.character;
};

const sizeOfSections = (sections: readonly FileSection[]): number =>
  sections.length * BYTES.section + lengthOf(sections.flatMap(({ title, shownTitle, id }) => [title, shownTitle, id]));

/**
 * The outlines assistants ask for. Each is worked out once, and after a change only as far as the change goes.
 *
 * Whether a text is still the same is asked anew each time, so nothing old is ever given. What is dropped for want of
 * room is worked out again and comes out the same.
 */
export class KeptOutlines {
  /** Each with no content where the file holds no text. */
  private readonly texts = new Map<string, { readonly token: string; readonly content: string | null }>();
  private readonly readings = new Map<string, KeptReading>();
  private readonly going = new Map<string, GoingReading>();
  private readonly given = new Map<string, readonly SectionLines[]>();
  private readonly room: KeptWithin;

  /**
   * @param reader - Reads the included files.
   * @param budget - How many bytes all that is kept may take.
   * @param pause - Lets others run between two parts of a long document.
   */
  constructor(private readonly reader: Pick<ProjectTexts, 'read'>, private readonly budget = KEPT_OUTLINES_BYTES, private readonly pause: () => Promise<void> = othersHaveRun) {
    this.room = new KeptWithin(budget);
  }

  /** About how many bytes all that is kept takes. */
  get bytes(): number {
    return this.room.bytes;
  }

  /**
   * Finds the sections of a file. An included file the reader may not see is never asked for, whether or not there is
   * one, and what stands below it is read as if nothing were known of it.
   *
   * @param wanted - The file, its text and who asks.
   * @returns The outline, or "unavailable" when the texts of included files can not be read now.
   * @throws {Error} Only on a storage failure.
   */
  async outlineOf(wanted: WantedOutline): Promise<Result<KeptOutline, CollaborativeReadError>> {
    const { file, rights, content, attributes, projectId } = wanted;
    const ownPath = agentPath(file);
    const name = JSON.stringify(['reading', file.id.value, ownPath, nameOfRights(rights), [...attributes]]);
    const included = new IncludedTexts(wanted, (files) => this.textsOf(projectId, files));
    let loaded = await included.load([...included.namedIn(ownPath, content), ...included.among(this.readings.get(name)?.files ?? [])]);
    // Whoever has found the same texts waits for the one who reads them, but only once: nobody waits for one after another.
    for (let hasWaited = false; loaded.success; hasWaited = true) {
      const kept = this.keptFor(name, content, included);
      if (kept !== null) return { success: true, value: kept };
      const going = this.going.get(name);
      if (hasWaited || going?.content !== content || !included.agreesWith(going.included)) return this.readAlone(name, wanted, included);
      await going.end;
      // That one may have found more files while it read.
      loaded = await included.load(included.among(this.readings.get(name)?.files ?? []));
    }
    return loaded;
  }

  /** What is kept, if it was made of the same texts. */
  private keptFor(name: string, content: string, included: IncludedTexts): KeptOutline | null {
    const kept = this.readings.get(name);
    if (kept?.content !== content || ![...kept.found].every(([path, found]) => included.foundAt(path) === found)) return null;
    this.room.use(name);
    return { ...kept.outline, linesRead: 0 };
  }

  /** Reads, and lets others know that it does. */
  private async readAlone(name: string, wanted: WantedOutline, included: IncludedTexts): Promise<Result<KeptOutline, CollaborativeReadError>> {
    const reading = this.read(name, wanted, included);
    const mine: GoingReading = { content: wanted.content, included, end: reading.then(() => undefined, () => undefined) };
    this.going.set(name, mine);
    try {
      return await reading;
    } finally {
      if (this.going.get(name) === mine) this.going.delete(name);
    }
  }

  private async read(name: string, { file, content, attributes }: WantedOutline, included: IncludedTexts): Promise<Result<KeptOutline, CollaborativeReadError>> {
    const ownPath = agentPath(file);
    const sections = this.readings.get(name)?.sections ?? new KeptSections();
    let loaded: Result<null, CollaborativeReadError> = { success: true, value: null };
    while (loaded.success) {
      const unread = new Set<FileNode>();
      const found = new Map<string, string>();
      const options: ReadOptions = {
        file: ownPath,
        attributes: new Map([...attributes, ['embedded', ''], ['showtitle', '']]),
        locked: LOCKED,
        resolveInclude: included.resolver(unread, found),
      };
      const steps = sections.readInSteps(content, options);
      let step = steps.next();
      while (step.done !== true && unread.size === 0) {
        await this.pause();
        step = steps.next();
      }
      if (step.done === true && unread.size === 0) {
        const paths = included.pathsOf(found);
        const mayMissTitles = !sections.isExact;
        const token = tokenOfParts([JSON.stringify([step.value, paths.unread, mayMissTitles])]);
        const outline = { sections: step.value, included: paths.read, unread: paths.unread, mayMissTitles, token, linesRead: sections.linesRead };
        this.keep(name, { sections, outline, content, found, files: included.nodesAt(found).map(({ id }) => id.value) }, included.contentsOf(included.nodesAt(found)));
        return { success: true, value: outline };
      }
      loaded = await included.load([...unread]);
    }
    return loaded;
  }

  /**
   * Remembers an outline somebody was shown, for the edits that name its sections.
   *
   * @param to - Who was shown what.
   * @param sections - Its sections.
   */
  give(to: GivenOutline, sections: readonly SectionLines[]): void {
    const name = nameOfGiven(to);
    this.given.set(name, sections.map(({ id, lines }) => ({ id, lines })));
    this.room.put(name, sections.length * BYTES.section + lengthOf([name, ...sections.map(({ id }) => id ?? '')]), () => this.given.delete(name));
  }

  /**
   * The outline somebody was shown.
   *
   * @param to - Who was shown what.
   * @returns Its sections, or null when it is not kept any more.
   */
  givenTo(to: GivenOutline): readonly SectionLines[] | null {
    const name = nameOfGiven(to);
    this.room.use(name);
    return this.given.get(name) ?? null;
  }

  private keep(name: string, reading: KeptReading, included: Iterable<string>): void {
    const { sections, outline, content, found } = reading;
    const size = sections?.size ?? 0;
    const alone = sizeOfSections(outline.sections) + lengthOf([name, content, ...outline.included, ...outline.unread, ...[...found].flat()]);
    // It holds the texts it was made of, also when newer ones are kept for others by now.
    const whole = size + alone + lengthOf(included);
    const isWhole = size > 0 && whole <= this.budget;
    this.readings.set(name, isWhole ? reading : { ...reading, sections: null });
    this.room.put(name, isWhole ? whole : alone, () => this.readings.delete(name));
  }

  /** The texts of files as they are now, of which only those that are not kept are sent. */
  private async textsOf(projectId: ProjectId, files: readonly FileNode[]): Promise<Result<ReadonlyMap<string, KnownText>, CollaborativeReadError>> {
    // Another request can put in a newer text or drop this one while this request waits.
    const had = new Map(files.map(({ id }) => [id.value, this.texts.get(id.value)]));
    const read = await this.reader.read(projectId, files.map((file) => ({ file, have: had.get(file.id.value)?.token ?? null })));
    if (!read.success) return read;
    const texts = new Map<string, KnownText>();
    for (const [id, old] of had) {
      const answer = read.value.get(id);
      const isUnreadable = answer?.kind === 'unreadable';
      const token = answer?.kind === 'text' || isUnreadable ? answer.token : old?.token;
      const sent = answer?.kind === 'text' ? answer.content : null;
      const content = answer?.kind === 'known' || sent === old?.content ? old?.content : sent;
      if (answer?.kind === 'none') texts.set(id, 'missing');
      else if (answer === undefined || token === undefined || content === undefined) texts.set(id, 'unavailable');
      else {
        texts.set(id, content === null ? 'unavailable' : { token, content });
        this.texts.set(id, { token, content });
        this.room.put(`text ${id}`, lengthOf([id, token, content ?? '']), () => this.texts.delete(id));
      }
    }
    return { success: true, value: texts };
  }
}

/** Stands for the text of a file nobody has asked for yet. */
const NOT_ASKED_FOR = 'not asked for';

/** The files one document includes, as far as its reader may see them. */
class IncludedTexts {
  private readonly texts = new Map<string, KnownText>();
  private readonly byPath: ReadonlyMap<string, FileNode>;
  private readonly rights: OutlineRights;

  constructor({ file, content, nodes, rights }: WantedOutline, private readonly read: (files: readonly FileNode[]) => Promise<Result<ReadonlyMap<string, KnownText>, CollaborativeReadError>>) {
    this.texts.set(file.id.value, { token: '', content });
    this.rights = rights;
    this.byPath = new Map(nodes.filter(({ type }) => type.value === 'file').map((node) => [agentPath(node), node]));
  }

  /** Those of some files that are still in the project and may be seen where they are now. */
  among(ids: readonly string[]): FileNode[] {
    const wanted = new Set(ids);
    return [...this.byPath].filter(([path, { id }]) => wanted.has(id.value) && this.maySee(path)).map(([, node]) => node);
  }

  /** The files a text includes, as far as they can be told without reading it. */
  namedIn(from: string, content: string): FileNode[] {
    const targets = new Set([...content.matchAll(INCLUDES)].map(([, target]) => target));
    return [...targets].flatMap((target) => {
      const place = this.placeOf(from, target);
      return typeof place === 'string' ? [] : this.nodesAt([[place.path]]);
    });
  }

  /** Reads files and all they include, a level at a time. */
  async load(files: readonly FileNode[]): Promise<Result<null, CollaborativeReadError>> {
    for (let wanted = this.unreadOf(files); wanted.length > 0; ) {
      const read = await this.read(wanted);
      if (!read.success) return read;
      for (const [id, text] of read.value) this.texts.set(id, text);
      wanted = this.unreadOf(wanted.flatMap((file) => this.contentsOf([file]).flatMap((content) => this.namedIn(agentPath(file), content))));
    }
    return { success: true, value: null };
  }

  /** The texts of those files that have one. */
  contentsOf(files: Iterable<FileNode>): string[] {
    return [...files].flatMap(({ id }) => {
      const text = this.texts.get(id.value);
      return typeof text === 'object' ? [text.content] : [];
    });
  }

  /** What there is at a path, in a word that is another one as soon as a reader would find something else there. */
  foundAt(path: string): string {
    const node = this.byPath.get(path);
    if (node === undefined) return 'no file';
    const text = this.texts.get(node.id.value) ?? NOT_ASKED_FOR;
    return typeof text === 'string' ? text : `text ${text.token}`;
  }

  /** Whether each file both know has the same text for both. */
  agreesWith(other: IncludedTexts): boolean {
    return [...this.byPath.keys()].every((path) => {
      const [mine, theirs] = [this.foundAt(path), other.foundAt(path)];
      return mine === theirs || [mine, theirs].includes(NOT_ASKED_FOR);
    });
  }

  /** The files at some paths, as far as there are any. */
  nodesAt(paths: Iterable<readonly [path: string, ...rest: string[]]>): FileNode[] {
    return [...paths].flatMap(([path]) => this.byPath.get(path) ?? []);
  }

  /** The paths of the files at some paths: those that have a text, and those whose text could not be had. */
  pathsOf(paths: Iterable<readonly [string, string]>): { readonly read: string[]; readonly unread: string[] } {
    const nodes = this.nodesAt(paths);
    const hasText = ({ id }: FileNode): boolean => typeof this.texts.get(id.value) === 'object';
    return { read: nodes.filter((node) => hasText(node)).map((node) => agentPath(node)), unread: nodes.filter((node) => !hasText(node)).map((node) => agentPath(node)) };
  }

  /** Answers the includes of a document, and notes which files have to be read first and what was found where. */
  resolver(unread: Set<FileNode>, foundAt: Map<string, string>): IncludeResolver {
    return (target, from, open) => {
      const place = this.placeOf(from, target);
      if (typeof place === 'string') return place;
      const { path } = place;
      // The preview includes no file within itself.
      if (open.has(path)) return 'missing';
      foundAt.set(path, this.foundAt(path));
      const node = this.byPath.get(path);
      if (node === undefined) return 'missing';
      const text = this.texts.get(node.id.value);
      if (text === undefined) unread.add(node);
      return typeof text === 'object' ? { file: path, content: text.content } : text ?? 'unavailable';
    };
  }

  private unreadOf(files: readonly FileNode[]): FileNode[] {
    return [...new Set(files)].filter(({ id }) => !this.texts.has(id.value));
  }

  /** Where a target leads. The rights decide before anybody looks whether there is such a file. */
  private placeOf(from: string, target: string): { readonly path: string } | 'missing' | 'unavailable' {
    const resolved = resolveIncludeTarget(from, target, new Map());
    if (!resolved.ok) return 'missing';
    return this.maySee(resolved.path) ? { path: resolved.path } : 'unavailable';
  }

  private maySee(path: string): boolean {
    return this.rights.scopes.includes('files:read') && pathAllowedByPatterns(this.rights.pathPatterns, path);
  }
}

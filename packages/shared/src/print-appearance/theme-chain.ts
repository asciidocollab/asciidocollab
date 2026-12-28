/**
 * @file Which themes a theme is made of, in the order the renderer reads them.
 *
 * The rules are those of the renderer's `load_file`: a theme is read after every theme it extends, each
 * file is read once unless `!important` asks for it again, and a name is looked for in a different
 * folder depending on how it is written. Nothing here reads a file or decides whether a path is allowed.
 * The caller passes both, so there is one check of paths in the application.
 */

import { BUNDLED_THEMES } from '../render-config/bundled-themes.generated';
import { createThemeAllowance, parseThemeDocument, type ParsedTheme, type ParseThemeResult, type ThemeParseFailure } from './parse-theme';

/**
 * What became of one theme of a chain.
 *
 * `repeated` has been read before and is not read again, as in a circle. `unsupported-name` is a `.yaml`
 * file, which the renderer can only use as the selected theme. After `too-many` nothing more is read.
 */
export type ThemeChainState = 'loaded' | 'missing' | 'unreadable' | 'outside-project' | 'unsupported-name' | 'repeated' | 'too-many';

/** One theme of a chain. */
export interface ThemeChainEntry {
  /** What `extends` calls it, without `!important`. For the selected theme, its path. */
  readonly name: string;
  /** Whether it comes with the renderer or is a file of the project. */
  readonly kind: 'bundled' | 'project';
  /** The project path, when it has one. One that is `missing` keeps it, so that it can be fetched. */
  readonly path?: string;
  /** The theme that names it: its path, or its name when it comes with the renderer. None for the selected theme. */
  readonly extendedBy?: string;
  /** What became of it. */
  readonly state: ThemeChainState;
  /** What it says, when it is `loaded`. */
  readonly theme?: ParsedTheme;
  /** Why it is `unreadable`. */
  readonly problem?: ThemeParseFailure;
}

/** A theme with every theme it extends. */
export interface ThemeChain {
  /** In the order they are applied: a later one wins, and the selected theme is the last. */
  readonly entries: readonly ThemeChainEntry[];
  /**
   * Whether something in it cannot be used. The renderer then drops the whole theme, the member's own
   * settings too, so nothing can be said about inherited values.
   */
  readonly broken: boolean;
}

/** What a chain is read from. */
export interface ThemeChainInput {
  /** Project path of the selected theme. */
  readonly path: string;
  /** Its text, which may be newer than the stored one. */
  readonly text: string;
  /**
   * Find a file from another one.
   *
   * @param fromPath - The file whose folder the target is relative to.
   * @param target - The path as written.
   * @returns The project path, or `undefined` when it leaves the project.
   */
  readonly resolvePath: (fromPath: string, target: string) => string | undefined;
  /**
   * The text of a project file.
   *
   * @param path - Its project path.
   * @returns The text, or `undefined` when it is not there.
   */
  readonly readTheme: (path: string) => string | undefined;
}

/** The most themes that are read, so that `!important` in a circle comes to an end. */
const MAX_THEMES = 32;
/** The most entries of a chain, as a theme that is read again reports every name in it again. */
const MAX_ENTRIES = 1000;
const IMPORTANT = ' !important';
const YML = '.yml';
const USABLE: ReadonlySet<ThemeChainState> = new Set(['loaded', 'repeated']);

/** The renderer's own themes never change, so each is parsed once. */
const parsedBundled = new Map<string, ParseThemeResult>();

/**
 * The renderer takes the names in its base theme as they are, so an old name in it is not renamed and
 * does nothing. Every one of them is on a line of its own.
 */
function withNamesAsWritten(result: ParseThemeResult, text: string): ParseThemeResult {
  if (!result.ok) return result;
  const names = [...text.matchAll(/^[\w-]+(?=:)/gm)].flat();
  return { ok: true, theme: { ...result.theme, entries: result.theme.entries.map((entry, index) => ({ ...entry, key: names[index] })) } };
}

function bundledTheme(name: string, text: string): ParseThemeResult {
  const known = parsedBundled.get(name);
  if (known !== undefined) return known;
  const read = parseThemeDocument(text, { bundled: true });
  const parsed = name === 'base' ? withNamesAsWritten(read, text) : read;
  parsedBundled.set(name, parsed);
  return parsed;
}

/** A theme that is about to be read. */
interface Found {
  readonly name: string;
  readonly kind: ThemeChainEntry['kind'];
  readonly path?: string;
  readonly extendedBy?: string;
  /** The file whose folder the names in it are relative to, unless they begin with `./`. */
  readonly folderOf: string;
  readonly result: ParseThemeResult;
}

/** Reads one chain. */
class ChainReader {
  readonly entries: ThemeChainEntry[] = [];
  private readonly seen: Set<string>;
  private readonly allowance = createThemeAllowance();
  /** A theme that is read again costs nothing more. */
  private readonly parsed = new Map<string, ParseThemeResult>();
  private loads = 0;
  private stopped = false;

  constructor(private readonly input: ThemeChainInput) {
    // The renderer is given a `.yaml` theme under the name it can read.
    this.seen = new Set([input.path, input.path.replace(/\.yaml$/i, YML)]);
  }

  read(): void {
    const { path, text } = this.input;
    this.load({ name: path, kind: 'project', path, folderOf: path, result: parseThemeDocument(text, { allowance: this.allowance }) });
  }

  /** Read the themes a theme extends, and then the theme. */
  private load({ folderOf, result, ...entry }: Found): void {
    this.loads += 1;
    if (!result.ok) {
      this.entries.push({ ...entry, state: 'unreadable', problem: result.failure });
      return;
    }
    for (const target of result.theme.extendsTargets) {
      if (this.stopped) break;
      this.follow(target, { extendedBy: entry.path ?? entry.name, from: entry.path ?? folderOf, folderOf });
    }
    this.entries.push({ ...entry, state: 'loaded', theme: result.theme });
  }

  private follow(target: string, { extendedBy, from, folderOf }: { extendedBy: string; from: string; folderOf: string }): void {
    const force = target.endsWith(IMPORTANT);
    const name = force ? target.slice(0, -IMPORTANT.length) : target;
    const bundled = BUNDLED_THEMES.get(name);
    if (bundled !== undefined) {
      const entry = { name, kind: 'bundled', extendedBy } as const;
      // A project path never has a colon in front.
      if (this.mayLoad(`:${name}`, entry, force)) this.load({ ...entry, folderOf, result: bundledTheme(name, bundled) });
      return;
    }
    if (name.endsWith('.yaml')) {
      this.report({ name, kind: 'project', extendedBy, state: 'unsupported-name' });
      return;
    }
    const base = name.startsWith('./') ? from : folderOf;
    // Without its ending, a name is joined to the folder whatever it begins with.
    const path = this.input.resolvePath(base, name.endsWith(YML) ? name : `${name.replace(/^\/+/, '')}-theme${YML}`);
    if (path === undefined) {
      this.report({ name, kind: 'project', extendedBy, state: 'outside-project' });
      return;
    }
    const entry = { name, kind: 'project', path, extendedBy } as const;
    if (!this.mayLoad(path, entry, force)) return;
    const text = this.input.readTheme(path);
    if (text === undefined) this.report({ ...entry, state: 'missing' });
    else this.load({ ...entry, folderOf: base, result: this.parse(path, text) });
  }

  private parse(path: string, text: string): ParseThemeResult {
    const result = this.parsed.get(path) ?? parseThemeDocument(text, { allowance: this.allowance });
    this.parsed.set(path, result);
    return result;
  }

  /** Whether a theme is to be read now. Says why when it is not. */
  private mayLoad(key: string, entry: Omit<ThemeChainEntry, 'state'>, force: boolean): boolean {
    if (this.seen.has(key) && !force) {
      this.report({ ...entry, state: 'repeated' });
      return false;
    }
    this.seen.add(key);
    if (this.loads < MAX_THEMES) return true;
    this.report({ ...entry, state: 'too-many' });
    return false;
  }

  private report(entry: ThemeChainEntry): void {
    this.stopped = entry.state === 'too-many' || this.entries.length >= MAX_ENTRIES;
    this.entries.push(this.stopped ? { ...entry, state: 'too-many' } : entry);
  }
}

/**
 * Find every theme a theme is made of.
 *
 * @param input - The selected theme, and how to find the files it names.
 * @returns The themes in the order they are applied.
 */
export function loadThemeChain(input: ThemeChainInput): ThemeChain {
  const reader = new ChainReader(input);
  reader.read();
  return { entries: reader.entries, broken: reader.entries.some(({ state }) => !USABLE.has(state)) };
}

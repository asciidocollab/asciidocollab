/**
 * @file The themes a theme can be based on, and what is wrong with the ones it is based on.
 */
import { BUNDLED_THEMES, resolveThemeChain, type ThemeChain, type ThemeChainEntry, type ThemeSource } from '@asciidocollab/shared/theme';
import { relativeIncludePath } from '@/lib/asciidoc/include-path';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { pathNamedInTheme } from '@/lib/pdf/theme-path';

/** A theme to choose as the parent. */
export interface ParentOption {
  /** What the file gets in `extends`. */
  readonly value: string;
  /** What members read. */
  readonly label: string;
  /** What sets it apart, for a theme that comes with the renderer. */
  readonly description?: string;
  /** The project path of a theme file. */
  readonly path?: string;
}

/** The look that a document has without a theme, as `extends` names it. */
export const DEFAULT_PARENT = 'default';

const IMPORTANT = ' !important';

/** An escape as in a web address. The path check of the app refuses a name with one, as it may stand for another path. */
const ESCAPE = /%[\da-f]{2}/i;

/** The themes that come with the renderer, the usual one first. The two old names of others are left out. */
const BUNDLED: readonly ParentOption[] = [
  { value: DEFAULT_PARENT, label: 'Default theme', description: 'What the PDF looks like without a theme' },
  { value: 'default-sans', label: 'Default theme, sans-serif', description: 'The default theme in Noto Sans' },
  { value: 'default-for-print', label: 'Default theme for print', description: 'In black and grey, for a printer' },
  { value: 'default-with-font-fallbacks', label: 'Default theme with more characters', description: 'Has fonts for more scripts and emoji' },
  { value: 'default-sans-with-font-fallbacks', label: 'Sans-serif theme with more characters' },
  { value: 'default-for-print-with-font-fallbacks', label: 'Print theme with more characters' },
  { value: 'base', label: 'Base theme', description: 'Plain, with the fonts every PDF reader has' },
];

/** The folder a file is in, with the slash behind it, or nothing for the top one. */
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);
const fileName = (path: string): string => path.split('/').at(-1) ?? path;

/**
 * What a member calls a theme that another one is based on.
 *
 * @param name - Its name in `extends`.
 * @returns Its label, or the name of its file.
 */
export function parentLabel(name: string): string {
  const plain = name.endsWith(IMPORTANT) ? name.slice(0, -IMPORTANT.length) : name;
  return BUNDLED.find(({ value }) => value === plain)?.label ?? fileName(plain);
}

/**
 * What to call everything a theme is based on, in the middle of a sentence.
 *
 * @param source - What the file says.
 * @returns Such as "the default theme" or "house-theme.yml".
 */
export function parentsText({ parents }: Pick<ThemeSource, 'parents'>): string {
  const [first] = parents;
  if (first === undefined) return 'the built-in values';
  if (parents.length > 1) return 'the themes it is based on';
  return BUNDLED_THEMES.has(first) ? `the ${first} theme` : parentLabel(first);
}

/**
 * List the themes that the open one can be based on.
 *
 * @param path - Its project path.
 * @param files - The project files held at present, which are the theme files among others.
 * @param chain - The themes it is made of now, to keep a name as the file has it.
 * @param parents - What it extends now.
 * @returns The themes of the renderer, then those of the project by name.
 */
export function parentOptions(path: string, files: Readonly<Record<string, string>>, chain: ThemeChain, parents: readonly string[]): readonly ParentOption[] {
  const written = parents.length === 1 ? parents[0] : undefined;
  // A parent's own parents come before it, and may be written the same way from another folder.
  const open = chain.entries.at(-1)?.path;
  const now = chain.entries.find(({ name, extendedBy }) => extendedBy === open && name === written?.replace(IMPORTANT, ''))?.path;
  // The renderer finds a file by `.yml` alone, although it reads a selected theme with either ending.
  const own = Object.keys(files)
    .filter((file) => file !== path && file.endsWith('.yml'))
    .toSorted((a, b) => fileName(a).localeCompare(fileName(b)) || a.localeCompare(b))
    .map((file): ParentOption => {
      const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : undefined;
      return {
        path: file,
        value: file === now && written !== undefined ? written : `./${relativeIncludePath(path, file)}`,
        label: fileName(file),
        ...(folder === undefined ? {} : { description: `In ${folder}` }),
      };
    });
  // A name that the path check refuses, or takes for another file, would only make the theme useless.
  return [...BUNDLED, ...own.filter(({ value, path: file }) => file === now || pathNamedInTheme(path, value) === file)];
}

/**
 * Find the themes in other folders that are based on the open one. The renderer looks for every font of a
 * theme from the folder of the theme that is selected, so theirs differ from those of the open one.
 *
 * @param path - The project path of the open theme.
 * @param files - The project files held at present, which are the theme files among others.
 * @returns Their project paths.
 */
export function themesBasedOn(path: string, files: Readonly<Record<string, string>>): readonly string[] {
  return Object.keys(files)
    .filter((file) => /\.ya?ml$/i.test(file) && folderOf(file) !== folderOf(path))
    .filter((file) => projectThemeChain(file, files[file], files).entries.slice(0, -1).some((entry) => entry.path === path))
    .toSorted((a, b) => a.localeCompare(b));
}

/** Whether a theme that is one too many is among those that lead to it, so that `!important` has no end. */
function closesCircle({ path, extendedBy }: ThemeChainEntry, entries: readonly ThemeChainEntry[]): boolean {
  if (path === undefined) return false;
  const above = new Set(extendedBy === undefined ? [] : [extendedBy]);
  // A set also gives what is added to it on the way.
  for (const theme of above) {
    for (const entry of entries) if (entry.path === theme && entry.state === 'loaded' && entry.extendedBy !== undefined) above.add(entry.extendedBy);
  }
  return above.has(path);
}

/** Whether nothing is wrong with a theme, and it is only more than this editor reads. */
function isOnlyUnread(entry: ThemeChainEntry, entries: readonly ThemeChainEntry[]): boolean {
  return entry.state === 'too-many' ? !closesCircle(entry, entries) : entry.state === 'unreadable' && entry.problem?.tooLarge === true;
}

/** Why one theme cannot be used, or `undefined` when it can. */
function entryProblem({ name, path, state, problem }: ThemeChainEntry, isEndless: boolean): string | undefined {
  const file = fileName(path ?? name);
  switch (state) {
    case 'missing': {
      return `${file} is not in this project.`;
    }
    case 'unreadable': {
      if (problem?.tooLarge) return 'This theme and those it is based on are too large together to be shown here. The PDF can still use them.';
      return `${file} cannot be read because of a mistake${problem?.line === undefined ? '' : ` in line ${problem.line}`}.`;
    }
    case 'outside-project': {
      const escape = ESCAPE.exec(name)?.[0];
      return escape === undefined ? `${name} is outside this project.` : `${name} cannot be used, because its name has ${escape} in it. Give the file another name.`;
    }
    case 'unsupported-name': {
      return `${file} ends in .yaml, and the PDF can only build on a file that ends in .yml.`;
    }
    case 'too-many': {
      return isEndless ? 'This theme is made of more themes than can be read.' : 'This theme is made of more themes than can be shown here. The PDF can still use them.';
    }
    default: {
      return undefined;
    }
  }
}

/**
 * Find a theme that the open one is made of and whose text is not here, although the project has the file.
 * Nothing is wrong with such a theme: it is still loading, or that failed and is tried again.
 *
 * @param chain - The themes the open one is made of.
 * @param projectPaths - The paths of all files of the project, or `undefined` while they are not known.
 * @returns Its file name, or `undefined` when there is none.
 */
export function unloadedParent({ entries }: ThemeChain, projectPaths: readonly string[] | undefined): string | undefined {
  const entry = entries.find(({ state, path }) => state === 'missing' && path !== undefined && projectPaths?.includes(path) !== false);
  return entry?.path === undefined ? undefined : fileName(entry.path);
}

/** Why not everything that a theme is based on can be used. */
export interface ChainProblem {
  /** One sentence or more. */
  readonly text: string;
  /** Whether the renderer cannot use it either. It then uses nothing of the theme itself. */
  readonly stopsPdf: boolean;
}

/**
 * Say why what a theme is based on cannot be used, by the renderer or only by this editor.
 *
 * @param chain - The themes it is made of.
 * @returns The first reason that stops the renderer, or else the first one, or `undefined` when everything can be used.
 */
export function chainProblem(chain: ThemeChain): ChainProblem | undefined {
  const { entries } = chain;
  let unread: ChainProblem | undefined;
  for (const entry of entries.slice(0, -1)) {
    const stopsPdf = !isOnlyUnread(entry, entries);
    const text = entryProblem(entry, stopsPdf);
    if (text === undefined) continue;
    if (stopsPdf) return { text, stopsPdf };
    unread ??= { text, stopsPdf };
  }
  const { refusal, refusedBy } = resolveThemeChain(chain);
  if (refusedBy === undefined || refusedBy === entries.at(-1)?.path) return unread;
  return { text: `${fileName(refusedBy)} has a value at which the PDF stops${refusal?.line === undefined ? '' : `, in line ${refusal.line}`}.`, stopsPdf: true };
}

/**
 * Whether the renderer uses nothing of a theme, because of a mistake in it or in one it is based on.
 *
 * @param chain - The themes it is made of.
 * @returns Whether the PDF has the default theme instead.
 */
export function isDropped(chain: ThemeChain): boolean {
  const { entries } = chain;
  if (entries.some((entry) => entry.state !== 'loaded' && entry.state !== 'repeated' && !isOnlyUnread(entry, entries))) return true;
  return resolveThemeChain(chain).refusal !== undefined;
}

/**
 * Find a theme that the open one is based on although it is based on the open one itself.
 *
 * @param chain - The themes the open one is made of.
 * @returns The file name of the theme that closes the circle, or `undefined`.
 */
export function circularParent({ entries }: ThemeChain): string | undefined {
  const selected = entries.at(-1)?.path;
  // The PDF is given a `.yaml` theme under the name that other themes can extend.
  const named = selected?.replace(/\.yaml$/i, '.yml');
  const again = entries.find(({ path, state, extendedBy }) => state === 'repeated' && path === named && extendedBy !== selected);
  return again?.extendedBy === undefined ? undefined : fileName(again.extendedBy);
}

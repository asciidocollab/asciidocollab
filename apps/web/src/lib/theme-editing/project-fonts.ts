/**
 * @file Makes families out of the font files of a project, so that a member can pick one.
 *
 * A theme names every file of a font. A member knows the name of the font and not its files, so what the
 * files say about themselves decides which belong together, and their names decide where that is unknown.
 */

import { groupBy } from '@asciidocollab/shared';
import { BUNDLED_THEMES, judgeName, type ThemeFontFamily } from '@asciidocollab/shared/theme';
import { pathNamedInTheme } from '@/lib/pdf/theme-path';
import { FACE_STYLES, type FaceStyle } from '@/lib/print-preview/font-faces';
import { readFaceIdentity, type FaceIdentity } from '@/lib/print-preview/font-metrics';

/** A font file of the project. */
export interface ProjectFontFile {
  /** Its path in the project. */
  readonly path: string;
  /** What {@link identifyFont} found in it. */
  readonly identity: FaceIdentity | undefined;
}

/** A font found in the project. */
export interface ProjectFontFamily {
  /** A name that a theme can use for it. */
  readonly name: string;
  /** The project path of the file for each style there is one for. */
  readonly files: Readonly<Partial<Record<FaceStyle, string>>>;
  /** The folder or the file it is from, when the project has the font more than once. */
  readonly source?: string;
}

/** The fonts of a project, and the files that hold none. */
export interface ProjectFonts {
  /** The families, by name. */
  readonly families: readonly ProjectFontFamily[];
  /** Paths of the files that the PDF cannot use. */
  readonly unusable: readonly string[];
}

/** A font to declare in a theme. */
export interface DeclaredFont {
  /** The name to give it, unless the theme has another font of that name. */
  readonly name: string;
  /** Its file for each style, as the theme is to name it. */
  readonly paths: Readonly<Record<FaceStyle, string>>;
}

/** A style without a file, and the one that is used in its place. */
export interface ReplacedStyle {
  /** The style that has no file. */
  readonly style: FaceStyle;
  /** The style that is seen instead. */
  readonly by: FaceStyle;
}

/** A font of the project, ready for a theme. */
export interface ProjectFont extends DeclaredFont {
  /** The styles it has no file for. */
  readonly replaced: readonly ReplacedStyle[];
  /** The folder or the file it is from, when the project has the font more than once. */
  readonly source?: string;
}

/** The styles of a font as a theme names them. */
export const STYLE_KEYS: Readonly<Record<FaceStyle, string>> = { normal: 'normal', bold: 'bold', italic: 'italic', boldItalic: 'bold_italic' };

/** What the path of a font starts with that comes with the renderer. */
const RENDERER_FONTS = 'GEM_FONTS_DIR';

/** The files that come with the renderer. It looks among them last, also for one that is named without the folder. */
const RENDERER_FILES: ReadonlySet<string> = new Set(
  [...BUNDLED_THEMES.values()].flatMap((theme) => [...theme.matchAll(/GEM_FONTS_DIR\/([\w.-]+)/g)].map(([, file]) => file)),
);

/** The font for text among those files that the default theme does not declare. */
export const NOTO_SANS: DeclaredFont = {
  name: 'Noto Sans',
  paths: {
    normal: `${RENDERER_FONTS}/notosans-regular-subset.ttf`,
    bold: `${RENDERER_FONTS}/notosans-bold-subset.ttf`,
    italic: `${RENDERER_FONTS}/notosans-italic-subset.ttf`,
    boldItalic: `${RENDERER_FONTS}/notosans-bold_italic-subset.ttf`,
  },
};

/** The fonts for text that every PDF reader has, so that a theme only names them. The other two hold signs. */
export const STANDARD_TEXT_FONTS: readonly string[] = ['Helvetica', 'Times-Roman', 'Courier'];

/** The files the renderer can embed, the best kind first. It stops at any other. */
const USABLE_EXTENSIONS: readonly string[] = ['.ttf', '.otf', '.woff2'];

/** `wOF2`, which such a file starts with, and where it says how long it is. */
const WOFF2_SIGNATURE = 0x77_4F_46_32;
const WOFF2_HEADER_BYTES = 48;
const WOFF2_LENGTH = 8;

/** The words at the end of a file name that say which style is in it. */
const BOLD_WORDS: ReadonlySet<string> = new Set(['bold', 'bolditalic', 'boldoblique']);
const ITALIC_WORDS: ReadonlySet<string> = new Set(['italic', 'oblique', 'bolditalic', 'boldoblique']);
const STYLE_WORDS: ReadonlySet<string> = new Set([...BOLD_WORDS, ...ITALIC_WORDS, 'regular', 'normal', 'roman', 'book']);

/** Which style is closest to one without a file. */
const CLOSEST: Readonly<Record<FaceStyle, readonly FaceStyle[]>> = {
  normal: ['normal', 'italic', 'bold', 'boldItalic'],
  bold: ['bold', 'normal', 'boldItalic', 'italic'],
  italic: ['italic', 'normal', 'boldItalic', 'bold'],
  boldItalic: ['boldItalic', 'bold', 'italic', 'normal'],
};

const MAX_NAME_LENGTH = 64;

/** The name under which a font without any usable name of its own is offered. */
const UNNAMED = 'Project font';

/** The ending of a font that is unpacked before the renderer gets it. */
const WEB_FONT = '.woff2';

const extensionOf = (path: string): string => /\.[^./]*$/.exec(path)?.[0].toLowerCase() ?? '';

/** The style of a face that is bold, italic, both or neither. */
function styleOf(isBold: boolean, isItalic: boolean): FaceStyle {
  if (isBold) return isItalic ? 'boldItalic' : 'bold';
  return isItalic ? 'italic' : 'normal';
}

/** Read a file name such as `BrandSans-BoldItalic.ttf` for what it says. */
function identityOfPath(path: string): FaceIdentity {
  const stem = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
  const words = stem.replaceAll(/([\da-z])([A-Z])/g, '$1 $2').split(/[ _-]+/).filter((word) => word !== '');
  const nameLength = words.findLastIndex((word) => !STYLE_WORDS.has(word.toLowerCase())) + 1;
  const ending = words.slice(nameLength).map((word) => word.toLowerCase());
  const family = words.slice(0, nameLength).join(' ');
  return { style: styleOf(ending.some((word) => BOLD_WORDS.has(word)), ending.some((word) => ITALIC_WORDS.has(word))), ...(family === '' ? {} : { family }) };
}

/** Whether a file is all there, as far as can be seen without unpacking it. */
function isWholeWebFont(bytes: Uint8Array): boolean {
  if (bytes.byteLength < WOFF2_HEADER_BYTES) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0) === WOFF2_SIGNATURE && view.getUint32(WOFF2_LENGTH) === bytes.byteLength;
}

/**
 * Find out which font a file holds.
 *
 * @param path - Its path in the project.
 * @param bytes - What is in it.
 * @returns The family and the style, or undefined for a file that would stop the PDF: one that is damaged
 *   or of a kind that the renderer does not know.
 */
export function identifyFont(path: string, bytes: Uint8Array): FaceIdentity | undefined {
  if (!USABLE_EXTENSIONS.includes(extensionOf(path))) return undefined;
  const fromPath = identityOfPath(path);
  // The renderer goes by the ending when it opens a font, whatever is in the file.
  if (extensionOf(path) === WEB_FONT) return isWholeWebFont(bytes) ? fromPath : undefined;
  const inside = readFaceIdentity(bytes);
  return inside && { ...fromPath, ...inside, ...(inside.family === undefined ? { style: fromPath.style } : {}) };
}

/** Whether a theme can use a name for a font. Beside the names, its catalogue has the word `merge`. */
function isUsableName(name: string): boolean {
  return name !== 'merge' && judgeName('font', name) === undefined;
}

/** A name for a family that a theme can use, as close to its own as it can be. */
function usableName(own: string): string {
  const plain = own
    .normalize('NFKD')
    .replaceAll(/[^\d a-z._-]/gi, '')
    .replace(/^[^a-z]+/i, '')
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return isUsableName(plain) ? plain : UNNAMED;
}

/**
 * Tell a name apart from others by a number.
 *
 * @param name - The name wanted.
 * @param taken - The names there are. Capitals make no difference.
 * @returns The name, with a number behind it when it is taken.
 */
export function distinctName(name: string, taken: Iterable<string>): string {
  return distinctNames(taken)(name);
}

/** Tell names apart from others and from each other. A project can have thousands of files with one name. */
function distinctNames(taken: Iterable<string>): (name: string) => string {
  const names = new Set([...taken].map((other) => other.toLowerCase()));
  const numbers = new Map<string, number>();
  return (name) => {
    let distinct = name;
    let number = numbers.get(name) ?? 1;
    while (names.has(distinct.toLowerCase())) {
      number += 1;
      const suffix = ` ${number}`;
      distinct = name.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd() + suffix;
    }
    numbers.set(name, number);
    names.add(distinct.toLowerCase());
    return distinct;
  };
}

/** The same for all spellings of a name, such as `BrandSans` and `Brand Sans`. */
const spelling = (name: string): string => name.toLowerCase().replaceAll(/[ _-]/g, '');

/** A file whose family and style are known. */
interface KnownFile {
  readonly path: string;
  readonly style: FaceStyle;
}

const kindOf = (path: string): number => USABLE_EXTENSIONS.indexOf(extensionOf(path));
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** The files of each style, only those of the best kind there is. The others are the same font in another format. */
function filesByStyle(files: readonly KnownFile[]): ReadonlyMap<FaceStyle, readonly string[]> {
  const byStyle = groupBy(files, ({ style }) => style);
  return new Map([...byStyle].map(([style, all]) => [style, all.map(({ path }) => path).filter((path) => kindOf(path) === kindOf(all[0].path))]));
}

/** One file for each style: the first ones, the second ones and so on. */
function filesAt(byStyle: ReadonlyMap<FaceStyle, readonly string[]>, index: number): ProjectFontFamily['files'] {
  return Object.fromEntries([...byStyle].flatMap(([style, paths]) => (index < paths.length ? [[style, paths[index]]] : [])));
}

const mostOfOneStyle = (byStyle: ReadonlyMap<FaceStyle, readonly string[]>): number => Math.max(...[...byStyle.values()].map(({ length }) => length));

/**
 * Tell apart the copies of one font, such as an older and a newer one. Files of two copies must not get into
 * one family, and which copy is meant only the member knows.
 */
function copiesOf(files: readonly KnownFile[]): ReadonlyArray<Pick<ProjectFontFamily, 'files' | 'source'>> {
  const together = filesByStyle(files);
  if (mostOfOneStyle(together) === 1) return [{ files: filesAt(together, 0) }];
  const folders = [...groupBy(files, ({ path }) => folderOf(path))].toSorted(([a], [b]) => a.localeCompare(b));
  return folders.flatMap(([folder, inFolder]) => {
    const byStyle = filesByStyle(inFolder);
    const count = mostOfOneStyle(byStyle);
    return Array.from({ length: count }, (_, index) => {
      const own = filesAt(byStyle, index);
      return { files: own, source: count === 1 && folder !== '' ? folder : Object.values(own)[0] };
    });
  });
}

/**
 * Group font files into families. A font that the project has more than once gives a family for each copy.
 *
 * @param files - The font files of the project.
 * @returns The families with a name each that a theme can use, and the files that are damaged or of a
 *   kind that the PDF cannot have.
 */
export function groupProjectFonts(files: readonly ProjectFontFile[]): ProjectFonts {
  const found = new Map<string, { readonly own: string; readonly files: KnownFile[] }>();
  const unusable: string[] = [];
  for (const { path, identity } of files.toSorted((a, b) => kindOf(a.path) - kindOf(b.path) || a.path.localeCompare(b.path))) {
    if (identity === undefined) {
      unusable.push(path);
      continue;
    }
    const own = identity.family ?? UNNAMED;
    const family = found.get(spelling(own)) ?? { own, files: [] };
    family.files.push({ path, style: identity.style });
    found.set(spelling(own), family);
  }
  const families: ProjectFontFamily[] = [];
  const nameFor = distinctNames([]);
  for (const { own, files: all } of found.values()) {
    for (const copy of copiesOf(all)) families.push({ name: nameFor(usableName(own)), ...copy });
  }
  return { families: families.toSorted((a, b) => a.name.localeCompare(b.name)), unusable: unusable.toSorted() };
}

/**
 * Write a project path as a theme names it, from the folder of the theme.
 *
 * @param themePath - Where the theme is in the project.
 * @param path - Where the file is in the project.
 * @returns The path from the one to the other, or undefined when a theme would read it as another one.
 */
export function pathFromTheme(themePath: string, path: string): string | undefined {
  const from = themePath.split('/').slice(0, -1);
  const to = path.split('/');
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1;
  const written = [...from.slice(shared).map(() => '..'), ...to.slice(shared)].join('/');
  // The renderer puts values in the place of `$` names and has a folder of its own under this one.
  if (written.includes('$') || written.startsWith(RENDERER_FONTS)) return undefined;
  return pathNamedInTheme(themePath, written) === path ? written : undefined;
}

/**
 * Work out which files a theme names for a font. The renderer stops at a style without a file, so each
 * of the four gets one.
 *
 * @param family - What was found in the project.
 * @param themePath - Where the theme is in the project.
 * @returns The files, and what stands in for the styles that have none. Undefined when the theme cannot
 *   name them.
 */
export function declareFont(family: ProjectFontFamily, themePath: string): ProjectFont | undefined {
  const paths: Partial<Record<FaceStyle, string>> = {};
  const replaced: ReplacedStyle[] = [];
  for (const style of FACE_STYLES) {
    const by = CLOSEST[style].find((candidate) => family.files[candidate] !== undefined);
    const written = by === undefined ? undefined : pathFromTheme(themePath, family.files[by] ?? '');
    if (by === undefined || written === undefined) return undefined;
    paths[style] = written;
    if (by !== style) replaced.push({ style, by });
  }
  const { normal, bold, italic, boldItalic } = paths;
  if (normal === undefined || bold === undefined || italic === undefined || boldItalic === undefined) return undefined;
  return { name: family.name, paths: { normal, bold, italic, boldItalic }, replaced, ...(family.source === undefined ? {} : { source: family.source }) };
}

/**
 * Whether a font of a theme has these files and no others.
 *
 * @param family - The font of the theme.
 * @param font - The font to compare it with.
 * @returns True when there is no need to declare it again.
 */
export function hasFiles({ styles }: ThemeFontFamily, { paths }: DeclaredFont): boolean {
  return Object.keys(styles).length === FACE_STYLES.length && FACE_STYLES.every((style) => styles[STYLE_KEYS[style]] === paths[style]);
}

/**
 * Find the files of a theme's font that the project does not have. The PDF cannot be made without them.
 *
 * @param family - The font of the theme.
 * @param themePath - Where the theme is in the project.
 * @param files - The project paths of all font files.
 * @returns The files, as the theme names them.
 */
export function missingFiles(family: ThemeFontFamily, themePath: string, files: ReadonlySet<string>): readonly string[] {
  return [...new Set(Object.values(family.styles))].filter((written) => {
    if (written.startsWith(RENDERER_FONTS) || RENDERER_FILES.has(written)) return false;
    const path = pathNamedInTheme(themePath, written);
    return path === undefined || !files.has(path);
  });
}

/**
 * Find the styles of a theme's font that use the file of another one.
 *
 * @param family - The font of the theme.
 * @returns Each such style with the one it looks like.
 */
export function replacedStyles({ styles }: ThemeFontFamily): readonly ReplacedStyle[] {
  return FACE_STYLES.flatMap((style, index) => {
    const by = FACE_STYLES.slice(0, index).find((other) => styles[STYLE_KEYS[other]] !== undefined && styles[STYLE_KEYS[other]] === styles[STYLE_KEYS[style]]);
    return by === undefined ? [] : [{ style, by }];
  });
}

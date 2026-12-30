/**
 * Enumerate the binary assets an AsciiDoc project references, so the in-browser PDF pipeline can fetch
 * their bytes and mount them for embedding. This is a PURE function over what the document shows and the
 * text of its themes (no React, no I/O), so it is unit-testable in isolation.
 *
 * Two kinds of asset are collected:
 *  - IMAGES: every picture the document shows, in each folder it is looked for in,
 *    resolved through {@link resolveImageTarget} so the returned project-relative path is IDENTICAL to
 *    the one Asciidoctor-PDF resolves the macro to (`:imagesdir:` + target, normalized). Mounting the
 *    fetched bytes at that exact key is what makes the engine find the picture instead of rendering its
 *    not-found placeholder.
 *  - FONTS: the font files a custom `:pdf-theme:`, or a theme it extends, names in its font catalog,
 *    resolved relative to the directory of the theme the project selects, as asciidoctor-pdf does also
 *    for a theme in another folder. This is a targeted scan of the theme YAML,
 *    not a whole-tree sweep: any token that does not name a real font simply 404s on fetch and is
 *    skipped, so the scan is a safe superset.
 *
 * Remote/absolute/traversal targets are never returned — {@link resolveImageTarget} and the sandbox
 * guard reject them — so nothing outside the project is ever fetched (the no-egress invariant); the
 * render pipeline's own image-guard stage warns about those references separately.
 */

import { readsAsUri } from '@asciidocollab/asciidoc-core';
import { readThemeSource, resolveThemeChain, type ThemeChain, type ThemeSource } from '@asciidocollab/shared/theme';
import { literalImagePath, resolveImageTarget } from '@/lib/asciidoc/include-path';
import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';
import type { ShownPicture } from '@/lib/codemirror/pdf-document';
import { themePathOf } from '@/lib/pdf/document-theme';
import { pathNamedInTheme } from '@/lib/pdf/theme-path';
import { parentThemeFiles, projectThemeChain } from '@/lib/pdf/project-theme-chain';

/**
 * Matches an `image:` value of a theme, capturing the raw target. The
 * target run excludes `[` and line breaks and is tempered with `(?!image:)` (so it halts at the next
 * macro and stays linear-time), and the attribute run excludes both brackets so it halts at the next `[`.
 */
const IMAGE_MACRO_PATTERN = /image:(:)?((?:(?!image:)[^[\n\r])+)\[[^\][]*\]/g;

/**
 * A path-like token (no whitespace, quotes, colons, or brackets) as a theme font catalog names a font
 * file. A single character class keeps the scan linear-time; the font-extension test is done in code.
 */
const FONT_TOKEN_PATTERN = /[^\s'":\][]+/g;

/**
 * How much of the themes that a theme extends is read. They may be twice as long as what the renderer is
 * given; one that does not fit is scanned only, which misses names with spaces.
 */
const MOST_PARENT_CHARACTERS = 1024 * 1024;

/** A longer theme is refused as a whole, so it is not counted among what is read. */
const MOST_THEME_CHARACTERS = 512 * 1024;

/** What can stand right behind a value between braces. */
const FLOW_MARKS = /[,}]{1,9}$/;

/** Embeddable font-file extensions a theme catalog entry may point at. */
const FONT_FILE_EXTENSIONS: readonly string[] = ['.ttf', '.otf', '.woff', '.woff2'];

/**
 * Placeholders the RENDERER expands to a directory inside itself, which the project therefore never
 * contains and must never be asked for.
 *
 * `GEM_FONTS_DIR/notoserif-regular-subset.ttf` looks exactly like a project-relative font path — no
 * scheme, no `..` — so the sandbox check accepts it and it is reported as a font the project is
 * missing. The gem's own default theme names eight of them, and a newly created theme is a copy of
 * that file, so without this the first thing an author sees after creating a theme is eight
 * warnings about fonts that are in fact applied correctly.
 */
const RENDERER_FONT_DIR_PLACEHOLDERS: readonly string[] = ['GEM_FONTS_DIR'];

/** Plain, React-free inputs to {@link collectReferencedAssetPaths}. */
export interface CollectReferencedAssetsInput {
  /** The text files of the project (path to content), of which the theme and those it extends are read. */
  readonly files: Readonly<Record<string, string>>;
  /** The pictures of the document. */
  readonly pictures?: readonly ShownPicture[];
  /**
   * The attributes at the end of the header, which name the theme. They also stand for those of a picture that no
   * document shows.
   */
  readonly header: ReadonlyMap<string, string>;
}

/** The pictures with the attributes the path of each is made with: once for each folder it is looked for in. */
function* picturesWithAttributes({ pictures = [], header }: Pick<CollectReferencedAssetsInput, 'pictures' | 'header'>): Generator<{ readonly target: string; readonly attributes: ReadonlyMap<string, string> }> {
  const inFolder = new Map<string, ReadonlyMap<string, string>>();
  for (const { target, folders } of pictures) {
    if (folders.length === 0) yield { target, attributes: header };
    for (const folder of folders) {
      // The target has the values of its own place already.
      const attributes = inFolder.get(folder) ?? new Map([['imagesdir', folder]]);
      inFolder.set(folder, attributes);
      yield { target, attributes };
    }
  }
}

/** Add the pictures the theme YAML names with `image:` values, resolved from the theme's own folder, into `paths`. */
function collectThemeImagePaths(themePath: string, themeContent: string, paths: Set<string>): void {
  IMAGE_MACRO_PATTERN.lastIndex = 0;
  for (let match = IMAGE_MACRO_PATTERN.exec(themeContent); match !== null; match = IMAGE_MACRO_PATTERN.exec(themeContent)) {
    const target = match[2].trim();
    // A remote picture is never fetched, and a target that still names an attribute names no file yet.
    if (readsAsUri(target) || target.includes('{')) continue;
    const resolved = resolveSandboxedPath(themePath, target);
    if (resolved.ok) paths.add(resolved.path);
  }
}

/**
 * Whether a referenced path names a font file rather than a picture. A theme names both, and only a font
 * belongs in the engine's font list or in a warning about a missing typeface.
 *
 * @param path - A project-relative path from {@link collectReferencedAssetPaths}.
 * @returns True for a `.ttf`, `.otf`, `.woff` or `.woff2` file, whatever the case of its extension.
 */
export function isFontPath(path: string): boolean {
  const lower = path.toLowerCase();
  return FONT_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** A letter of a tree of names, which is walked from their last letter to the first. */
interface NameEnding {
  /** The letters that come before this one, in some name. */
  readonly before: Map<string, NameEnding>;
  /** Whether a name begins here. */
  isStart: boolean;
}

/** No file has a longer path, so a longer name is not looked for in the rest of a theme. */
const LONGEST_NAME = 1000;

/** Put names into one tree, so that a text is searched for all of them at once. */
function endingsOf(names: readonly string[]): NameEnding {
  const root: NameEnding = { before: new Map(), isStart: false };
  for (const name of names) {
    if (name.length > LONGEST_NAME) continue;
    let at = root;
    for (let index = name.length - 1; index >= 0; index -= 1) {
      const next: NameEnding = at.before.get(name[index]) ?? { before: new Map(), isStart: false };
      at.before.set(name[index], next);
      at = next;
    }
    at.isStart = true;
  }
  return root;
}

/** Find where the longest of the names that end at a place begins, or nothing when none ends there. */
function startOfName(text: string, end: number, names: NameEnding): number | undefined {
  let start: number | undefined;
  let at = names.before.get(text[end - 1]);
  for (let index = end - 1; at !== undefined; index -= 1) {
    if (at.isStart) start = index;
    at = index === 0 ? undefined : at.before.get(text[index - 1]);
  }
  return start;
}

/** A setting's name as a reference to it has it. */
const REFERENCE = /^\$([\w-]+)$/;

/** The font files that the catalogue of a theme names, itself or through a variable, whatever is in their names. */
function declaredFontFiles({ families, definitions }: ThemeSource): string[] {
  const written = families.flatMap(({ styles }) => Object.values(styles));
  const variables = new Set(written.flatMap((value) => REFERENCE.exec(value)?.[1].replaceAll('-', '_') ?? []));
  const values = definitions.flatMap(({ path, value }) =>
    typeof value === 'string' && variables.has(path.join('_').replaceAll('-', '_')) ? [value] : [],
  );
  return [...written, ...values].filter((path) => isFontPath(path));
}

/**
 * The font files a theme names. The declared ones are taken whole; the rest of the text is scanned, which
 * finds the fonts also while the theme does not parse.
 */
function fontFilesNamed(themeContent: string, isRead: boolean): string[] {
  const source = isRead ? readThemeSource(themeContent) : undefined;
  const declared = source === undefined ? [] : declaredFontFiles(source);
  const isUnderstood = source !== undefined && source.problem === undefined;
  // `Brand Sans.ttf` is no `Sans.ttf`, wherever the theme writes it.
  const names = endingsOf(declared.filter((path) => path.match(FONT_TOKEN_PATTERN)?.[0] !== path));
  const tokens: { readonly token: string; readonly index: number }[] = [];
  for (const { 0: written, index } of themeContent.matchAll(FONT_TOKEN_PATTERN)) {
    // In a theme that is understood, what is between braces is declared, and a comma belongs to a sentence.
    const token = isUnderstood ? written : written.replace(FLOW_MARKS, '');
    if (isFontPath(token)) tokens.push({ token, index });
  }
  const others: string[] = [];
  let partOfName = themeContent.length;
  for (const { token, index } of tokens.toReversed()) {
    if (index >= partOfName) continue;
    const start = startOfName(themeContent, index + token.length, names);
    if (start === undefined) others.push(token);
    else partOfName = start;
  }
  return [...declared, ...others];
}

/** Add the font files the theme YAML names, resolved relative to the theme file's directory, into `paths`. */
function collectFontPaths(themePath: string, themeContent: string, isRead: boolean, paths: Set<string>): void {
  for (const named of fontFilesNamed(themeContent, isRead)) {
    // The renderer resolves these itself, out of its own bundle; the project has no such file and
    // asking for one produces a warning about a font that is actually working.
    if (RENDERER_FONT_DIR_PLACEHOLDERS.some((placeholder) => named.startsWith(placeholder))) continue;
    const path = pathNamedInTheme(themePath, named);
    if (path !== undefined) paths.add(path);
  }
}

/** Whether a theme writes the file of a font with a variable, such as `$dir/brand.ttf`. */
function hasFontVariables({ entries }: ThemeChain): boolean {
  return entries.some(({ theme }) => theme?.fontFamilies.some(({ styles }) => Object.values(styles).some((path) => path.includes('$'))));
}

/** Put the files that fonts written with a variable come to in the place of what is written. */
function resolveFontVariables(themePath: string, chain: ThemeChain, paths: Set<string>): void {
  if (!hasFontVariables(chain)) return;
  const { result, broken, refusal } = resolveThemeChain(chain);
  // The renderer drops such a theme, so what is written is all there is to go by.
  if (broken || refusal !== undefined) return;
  for (const path of paths) if (isFontPath(path) && path.includes('$')) paths.delete(path);
  for (const { styles } of result.fontFamilies) {
    for (const written of Object.values(styles)) {
      if (!isFontPath(written) || RENDERER_FONT_DIR_PLACEHOLDERS.some((placeholder) => written.startsWith(placeholder))) continue;
      const path = pathNamedInTheme(themePath, written);
      if (path !== undefined) paths.add(path);
    }
  }
}

/**
 * Collect the project-relative paths of every binary asset the reachable document references.
 *
 * @param input - What the document shows, and the text of its themes.
 * @returns The de-duplicated asset paths, sorted for deterministic fetch order.
 */
export function collectReferencedAssetPaths(input: CollectReferencedAssetsInput): string[] {
  const paths = new Set<string>();
  for (const { target, attributes } of picturesWithAttributes(input)) {
    // resolveImageTarget applies `{attr}` substitution + `:imagesdir:` and yields the SAME normalized
    // path the engine resolves the macro to; remote/absolute/escaping targets return ok:false and are
    // dropped here so they are never fetched.
    const resolved = resolveImageTarget(target, attributes);
    if (resolved.ok) paths.add(resolved.path);
  }
  const themePath = themePathOf(input.header, Object.keys(input.files));
  if (themePath !== undefined) {
    const themeContent = input.files[themePath];
    if (themeContent !== undefined) {
      // The theme itself is read even while it does not parse, when nothing is known of what it extends.
      const chain = projectThemeChain(themePath, themeContent, input.files);
      const inherited = parentThemeFiles(chain, input.files);
      let characters = 0;
      for (const [path, content] of [[themePath, themeContent], ...Object.entries(inherited)]) {
        const isRead = path === themePath || (content.length <= MOST_THEME_CHARACTERS && characters + content.length <= MOST_PARENT_CHARACTERS);
        if (isRead && path !== themePath) characters += content.length;
        collectFontPaths(themePath, content, isRead, paths);
        collectThemeImagePaths(themePath, content, paths);
      }
      resolveFontVariables(themePath, chain, paths);
    }
  }
  return [...paths].toSorted();
}

/**
 * Where Asciidoctor-PDF will look for each picture whose target holds an escape, mapped to the file the
 * preview and the editor read that target as. Asciidoctor-PDF reads `image::a%20b.png[]` literally;
 * every other reader in the app decodes it once to `a b.png`. Giving the export the bytes of `a b.png`
 * under the literal name too makes all of them show the same file.
 *
 * @param input - What the document shows, and the text of its themes.
 * @returns Literal path → the project path the reference resolves to, only where the two differ.
 */
export function imageTargetAliases(input: Pick<CollectReferencedAssetsInput, 'pictures' | 'header'>): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const { target, attributes } of picturesWithAttributes(input)) {
    const resolved = resolveImageTarget(target, attributes);
    const literal = literalImagePath(target, attributes);
    if (resolved.ok && literal !== null && literal !== resolved.path) aliases.set(literal, resolved.path);
  }
  return aliases;
}

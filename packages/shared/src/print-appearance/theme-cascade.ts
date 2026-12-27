/**
 * @file The values a theme has once the renderer has loaded it: one theme applied to what the themes it
 * extends left behind, and a whole chain of them.
 */

import type { ParsedTheme, ThemeFontFamily, ThemeParseFailure } from './parse-theme';
import {
  createExpansionBudget,
  deriveLoaderSettings,
  derivePreparedSettings,
  expandThemeVariables,
  NEGATION_REFUSED,
  resolveThemeValues,
  setInRuby,
  type ExpansionBudget,
  type OversizedValue,
  type ResolvedValues,
  type UnresolvedReference,
} from './resolve-values';
import type { ThemeChain, ThemeChainEntry } from './theme-chain';

/** Combine the inherited catalogue with a theme's own, honouring the renderer's replace-unless-merge rule. */
function effectiveFontFamilies(
  inherited: readonly ThemeFontFamily[],
  own: readonly ThemeFontFamily[],
  { declaresFontCatalogue, fontCatalogueMerges }: ParsedTheme,
): readonly ThemeFontFamily[] {
  if (!declaresFontCatalogue) return inherited;
  if (!fontCatalogueMerges) return own;
  const byName = new Map(inherited.map((family) => [family.name, family]));
  for (const family of own) byName.set(family.name, family);
  return [...byName.values()];
}

/** What a theme writes for the folder of the fonts that come with the renderer. */
const RENDERER_FONTS = 'GEM_FONTS_DIR';

/**
 * Substitute the `$references` in a catalogue's paths, as the renderer's own loader does.
 *
 * `process_entry` runs `expand_vars` over every path it stores (`theme_loader.rb:144`), so a theme
 * that keeps its font directory in a setting and writes `$fonts_dir/brand.ttf` loads a real file in
 * the export. Taking the path as written meant that face resolved to nothing in the preview alone.
 *
 * The budget is the RESOLUTION's, threaded in rather than minted per path. A catalogue is a LOOP over
 * a list the document controls — four style paths per family, and a family costs nine characters to
 * declare — so an allowance created inside the expansion is a per-value bound with nothing above it.
 * See {@link expandThemeVariables}.
 *
 * @param families - The catalogue exactly as the document wrote it.
 * @param values - The values resolved before the catalogue was reached, in document order.
 * @param budget - The resolution's remaining allowance, shared with every other expansion in it.
 * @returns The catalogue with its paths expanded, or {@link NEGATION_REFUSED} when expanding one of
 *   them would have refused the whole document.
 */
function expandCataloguePaths(
  families: readonly ThemeFontFamily[],
  values: ReadonlyMap<string, unknown>,
  budget: ExpansionBudget,
): readonly ThemeFontFamily[] | typeof NEGATION_REFUSED {
  const expanded: ThemeFontFamily[] = [];
  for (const family of families) {
    const styles: Record<string, string> = {};
    for (const [style, path] of Object.entries(family.styles)) {
      const text = expandThemeVariables(path, values, budget);
      if (text === NEGATION_REFUSED) return NEGATION_REFUSED;
      // The loader puts its own folder in before it expands the path, so a variable cannot lead there.
      styles[style] = text.startsWith(RENDERER_FONTS) && !path.startsWith(RENDERER_FONTS) ? `./${text}` : text;
    }
    expanded.push({ name: family.name, styles });
  }
  return expanded;
}

/**
 * Substitute the `$references` in the fallback names, which the loader expands the same way.
 *
 * `val.map {|name| expand_vars name.to_s, data }` (`theme_loader.rb:157`) — the same call the
 * catalogue's paths go through, so the same value refuses the same document from here.
 *
 * @param names - The fallback names exactly as the document wrote them.
 * @param values - The values resolved before `font` was reached, in document order.
 * @param budget - The resolution's remaining allowance, shared with every other expansion in it.
 * @returns The names with their references expanded, or {@link NEGATION_REFUSED}.
 */
function expandFallbackNames(
  names: readonly string[],
  values: ReadonlyMap<string, unknown>,
  budget: ExpansionBudget,
): string[] | typeof NEGATION_REFUSED {
  const expanded: string[] = [];
  for (const name of names) {
    const text = expandThemeVariables(name, values, budget);
    if (text === NEGATION_REFUSED) return NEGATION_REFUSED;
    expanded.push(text);
  }
  return expanded;
}

/**
 * Why a document holding one unreadable colour is not read at all.
 *
 * The KEY is not named, even where the model would claim it, because the sentence has to hold for
 * every colour key a document can write and most of those are the document's own text. The line is
 * what points at it instead, which is what a reveal-in-editor control navigates by.
 */
const COLOUR_LOAD_FAILURE =
  'A colour in the theme document is written as a list the theme reader cannot read as one, and reading it stops the whole document being read.';

/**
 * Why a document holding one unreadable padding edge is not read at all.
 *
 * The same shape as {@link COLOUR_LOAD_FAILURE} — a conversion the loader performs while reading,
 * which raises out of it and reverts the whole document — and a sentence of its own for the reason
 * every other sentence here has one: what the author has to fix is elsewhere and is a different kind
 * of thing. Nothing is wrong with a colour, and being told a colour is unreadable would send them
 * looking down a column that has none. See `paddingRefusedAtLoad`.
 *
 * It names the two ENDS rather than the whole value because the loader only reads those two — a list
 * or a mapping in the second or fourth position loads and prints — so an author told "a padding edge"
 * without qualification would look at four values where only two can be at fault.
 *
 * The key is not named, on the same reasoning as the colour above: the sentence has to hold for every
 * padding key a document can write, and the line is what points at the one it wrote.
 */
const PADDING_LOAD_FAILURE =
  'A padding setting in the theme document has a boolean, a list or a mapping where its top or bottom edge was expected, and reading it stops the whole document being read.';

/**
 * Why a document that negates the wrong kind of variable is not read at all.
 *
 * The third refusal of the same shape, and the earliest of the three inside one setting: expansion
 * runs before `to_color` and before the padding rewrite. `'-' + val` (`theme_loader.rb:207`) takes a
 * String and nothing else, so `-$v` above a `v:` that holds an empty value, a boolean or a list
 * raises `TypeError` out of `ThemeLoader.load` and the export prints the default theme.
 *
 * A sentence of its own for the reason the other two have theirs: what the author must change is
 * somewhere else again, and it is a RELATIONSHIP between two lines rather than a fault in either.
 * Neither line alone is wrong — `v:` is a perfectly good setting and `-$v` a perfectly good value —
 * so a sentence about the value in front of the author's cursor would send them to fix the half that
 * is fine. It says which of the two ends can be changed, without naming either: the variable's value
 * must be a number or a piece of text.
 *
 * The KEY is not named and the VARIABLE is not quoted, on the same reasoning as the two above: a
 * negation is reachable from every key a document can write, including its own invented ones, and a
 * reference's name is the document's text.
 */
const NEGATION_LOAD_FAILURE =
  'A setting in the theme document puts a minus sign in front of a variable that holds an empty value, a boolean or a list, and only a number or a piece of text can be negated — so reading it stops the whole document being read.';

/**
 * The same fault written in the font catalogue, where no line can be pointed at.
 *
 * `process_entry` runs the same `expand_vars` over every catalogue path and every fallback name
 * (`theme_loader.rb:144` and `:157`), so the refusal is identical — but a catalogue path is not a
 * setting and has no entry, so there is no line in the map to attribute it to. Telling an author to
 * look at "a setting" and giving them nothing to look at would send them down the document; naming
 * the font catalogue is what replaces the line.
 */
const NEGATION_FONT_LOAD_FAILURE =
  'A font file path or fallback name in the theme document puts a minus sign in front of a variable that holds an empty value, a boolean or a list, and only a number or a piece of text can be negated — so reading it stops the whole document being read.';

/**
 * Why one cascade pass refuses the whole document, or undefined where it read every value in it.
 *
 * One function over both kinds so that the caller cannot ask them in an order of its own: the order
 * is decided inside the pass, where the entries are, and a pass answers at most one of them.
 *
 * @param pass - What one cascade pass produced.
 * @returns The sentence and the line to point at, or undefined.
 */
function loadRefusal(
  pass: ResolvedValues,
): ThemeParseFailure | undefined {
  // At most one of the three is ever set — `resolveThemeValues` keeps the first refusal it meets of
  // any kind — so this READS which one rather than deciding between them, and the pairs below are in
  // one list so the sentence cannot drift from the record it belongs to.
  const kinds = [
    [pass.refusedNegation, NEGATION_LOAD_FAILURE],
    [pass.refusedColour, COLOUR_LOAD_FAILURE],
    [pass.refusedPadding, PADDING_LOAD_FAILURE],
  ] as const;
  const found = kinds.find(([refusal]) => refusal !== undefined);
  if (found === undefined) return undefined;
  const [refused, message] = found;
  return { message, ...(refused?.line === undefined ? {} : { line: refused.line }) };
}

/** What the themes read so far have set. */
export interface ThemeState {
  /** Flat key to value. */
  readonly values: ReadonlyMap<string, unknown>;
  /** The declared fonts, with the paths of their files. */
  readonly fontFamilies: readonly ThemeFontFamily[];
  /** The fonts to look in for a character that the chosen font lacks. */
  readonly fontFallbacks: readonly string[];
}

/** One theme on top of what was set before it, with the values it could not work out. */
export interface AppliedTheme extends ThemeState {
  /** References to names that nothing had set yet. */
  readonly unresolved: readonly UnresolvedReference[];
  /** Values whose references lead to far too much text. */
  readonly oversized: readonly OversizedValue[];
  /**
   * Why the renderer drops the whole theme, when it does. The rest is then what the theme would come to
   * without the value it stops at.
   */
  readonly refusal?: ThemeParseFailure;
}

/**
 * Apply a theme to what the themes it extends have set.
 *
 * @param theme - The theme to apply, as the parser read it.
 * @param onto - What has been set before it.
 * @param budget - The allowance to spend, shared by every theme of a chain.
 * @returns The state after it, with the reason when the renderer drops the whole theme.
 */
export function applyTheme(theme: ParsedTheme, onto: ThemeState, budget: ExpansionBudget): AppliedTheme {
  // Two passes over one list of entries, split where the font catalogue was written: the renderer
  // expands a catalogue path against what it has loaded at that point, so a path can only refer
  // backwards, exactly as a setting can.
  //
  // ONE allowance for the whole resolution, threaded through both passes, the catalogue's paths and
  // the fallback list. Every one of those used to mint its own — the two cascade passes one each, and
  // the expansions one PER CALL, in a loop the document sizes — so what `MAX_EXPANSION_BUDGET` claims
  // to be a bound on a whole resolution bounded nothing above a single value.
  const { entries, fontCatalogueEntryIndex } = theme;
  const beforeCatalogue = resolveThemeValues(
    entries.slice(0, fontCatalogueEntryIndex),
    onto.values,
    budget,
  );
  const afterCatalogue = resolveThemeValues(
    entries.slice(fontCatalogueEntryIndex),
    beforeCatalogue.values,
    budget,
  );
  // A negation, `to_color` and the padding rewrite all run as the theme is READ, so a value any of
  // them raises on is not a rejected setting — it is a document the export threw away whole, down to
  // the settings written above it. See `resolveThemeValues`, `NEGATION_REFUSED`,
  // `colourRefusedAtLoad` and `paddingRefusedAtLoad`. Checked before the appearance is built, because
  // there is no appearance to build: the page is the default one.
  //
  // Within ONE pass the three are mutually exclusive — the cascade keeps the first refusal it meets
  // of any kind — so the only order left to decide is between the passes and the font declarations
  // that sit between them, and the earlier of those holds the earlier settings.
  const beforeRefusal = loadRefusal(beforeCatalogue);

  // Expanded HERE rather than at the point they are handed to the model, because the catalogue sits
  // exactly at the split: `process_entry` reaches `font.catalog` and `font.fallbacks` between the
  // settings written above them and the settings written below. Doing it later left a refusal in a
  // path being reported after a refusal in a setting the loader never reached, and spent the shared
  // allowance in an order the export does not.
  const catalogue = expandCataloguePaths(theme.fontFamilies, beforeCatalogue.values, budget);
  const fallbacks = expandFallbackNames(theme.fontFallbacks ?? [], beforeCatalogue.values, budget);
  // The flat spellings of the same two keys, expanded for their refusal and nothing else. See
  // {@link ParsedTheme.expandedOnlyStrings}: the module does not read the faces they declare, and a
  // path it does not read is still a path the export throws the document away over.
  const flatFontRefusal = theme.expandedOnlyStrings.some(
    (declared) =>
      expandThemeVariables(
        declared.text,
        // `<=`, because a declaration AT the split is the declaration the split was taken from: the
        // loader has read the settings above it and none below. A strict `<` sent the first font
        // declaration in the document — whose index is the split — to the finished cascade instead.
        declared.index <= fontCatalogueEntryIndex ? beforeCatalogue.values : afterCatalogue.values,
        budget,
      ) === NEGATION_REFUSED,
  );
  const fontsRefused = catalogue === NEGATION_REFUSED || fallbacks === NEGATION_REFUSED || flatFontRefusal;
  const refusal = beforeRefusal ?? (fontsRefused ? { message: NEGATION_FONT_LOAD_FAILURE } : loadRefusal(afterCatalogue));
  const families = catalogue === NEGATION_REFUSED ? theme.fontFamilies : catalogue;

  return {
    ...(refusal === undefined ? {} : { refusal }),
    values: afterCatalogue.values,
    fontFamilies: effectiveFontFamilies(onto.fontFamilies, families, theme),
    fontFallbacks: fallbacks === NEGATION_REFUSED || theme.fontFallbacks === undefined ? onto.fontFallbacks : fallbacks,
    unresolved: [...beforeCatalogue.unresolved, ...afterCatalogue.unresolved],
    oversized: [...beforeCatalogue.oversized, ...afterCatalogue.oversized],
  };
}

/** Where a value comes from: a theme of the chain, and a line in it. */
export interface ThemeValueOrigin {
  /** The theme. */
  readonly theme: Pick<ThemeChainEntry, 'name' | 'kind' | 'path'>;
  /** 1-based line in it. */
  readonly line?: number;
}

/** What a theme or a part of a chain amounts to, with where each value comes from. */
export interface ResolvedChainPart extends ThemeState {
  /** Flat key to the theme that set it last. A value that is not in it was filled in by the renderer. */
  readonly origins: ReadonlyMap<string, ThemeValueOrigin>;
}

/** The values of a theme and those it inherits. */
export interface ResolvedChain {
  /** What the theme would have without anything of its own. */
  readonly inherited: ResolvedChainPart;
  /** What the renderer uses. */
  readonly result: ResolvedChainPart;
  /** The names whose value the theme could not work out. */
  readonly unresolved: ReadonlySet<string>;
  /**
   * Whether a theme that this one extends cannot be used: it cannot be read, or the renderer stops at a
   * value in it. Nothing can be said about inherited values then.
   */
  readonly broken: boolean;
  /** Why the renderer drops the theme, although every file of it can be read. */
  readonly refusal?: ThemeParseFailure;
  /** The theme with that value: its path, or its name when it comes with the renderer. */
  readonly refusedBy?: string;
}

/** The font keys, which are no settings of the cascade, by the part of a theme that declares them. */
const FONT_KEYS = [
  ['font_catalog', ({ declaresFontCatalogue }: ParsedTheme) => declaresFontCatalogue],
  ['font_fallbacks', ({ fontFallbacks }: ParsedTheme) => fontFallbacks !== undefined],
] as const;

/** The one value there is before the first theme is read (`theme_loader.rb:80`). */
export const NOTHING_SET: ThemeState = { values: new Map([['base_font_size', 12]]), fontFamilies: [], fontFallbacks: [] };

/**
 * What the converter sets where the themes set nothing (`converter.rb`, `prepare_theme`), for the
 * settings that the print preview does not model. See `PREPARE_THEME_UNMODELLED_KEYS`.
 */
const CONVERTER_DEFAULTS: Readonly<Record<string, unknown>> = {
  page_numbering_start_at: 'body',
  running_content_start_at: 'body',
  heading_chapter_break_before: 'always',
  heading_part_break_before: 'always',
  heading_margin_page_top: 0,
  prose_text_indent: 0,
  prose_text_indent_inner: 0,
  image_border_width: 0,
  code_linenum_font_color: '999999',
  role_unresolved_font_color: 'FF0000',
  footnotes_margin_top: 'auto',
  index_columns: 2,
  title_page_authors_delimiter: ', ',
  title_page_revision_delimiter: ', ',
  toc_hanging_indent: 0,
};

/** Opening and closing quotation marks, double and then single. */
const TYPOGRAPHIC_QUOTES = ['“', '”', '‘', '’'];

/** The quotation marks: a list has the missing ones filled in, and anything else is replaced. */
function preparedQuotes(written: unknown): readonly unknown[] {
  const quotes: readonly unknown[] = Array.isArray(written) ? written : [];
  return Array.from({ length: Math.max(quotes.length, TYPOGRAPHIC_QUOTES.length) }, (_, index) => (setInRuby(quotes[index]) ? quotes[index] : TYPOGRAPHIC_QUOTES[index] ?? quotes[index]));
}

/**
 * Fill in what the renderer adds after it has read every theme, whichever of them set what.
 *
 * @param values - What the themes have set, by flat key.
 * @returns The same with the values the renderer adds where there are none.
 */
export function finishThemeValues(values: ReadonlyMap<string, unknown>): ReadonlyMap<string, unknown> {
  const prepared = new Map(derivePreparedSettings(deriveLoaderSettings(values)));
  const defaults = Object.entries({ ...CONVERTER_DEFAULTS, index_column_gap: prepared.get('base_font_size') });
  for (const [key, value] of defaults) if (!setInRuby(prepared.get(key))) prepared.set(key, value);
  return prepared.set('quotes', preparedQuotes(prepared.get('quotes')));
}

/**
 * Work out the values of a theme from every theme it is made of.
 *
 * @param chain - The themes in the order they are applied. Those that could not be read are left out,
 *   so with a broken chain only the values the selected theme writes itself mean anything.
 * @returns The values with and without the selected theme.
 */
export function resolveThemeChain(chain: ThemeChain): ResolvedChain {
  const budget = createExpansionBudget();
  const origins = new Map<string, ThemeValueOrigin>();
  let state = NOTHING_SET;
  let inherited: ResolvedChainPart = { ...NOTHING_SET, origins: new Map() };
  let unresolved: ReadonlySet<string> = new Set();
  let refused: { readonly refusal: ThemeParseFailure; readonly refusedBy: string } | undefined;
  let { broken } = chain;
  for (const [index, { theme, name, kind, path }] of chain.entries.entries()) {
    if (index === chain.entries.length - 1) {
      inherited = { ...state, origins: new Map(origins) };
      broken ||= refused !== undefined;
    }
    if (theme === undefined) continue;
    const applied = applyTheme(theme, state, budget);
    if (applied.refusal !== undefined) refused ??= { refusal: applied.refusal, refusedBy: path ?? name };
    state = applied;
    unresolved = new Set([...applied.unresolved, ...applied.oversized].map(({ key }) => key));
    const from = { name, kind, ...(path === undefined ? {} : { path }) };
    for (const { key, line } of theme.entries) origins.set(key, { theme: from, ...(line === undefined ? {} : { line }) });
    for (const [key, declares] of FONT_KEYS) if (declares(theme)) origins.set(key, { theme: from });
  }
  return {
    inherited: { ...inherited, values: finishThemeValues(inherited.values) },
    result: { fontFamilies: state.fontFamilies, fontFallbacks: state.fontFallbacks, values: finishThemeValues(state.values), origins },
    unresolved,
    broken,
    ...refused,
  };
}

/**
 * @packageDocumentation
 * Turns an Asciidoctor-PDF theme document into the appearance the Print preview presents.
 *
 * Pure: data in, data out. No DOM, no browser, no wasm VM, no filesystem — which is what makes the
 * breadth assertions cheap and what keeps the preview from booting a renderer to decide what a
 * heading should look like.
 *
 * Total, too. Whatever text arrives — half-typed, malformed, or hostile — the result carries an
 * appearance. A theme that cannot be read at all costs the theme; a value that cannot be read costs
 * its own key. Neither ever costs the document, because the preview's job is to keep showing what
 * the author is writing.
 *
 * Totality is a promise about ARBITRARY input, so it is checked against arbitrary input rather than
 * against the cases anyone thought of: `hostile-theme.test.ts` generates documents from a seeded
 * grammar and asserts every one of them resolves. It is not decorative. This function runs in a
 * `useMemo`, on the thread that renders the preview, with no error boundary between it and the page;
 * a throw here replaces the editor. Twice now the thing that threw was a document under 600 bytes
 * whose references denoted more than they were written from, and both times inspection had read the
 * code and concluded it was bounded.
 *
 * ## Bounded by the document's SIZE
 *
 * A resolution is memoised on the theme's text, so it is paid on every keystroke in the theme editor.
 * Everything here is therefore linear (or near enough) in the document, and the two places that were
 * not — the parser's own duplicate-key check and the diagnostic de-duplication, both quadratic in the
 * number of keys — made a document the module ACCEPTS cost nineteen seconds. What a document can ask
 * for is bounded as well as what it can say: the diagnostics it can produce, and the font files it
 * can make the delivery layer fetch.
 *
 * ## Where the cascade starts
 *
 * A theme is laid over every theme it extends, in the renderer's order: the ones that come with the
 * renderer, and those of the project that the caller has found. When one of them cannot be used the
 * renderer drops the whole theme and prints its default one, and so does this.
 *
 * One case is an approximation. A theme that extends none of the renderer's themes, not even through
 * another file, is laid over the default theme here. The renderer starts such a theme from almost
 * nothing, and fallbacks written into its converter fill the rest. Reproducing that would mean
 * modelling those fallbacks, which are in no theme file.
 */

import { DEFAULT_THEME_YAML } from '../render-config/bundled-themes.generated';
import type { AppearanceDiagnostic } from './appearance-diagnostic';
import type { AppearanceModel } from './appearance-model';
import { parseThemeDocument } from './parse-theme';
import { buildAppearance, CLAIMED_THEME_KEYS } from './resolve-appearance';
import {
  createExpansionBudget,
  deriveLoaderSettings,
  derivePreparedSettings,
  fontStyleRefusedAtPrepare,
  resolveThemeValues,
  type ExpansionBudget,
} from './resolve-values';
import { applyTheme, NOTHING_SET, type ThemeState } from './theme-cascade';
import { loadThemeChain, type ThemeChain, type ThemeChainState } from './theme-chain';

export type {
  AppearanceDiagnostic,
  AppearanceDiagnosticCode,
  AppearanceLocation,
} from './appearance-diagnostic';
export type {
  AdmonitionAppearance,
  AdmonitionIconAppearance,
  AdmonitionType,
  AppearanceModel,
  BaseAppearance,
  BlockFrame,
  ButtonAppearance,
  CalloutListAppearance,
  CaptionAppearance,
  CodeAppearance,
  CodespanAppearance,
  ConumAppearance,
  DescriptionListAppearance,
  ExampleAppearance,
  FontFacePaths,
  FontRequirement,
  FontSourceKind,
  FootnotesAppearance,
  HeadingAppearance,
  ImageAppearance,
  InlineBox,
  KbdAppearance,
  LinkAppearance,
  ListAppearance,
  MarkAppearance,
  MenuAppearance,
  PageAppearance,
  QuoteAppearance,
  SidebarAppearance,
  SpacingAppearance,
  TableAppearance,
  ThematicBreakAppearance,
  TocAppearance,
  Typography,
  UnalignedTypography,
  VerseAppearance,
} from './appearance-model';
export { ADMONITION_TYPES, HEADING_LEVELS } from './appearance-model';
export { effectiveSettings } from './effective-settings';
export type { EffectiveSetting, EffectiveSettingsInput, SettingOrigin, SettingValue, SettingWinner } from './effective-settings';
export { resolveThemeChain } from './theme-cascade';
export type { ResolvedChain, ResolvedChainPart, ThemeState, ThemeValueOrigin } from './theme-cascade';
export { loadThemeChain } from './theme-chain';
export type { ThemeChain, ThemeChainEntry, ThemeChainInput, ThemeChainState } from './theme-chain';
export { themeReferences } from './resolve-values';
export type { ThemeFontFamily } from './parse-theme';
export { readThemeSource } from './theme-source';
export type { ThemeBlock, ThemeDefinition, ThemePlace, ThemeSource, ThemeValuePart } from './theme-source';
export type { Colour, MeasurementBox } from './units';
export { MAX_FONT_FAMILY_LENGTH, numberValue, parseColour } from './units';
export {
  CLAIMED_THEME_KEYS,
  NAMED_THEME_KEYS,
  RENDERER_TEXT_ALIGN_KEYS,
  UNMODELLED_NAMED_THEME_KEYS,
  UNREAD_TEXT_ALIGN_KEYS,
} from './resolve-appearance';

/** What to resolve. */
export interface ResolveAppearanceInput {
  /** Raw theme document text, or undefined when the project has no theme. */
  readonly themeText?: string;
  /** Path of the theme document, used only to attribute diagnostics to a resource. */
  readonly themePath?: string;
  /**
   * The theme with every theme it extends, as `loadThemeChain` found them for this text. Without it no
   * file of the project can be read, so a theme that extends one cannot be shown.
   */
  readonly chain?: ThemeChain;
}

/** What one resolution produced. */
export interface ResolveAppearanceResult {
  /** Always present — never null, whatever the input text was. */
  readonly appearance: AppearanceModel;
  /** Empty when nothing is wrong. */
  readonly diagnostics: readonly AppearanceDiagnostic[];
  /** False when the appearance is the default because no theme applied, or none could be read. */
  readonly themeApplied: boolean;
}

/** The renderer's own default theme, parsed once — it is a constant, so it is resolved once. */
const DEFAULT_CASCADE = (() => {
  const parsed = parseThemeDocument(DEFAULT_THEME_YAML, { bundled: true });
  if (!parsed.ok) {
    // The default theme is vendored verbatim from the gem and regenerated by a script; if it stops
    // parsing, every appearance in the application is wrong and silence would be the worse failure.
    throw new Error(`The vendored default theme could not be read: ${parsed.failure.message}`);
  }
  const { values } = resolveThemeValues(parsed.theme.entries);
  return { values, fontFamilies: parsed.theme.fontFamilies, fontFallbacks: [] } satisfies ThemeState;
})();

/** The appearance model of the renderer's default theme, built once and shared. */
const DEFAULT_APPEARANCE = buildAppearance({
  values: DEFAULT_CASCADE.values,
  defaults: DEFAULT_CASCADE.values,
  projectKeys: new Set(),
  lines: new Map(),
  fontFamilies: DEFAULT_CASCADE.fontFamilies,
}).appearance;

/**
 * The appearance a project with no theme of its own gets — the PDF export's own default.
 *
 * @returns The default appearance model. The same value every time, so callers may compare by
 *   identity to tell "no theme" from "a theme that resolved to the same thing".
 */
export function defaultAppearance(): AppearanceModel {
  return DEFAULT_APPEARANCE;
}

/**
 * The keys this module may NAME in a diagnostic, which is the same closed set the model reads.
 *
 * Membership is what separates "a key we wrote down" from "a key the document did", and a diagnostic
 * only ever carries the first. See {@link resolveAppearance}'s `aboutKey`.
 */
const CLAIMED: ReadonlySet<string> = new Set(CLAIMED_THEME_KEYS);

/**
 * Why a theme whose `base.font-style` is not a word is not applied at all.
 *
 * The fourth road to the default appearance, and the first that is not the loader's: the document
 * READS, and the converter then throws it away while preparing it. `base_font_style&.to_sym`
 * (`converter.rb:573`) is a method String has and a number, a boolean and a list do not, so it
 * raises into the rescue at `converter.rb:575` and the export prints the default theme. See
 * {@link fontStyleRefusedAtPrepare} for what was measured.
 *
 * This one NAMES its key, where the three load refusals deliberately do not. Theirs have to hold for
 * every colour, padding or negated setting a document can write, most of which are the document's
 * own invented names; this one holds for a single key, and that key is in the closed vocabulary
 * {@link CLAIMED_THEME_KEYS} this module wrote. So the name carries nothing of the document, and it
 * is the one thing an author needs to know: nothing else in their theme is at fault.
 */
const FONT_STYLE_PREPARE_FAILURE =
  "The theme's base.font-style is a number, a boolean or a list rather than one of the renderer's style words, and the exported page turns that setting into a word before it draws anything — so the whole document is thrown away rather than that one setting.";

/**
 * The most settings one resolution names one at a time.
 *
 * Every theme key can produce a row, and a theme document may hold forty thousand of them — a list
 * that long is not an account of what is wrong, it is the same fact forty thousand times, and it is
 * built, sorted and rendered on the thread showing the preview.
 */
const MAX_REPORTED_SETTINGS = 50;

/**
 * The first of each equivalence class, in order, in one pass.
 *
 * @param items - What to deduplicate.
 * @param identity - What makes two items the same.
 * @returns The distinct items, in the order they were first met.
 */
function distinctBy<T>(items: readonly T[], identity: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = identity(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** What is said of a theme that was given without what is in it. */
const UNREAD_FAILURE = 'It could not be read.';

/** The themes a theme is made of when none of the project's files can be read. */
function chainWithoutFiles(path: string, text: string): ThemeChain {
  return loadThemeChain({ path, text, resolvePath: () => undefined, readTheme: () => undefined });
}

/**
 * Why a theme is not shown when one it extends cannot be used. The theme is not named, because its name
 * is the document's own text, and a diagnostic never carries that.
 */
const UNUSABLE_PARENT_FAILURES: Readonly<Partial<Record<ThemeChainState, string>>> = {
  'missing': 'It extends a theme file that is not in this project, or that has not been loaded.',
  'unreadable': 'A theme file it extends cannot be read.',
  'outside-project': 'It extends a theme file outside this project.',
  'unsupported-name': 'It extends a file that ends in .yaml, and the renderer can only extend one that ends in .yml.',
  'too-many': 'It extends more theme files than this preview reads.',
};

const TOO_LARGE_FAILURE = 'With the theme files it extends, it is more than this preview reads.';

const isBundled = ({ kind }: ThemeChain['entries'][number]): boolean => kind === 'bundled';

/** Whether a theme extends others, and none of them leads to one that comes with the renderer. */
function startsFromNothing({ entries }: ThemeChain): boolean {
  return entries.length > 1 && !entries.some((entry) => isBundled(entry));
}

/** What the themes a theme extends amount to, or why nothing can be laid over them. */
function inheritedState(chain: ThemeChain, budget: ExpansionBudget): ThemeState | { readonly reason: string } {
  const parents = chain.entries.slice(0, -1);
  const unusable = parents.map(({ state, problem }) => (problem?.tooLarge ? TOO_LARGE_FAILURE : UNUSABLE_PARENT_FAILURES[state])).find((reason) => reason !== undefined);
  if (unusable !== undefined) return { reason: unusable };

  let state: ThemeState = parents.some((entry) => isBundled(entry)) ? NOTHING_SET : DEFAULT_CASCADE;
  for (const { kind, name, theme } of parents) {
    if (theme === undefined) continue;
    if (state === NOTHING_SET && kind === 'bundled' && name === 'default') {
      // What nearly every theme extends, worked out once.
      state = DEFAULT_CASCADE;
      continue;
    }
    const applied = applyTheme(theme, state, budget);
    if (applied.refusal !== undefined) return { reason: `A theme it extends stops the renderer: ${applied.refusal.message}` };
    state = applied;
  }
  return state;
}

/**
 * Resolve a project's theme text into the appearance the Print preview presents.
 *
 * @param input - The theme document's text and path, both optional.
 * @returns The appearance, any problems found, and whether a theme was applied at all.
 */
export function resolveAppearance(input: ResolveAppearanceInput = {}): ResolveAppearanceResult {
  const { themeText, themePath } = input;
  if (themeText === undefined || themeText.trim() === '') {
    return { appearance: DEFAULT_APPEARANCE, diagnostics: [], themeApplied: false };
  }

  /**
   * The default appearance under one sentence saying why the document was not read.
   *
   * Shared by the two roads to the same outcome — a document the reader refuses, and a document the
   * reader refuses while CONVERTING one of its values — because the export cannot tell them apart
   * either: both leave `ThemeLoader` through the same bare rescue and both print the default theme.
   *
   * @param reason - Why, in this module's own words. Never any of the document's text.
   * @param where - The line to point at, or the key the fault is in, when there is one.
   * @returns The whole result, since nothing else of the document survives.
   */
  const unreadable = (
    reason: string,
    { line, themeKey }: { readonly line?: number; readonly themeKey?: string } = {},
  ): ResolveAppearanceResult => ({
    appearance: DEFAULT_APPEARANCE,
    diagnostics: [
      {
        severity: 'error',
        code: 'theme-unparseable',
        message: `The theme document could not be read, so the default appearance is shown: ${reason}`,
        // The reason on its own, so a caller showing something other than the default can say so
        // without losing why. See `AppearanceDiagnostic.detail`.
        detail: reason,
        ...(themeKey === undefined ? {} : { themeKey }),
        resource: themePath ?? 'theme',
        ...(themePath === undefined
          ? {}
          : { location: { path: themePath, ...(line === undefined ? {} : { line }) } }),
      },
    ],
    themeApplied: false,
  });

  const chain = input.chain ?? chainWithoutFiles(themePath ?? 'theme.yml', themeText);
  const selected = chain.entries.at(-1);
  // Returning here rather than reading on is what costs the ORDER between a refusal the READING
  // finds and one the cascade finds, and only that. The export raises once, wherever it gets to
  // first, and `converter.rb:556` reverts to the default theme for either — so a document wrong in
  // both places shows the same page whichever sentence it carries, and what the position decides is
  // which line the author is sent to.
  //
  // The two stages are the export's two stages, and each is in document order within itself. What
  // crosses the seam is a document whose LATER fault is the one the loader reaches first, because
  // `safe_load` finishes before `process_entry` starts while `expand_vars` runs inside it. Measured
  // against the vendored gem under ruby 3.3.3: `v: true\nzzz: -$v\nfont:\n  catalog:\n    B:\n
  // normal: 10` raises `TypeError` over the negation on line 2, and this reports the font style;
  // `v: true\nfont:\n  fallbacks: [-$v]\n10:\n  font_size: 5` raises `TypeError` over the fallback,
  // and this reports the non-string key.
  //
  // Left as it is, deliberately, and for the reason the collection-key seam inside the reading is —
  // see {@link readThemeDocument}. Closing it would mean running the cascade over a document the
  // reading has already refused, so that the two answers could be ordered against each other: work
  // spent, per keystroke, on a document that is going to show the default page either way.
  const theme = selected?.theme;
  if (theme === undefined) return unreadable(selected?.problem?.message ?? UNREAD_FAILURE, { line: selected?.problem?.line });

  const budget = createExpansionBudget();
  const inherited = inheritedState(chain, budget);
  if ('reason' in inherited) return unreadable(inherited.reason, { themeKey: 'extends' });
  const applied = applyTheme(theme, inherited, budget);
  if (applied.refusal !== undefined) return unreadable(applied.refusal.message, { line: applied.refusal.line });

  // Last, and only once the whole document has been read: `load_theme` derives its seven settings
  // after `load_file` returns, so they see the merge rather than any one pass of it. Placed after
  // the refusals for the same reason — a document the loader threw away never reaches line 82, and
  // deriving a face onto a cascade that is about to be replaced by the default appearance would be
  // work spent on a page nobody sees. See {@link deriveLoaderSettings}.
  const loaded = deriveLoaderSettings(applied.values);

  // The converter's turn, and its own refusal comes first: `prepare_theme` reads `base.font-style`
  // on its fourth line, and for a value that is not text there is no prepared theme to derive
  // anything onto. See {@link FONT_STYLE_PREPARE_FAILURE}.
  //
  // The line is looked up only when the document is being refused, and it is the LAST occurrence
  // because the last one is what the cascade holds — a document that writes the key twice is refused
  // over the value that reached the converter, not over the one it replaced. The `lines` map below
  // is built the same way and says the same thing, and is deliberately not hoisted above this: a
  // document that never reaches the appearance should not pay a pass over its entries to build one.
  //
  // The two readings cannot be told apart today, because the reader attributes ONE line per key — the
  // last place the document wrote it — to every entry it makes for that key. So this is a choice
  // about which entry is meant rather than about which line comes back, and it is written to match
  // the map below so that the two do not drift if that ever changes.
  if (fontStyleRefusedAtPrepare(loaded)) {
    const written = theme.entries.findLast((entry) => entry.key === 'base_font_style');
    return unreadable(FONT_STYLE_PREPARE_FAILURE, { line: written?.line });
  }

  const values = derivePreparedSettings(loaded);
  const { entries } = theme;
  const { unresolved, oversized } = applied;

  // The document's own keys, which a derived setting is NOT. Membership decides whether a value the
  // model cannot read is spoken about, and a derivation is this module's inference rather than
  // something the author typed: `heading: font_family: 0` is one mistake on one line, and telling
  // the author about `sidebar.title.font-family` as well would send them to a line they never wrote.
  // It cuts the other way too — a face the author DID write as `false` is replaced by the loader
  // before anything reads it, so the rejection that used to be reported was about a value the export
  // never saw.
  const projectKeys = new Set(entries.map((entry) => entry.key));
  const lines = new Map<string, number>();
  for (const entry of entries) {
    if (entry.line !== undefined) lines.set(entry.key, entry.line);
  }

  const { appearance, diagnostics } = buildAppearance({
    values,
    defaults: inherited.values,
    projectKeys,
    lines,
    ...(themePath === undefined ? {} : { themePath }),
    fontFamilies: applied.fontFamilies,
    // Expanded against the same values the catalogue's paths are, because they are written at the
    // same point in the document — `font.fallbacks` sits beside `font.catalog` under `font`.
    fontFallbacks: applied.fontFallbacks,
    mappingKeys: theme.mappingKeys,
  });

  // A dangling `$reference` leaves the reference visible in the value, which then fails to parse and
  // is already reported as a rejected value. Reporting it a second time would double-count one
  // mistake, so only references whose key the model does not read are surfaced here — those are the
  // ones nothing else would mention.
  const reportedKeys = new Set(diagnostics.map((diagnostic) => diagnostic.themeKey));

  /**
   * A warning about one setting, attributed to the line the theme wrote it on.
   *
   * The setting is NAMED only when its name is this module's own vocabulary. A flat theme key is the
   * document's text — YAML allows a thousand characters of it, and every character of it is the
   * author's — so interpolating one put arbitrary attacker-chosen prose into the application's own
   * warning list, addressed to whoever the theme was shared with. React escapes it, so it was never
   * markup; it was a sentence of the attacker's beside a sentence of ours, which is the more
   * durable problem. A key the model claims is drawn from {@link CLAIMED_THEME_KEYS} — a closed set
   * this module wrote — so naming one of those carries nothing of the document.
   *
   * What is lost is the name of a setting the model does not read, and the location is what replaces
   * it: the diagnostic still points at the line, which is what a reveal-in-editor control needs and
   * what an author navigates by.
   *
   * @param key - The flat theme key, used to attribute a line whether or not it is named.
   * @param named - The sentence for a key this module can name, given its dotted form.
   * @param anonymous - The sentence for a key it cannot.
   * @returns The diagnostic.
   */
  const aboutKey = (
    key: string,
    named: (dotted: string) => string,
    anonymous: string,
  ): AppearanceDiagnostic => {
    const line = lines.get(key);
    const claimed = CLAIMED.has(key);
    return {
      severity: 'warning',
      code: 'theme-value-rejected',
      message: claimed ? named(key.replaceAll('_', '.')) : anonymous,
      ...(claimed ? { themeKey: key } : {}),
      resource: themePath ?? 'theme',
      ...(themePath === undefined
        ? {}
        : { location: { path: themePath, ...(line === undefined ? {} : { line }) } }),
    };
  };

  // Deduplicated through a Set rather than by scanning what came before, which is what this did:
  // `findIndex` inside `filter` is quadratic in the number of entries, and the number of entries is
  // one per theme key. A 512 KB document — a size this module accepts — holds forty thousand of
  // them, and the two scans below cost over a second between them before a diagnostic was built.
  const dangling = distinctBy(
    unresolved.filter((reference) => !reportedKeys.has(reference.key)),
    (reference) => JSON.stringify([reference.key, reference.reference]),
  );

  // A value whose `$references` expand past what the resolver will build. It is reported here rather
  // than left to fail as an unreadable value, because the two are not the same mistake: the key's own
  // text is fine, and it is the chain of references behind it that cannot be followed.
  const unexpandable = distinctBy(
    oversized.filter((value) => !reportedKeys.has(value.key)),
    (value) => value.key,
  );

  // One row per setting, and a theme may hold tens of thousands of them. The list is capped rather
  // than truncated silently: what is dropped is said, and it is dropped from the END, after the
  // rejections the model found — those name keys the page is actually dressed by, and there are at
  // most as many of them as the model claims keys.
  const perSetting = [
    ...dangling.map((reference) =>
      aboutKey(
        reference.key,
        (dotted) => `The theme's ${dotted} refers to a variable the theme does not define.`,
        'A setting in the theme refers to a variable the theme does not define.',
      ),
    ),
    ...unexpandable.map((value) =>
      aboutKey(
        value.key,
        (dotted) =>
          `The theme's ${dotted} expands into far more text than a theme value can hold, so its default is used instead.`,
        'A setting in the theme expands into far more text than a theme value can hold, so its default is used instead.',
      ),
    ),
  ];
  const withheld = Math.max(0, perSetting.length - MAX_REPORTED_SETTINGS);

  return {
    appearance,
    diagnostics: [
      ...diagnostics,
      ...perSetting.slice(0, MAX_REPORTED_SETTINGS),
      ...(withheld === 0
        ? []
        : [
            {
              severity: 'warning',
              code: 'theme-value-rejected',
              message: `${withheld} further settings in the theme have the same kinds of problem and are not listed individually.`,
              resource: themePath ?? 'theme',
              ...(themePath === undefined ? {} : { location: { path: themePath } }),
            } satisfies AppearanceDiagnostic,
          ]),
      ...(startsFromNothing(chain)
        ? [
            {
              severity: 'warning',
              code: 'theme-value-rejected',
              message:
                'None of the themes this one extends is based on a theme that comes with the renderer. This preview shows the default theme beneath them and the renderer does not, so the exported page may differ.',
              themeKey: 'extends',
              resource: themePath ?? 'theme',
              ...(themePath === undefined ? {} : { location: { path: themePath } }),
            } satisfies AppearanceDiagnostic,
          ]
        : []),
    ],
    themeApplied: true,
  };
}

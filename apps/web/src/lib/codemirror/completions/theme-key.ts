/**
 * @file Completion for Asciidoctor-PDF theme settings.
 *
 * Two completions in one source, because they are the same question asked at two points on a line:
 * before the colon the author is naming a SETTING, after it they are writing its VALUE. Splitting
 * them into separate sources would mean each re-deriving the cursor's nesting path, and the two
 * drifting is how completion starts offering a value for the wrong key.
 *
 * Keys are offered relative to the cursor's nesting, so inside `heading:` the author is shown
 * `font-color`, not `heading.font-color` — the latter would insert a key that reads as
 * `heading.heading.font-color` once the indentation is accounted for.
 */
import type { CompletionSource, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { ADMONITION_TYPES, canonicalThemeKey, DEFAULT_THEME_YAML, findSetting, readThemeSource, wordLabel, type SettingFact, type ValueForm } from '@asciidocollab/shared/theme';
import { themeCursorContext } from '@/lib/codemirror/theme/theme-yaml';
import { nameIn } from '@/lib/theme-editing/setting-names';

/** Supplies the settings currently valid, which widens when a project enables an extension. */
export type ThemeSettingsGetter = () => readonly SettingFact[];

/** The `detail` line shown beside a completion: its value in the default theme, or an extension's default. */
function detailOf(descriptor: SettingFact): string | undefined {
  if (descriptor.defaultValue === undefined) return undefined;
  return `${descriptor.contributedBy === undefined ? 'default theme' : 'default'}: ${descriptor.defaultValue}`;
}

/** The admonitions every document can use. Custom ones exist too, but only their author knows them. */
const ADMONITIONS: readonly string[] = ADMONITION_TYPES.toSorted();
const NAME = '<name>';

let defaultRoles: readonly string[] | undefined;

/** The roles of the default theme, which every document can use as well. It is read once, when first needed. */
function rolesOfDefaultTheme(): readonly string[] {
  defaultRoles ??= [...new Set(readThemeSource(DEFAULT_THEME_YAML).definitions.flatMap((definition) => nameIn(definition, 'role')?.name ?? []))];
  return defaultRoles;
}

/**
 * The names a setting can be written with under `parentPath`.
 *
 * One with a name its author chooses, such as `role.<name>.font-color`, is offered with the names that every
 * document can use until there is another: only the author knows that one.
 */
function writableKeys(key: string, parentPath: string): readonly string[] {
  const at = key.indexOf(NAME);
  if (at === -1) return [key];
  const chosen = canonicalThemeKey(parentPath).startsWith(canonicalThemeKey(key.slice(0, at))) ? parentPath.slice(at).split('.')[0] : '';
  if (chosen !== '') return [key.replace(NAME, chosen)];
  return (key.startsWith('role.') ? rolesOfDefaultTheme() : ADMONITIONS).map((name) => key.replace(NAME, name));
}

/** One entry of the completion list. */
interface Offer {
  readonly label: string;
  readonly type: string;
  readonly detail?: string;
  readonly info?: string;
}

/**
 * The completions offered for a key being typed under `parentPath`.
 *
 * A setting nested deeper than the cursor contributes its NEXT segment as a container completion, so
 * an author inside `heading:` is offered `h2` as well as `font-color` and can nest as the default
 * theme does.
 */
function keyCompletions(settings: readonly SettingFact[], parentPath: string): readonly Offer[] {
  const prefix = parentPath === '' ? '' : `${canonicalThemeKey(parentPath)}_`;
  const containers = new Map<string, number>();
  const leaves: Offer[] = [];

  for (const fact of settings) {
    // Offering a setting that does nothing would send the author the wrong way.
    if (fact.effect === 'none') continue;
    for (const key of writableKeys(fact.key, parentPath)) {
      if (!canonicalThemeKey(key).startsWith(prefix)) continue;
      // Slice the REMAINDER off the setting's own spelling, so the offered text keeps the hyphens
      // the canonical form flattened away.
      const remainder = key.slice(prefix.length);
      const dot = remainder.indexOf('.');
      if (dot === -1) {
        leaves.push({ label: remainder, type: 'property', detail: detailOf(fact), info: fact.description });
      } else {
        const container = remainder.slice(0, dot);
        containers.set(container, (containers.get(container) ?? 0) + 1);
      }
    }
  }

  return [
    ...leaves,
    ...[...containers.entries()].map(([label, count]) => ({
      label,
      type: 'namespace',
      detail: `${count} setting${count === 1 ? '' : 's'}`,
    })),
  ];
}

/** The words a value can be, for the settings that take words. */
function wordsOf(forms: readonly ValueForm[]): readonly string[] {
  return forms.flatMap((form) => {
    if (form.kind === 'choice') return form.words;
    if (form.kind === 'flag') return ['true', 'false'];
    return form.kind === 'sides' ? wordsOf([form.of]) : [];
  });
}

/**
 * Theme-setting completion source.
 *
 * @param getSettings - The settings currently offerable, including any an enabled extension
 *   contributes. Read lazily so enabling an extension widens completion without a remount.
 * @returns A CodeMirror completion source for theme documents.
 */
export function createThemeKeyCompletionSource(getSettings: ThemeSettingsGetter): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const cursor = themeCursorContext(context.state.doc.toString(), context.pos);
    if (cursor === null) return null;

    if (cursor.inValue) {
      // Only a setting that takes words has a closed set of values worth offering; a colour or a length
      // has no list, and inventing one would be a guess presented as authority.
      const fact = findSetting(cursor.key, getSettings())?.fact;
      if (fact === undefined || (!context.explicit && cursor.typed === '')) return null;
      // Enter takes the first word, so there may be none that is something else than what was typed, such as a length.
      const typed = cursor.typed.toLowerCase();
      const words = wordsOf(fact.forms).filter((word) => word.toLowerCase().startsWith(typed));
      if (words.length === 0) return null;
      return {
        from: cursor.from,
        options: words.map((label) => ({ label, type: 'enum', detail: wordLabel(fact.key, label) })),
        filter: false,
      };
    }

    // Without an explicit request, wait for a character: offering all 900 keys on every newline
    // makes the editor feel like it is fighting the author.
    if (!context.explicit && cursor.typed === '') return null;

    const typed = cursor.typed.toLowerCase();
    const options = keyCompletions(getSettings(), cursor.parentPath).filter((option) =>
      option.label.toLowerCase().startsWith(typed),
    );
    if (options.length === 0) return null;

    return {
      from: cursor.from,
      options: options.toSorted((a, b) => a.label.localeCompare(b.label)),
      filter: false,
    };
  };
}

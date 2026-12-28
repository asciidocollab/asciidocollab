/**
 * @file What is known about one setting of a PDF theme: the shape every user of the settings shares.
 *
 * Completion, explanations, warnings and the controls of the theme editor all read these facts, so
 * they cannot disagree about what a setting accepts. The facts themselves are generated from the
 * renderer and its documentation; names and descriptions are written by people and merged in.
 */

/** Units of a length: the absolute ones, which the renderer converts anywhere, and the relative ones. */
export type LengthUnit = 'pt' | 'in' | 'cm' | 'mm' | 'px' | 'pc' | 'em' | 'rem' | '%' | 'vw' | 'vh';

/** What free text means to the renderer, when it is not simply printed. */
export type TextSyntax =
  | 'asciidoc'
  | 'columns'
  | 'icon'
  | 'fit-content'
  | 'numbers'
  | 'glyphs'
  | 'extends';

/** One way a value may be written. A setting that accepts several has one of these for each. */
export type ValueForm =
  /** Hex, or a list of three RGB or four CMYK numbers. */
  | { readonly kind: 'colour'; /** Whether `transparent` works here. */ readonly transparent: boolean }
  /** The name of a font family of the theme. */
  | { readonly kind: 'font' }
  | {
      readonly kind: 'length';
      readonly units: readonly LengthUnit[];
      /** The smallest and largest value, in points, where they are limited. */
      readonly min?: number;
      readonly max?: number;
      /** What a plain length does, where the renderer takes only one in relative units. */
      readonly plain?: InvalidOutcome;
    }
  | { readonly kind: 'number'; readonly whole?: boolean; readonly min?: number; readonly max?: number }
  | {
      readonly kind: 'choice';
      readonly words: readonly string[];
      /** Whether capitals, and a hyphen for an underscore, make no difference. */
      readonly anyCase?: boolean;
      /** Words that have to be written exactly, although others do not. */
      readonly exactly?: readonly string[];
    }
  /** On or off. */
  | { readonly kind: 'flag' }
  | {
      /** One value for all parts, or a list of up to as many values as there are parts. */
      readonly kind: 'sides';
      readonly of: ValueForm;
      readonly order: readonly string[];
      /** How many values a list may have. Any number up to the number of parts when absent. */
      readonly counts?: readonly number[];
      /** Parts that the renderer reads and never uses. */
      readonly withoutEffect?: readonly string[];
      /** Whether a list of as many numbers as a colour has is one colour for all parts. */
      readonly oneColour?: boolean;
    }
  /** Exactly two values. */
  | { readonly kind: 'pair'; readonly names: readonly [string, string]; readonly of: readonly [ValueForm, ValueForm] }
  /** A list; with names, one value for each, where the renderer fills in those that are left out. */
  | { readonly kind: 'list'; readonly of: ValueForm; readonly names?: readonly string[] }
  | {
      readonly kind: 'text';
      readonly syntax?: TextSyntax;
      /** Whether text that looks like a number has to be in quotes. */
      readonly quoted?: boolean;
    }
  /** An image macro or a path. */
  | { readonly kind: 'image' }
  /** Values the theme declares under names of its own, such as the font catalogue. */
  | { readonly kind: 'map' }
  /** Not established: the value is shown as written and never judged. */
  | { readonly kind: 'unknown' };

/** What the renderer does with a value it does not accept. */
export interface InvalidOutcome {
  /** The value is skipped, the page comes out wrong without a message, or there is no PDF at all. */
  readonly outcome: 'ignored' | 'misrendered' | 'fails';
  /** What the renderer uses instead of an ignored value, when that is one fixed value. */
  readonly uses?: string;
  /** What a document has to have for this to happen, such as "a floating image". Any document when absent. */
  readonly onlyWith?: string;
}

/** Ways for a value to be wrong other than by its words. `false` mostly counts as no value, and `list` is one of any length but 0. */
export type WrongShape = 'number' | 'true' | 'false' | 'list' | 'list-of-one' | 'empty-list';

/** A more general setting that another one wins over without being its fallback. */
export interface SettingOverride {
  /** Dotted name of the setting that loses. */
  readonly key: string;
  /** Whether it always wins, or only when the document is made for a printing press. */
  readonly when: 'always' | 'prepress';
}

/** Where a setting is described on the renderer's documentation site. */
export interface SettingDocumentation {
  /** File name of the page, such as `heading.adoc`. */
  readonly page: string;
  /** The section on that page. */
  readonly anchor?: string;
}

/** The facts that the generator establishes, without the names and descriptions people write. */
export interface GeneratedSettingFact {
  /** Dotted name, such as `heading.h1-font-color`. A family's name has a `<name>` in it. */
  readonly key: string;
  /** Every way its value may be written. */
  readonly forms: readonly ValueForm[];
  /** As an author would write it, when the default theme sets one. */
  readonly defaultValue?: string;
  /** Its place in the official documentation, for a documented setting. */
  readonly documentation?: SettingDocumentation;
  /**
   * The settings used when this one is not set: the first of them that is set, or else what the last
   * one comes to.
   */
  readonly fallsBackTo?: readonly string[];
  /** Set when the text around it decides while this one is not set, as for a link in a heading. */
  readonly followsText?: boolean;
  /** Older names of the same setting. */
  readonly sameAs?: readonly string[];
  /** More general settings it wins over that are not among its fallbacks. */
  readonly overrides?: readonly SettingOverride[];
  /** What a wrong value does, where that differs from other settings of the same form. */
  readonly onInvalid?: InvalidOutcome;
  /** Wrong values that stop the export although a wrong word may not. */
  readonly stopsAt?: readonly WrongShape[];
  /**
   * Set when the renderer never reads the setting itself: it is used only by other settings that
   * calculate with it, or by nothing, although it is documented.
   */
  readonly effect?: 'calculations' | 'none';
  /** What the renderer does with an empty value, where that is not the same as none. */
  readonly onEmpty?: InvalidOutcome;
  /** Where the facts come from. A correction replaces what the documentation says. */
  readonly source: 'documentation' | 'renderer' | 'correction';
}

/** The parts of a document that settings are grouped by, in the order they are shown. */
export const SETTING_GROUP_IDS = [
  'page',
  'text',
  'headings',
  'abstract',
  'links',
  'inline',
  'lists',
  'code',
  'quotes',
  'verses',
  'admonitions',
  'sidebars',
  'examples',
  'tables',
  'images',
  'title-page',
  'contents',
  'running-content',
  'footnotes',
  'index',
  'fonts',
  'roles',
  'extensions',
] as const;

/** Names one of the parts of a document that settings are grouped by. */
export type SettingGroupId = (typeof SETTING_GROUP_IDS)[number];

/** A part of the document with the settings that change it. */
export interface SettingGroup {
  /** Fixed identifier that facts refer to. */
  readonly id: SettingGroupId;
  /** Plain name shown as the heading. */
  readonly label: string;
  /** What its settings repeat for, such as heading levels. The first one is the general one. */
  readonly parts?: readonly string[];
  /** A second division of each part, such as right-hand and left-hand pages. */
  readonly sides?: readonly string[];
}

/** Everything known about one setting. */
export interface SettingFact extends Omit<GeneratedSettingFact, 'onInvalid'> {
  /** The part of the document it belongs to. */
  readonly group: SettingGroupId;
  /** Which of the group's parts, such as `Level 2`. */
  readonly part?: string;
  /** Which of the group's sides, such as `Left-hand pages`. */
  readonly side?: string;
  /** Small heading that divides the less common settings, such as Text, Space or Border. */
  readonly section: string;
  /** Plain name, unique within its group, part and side. */
  readonly label: string;
  /** One sentence on what the setting does. */
  readonly description: string;
  /** Whether it is shown before "More settings" is opened. */
  readonly common: boolean;
  /** What the renderer does with a wrong value. */
  readonly onInvalid: InvalidOutcome;
  /** The extension that reads this setting, when the renderer itself does not. */
  readonly contributedBy?: string;
}

/** Settings whose names the theme's author partly chooses, such as those of a role. */
export interface SettingFamily {
  /** Which kind of thing the names stand for. */
  readonly id: 'role' | 'admonition' | 'font';
  /** What every name of the family starts with, once for each block it is written in. */
  readonly prefixes: readonly string[];
}

/** The families whose names authors choose. */
export const SETTING_FAMILIES: readonly SettingFamily[] = [
  { id: 'role', prefixes: ['role.'] },
  { id: 'admonition', prefixes: ['admonition.icon.', 'admonition.label.'] },
  { id: 'font', prefixes: ['font.catalog.'] },
];

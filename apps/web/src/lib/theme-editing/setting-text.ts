/**
 * @file The sentences members read about what a theme setting accepts.
 *
 * One place for all of them, so that the YAML editor and the controls explain a setting and a wrong value
 * in the same words.
 */
import type { FaceStyle } from '@/lib/print-preview/font-faces';
import type { ReplacedStyle } from './project-fonts';
import { SETTING_GROUPS, type EffectiveSetting, type Judgement, type NameProblem, type SettingFact, type SettingFamily, type ValueForm } from '@asciidocollab/shared/theme';
import type { ThemeChangeRefusal } from './apply-theme-edit';

type NotAccepted = Extract<Judgement, { state: 'not-accepted' }>;
type FormOf<Kind extends ValueForm['kind']> = Extract<ValueForm, { kind: Kind }>;

/** The most words that are listed one by one. */
const LISTED_WORDS = 12;

const TEXT_FORMS: Readonly<Record<NonNullable<FormOf<'text'>['syntax']>, string>> = {
  asciidoc: 'text, which may have AsciiDoc in it',
  columns: 'the widths of the three parts, such as <40% =20% >40%',
  icon: 'the name of an icon, such as far-lightbulb',
  'fit-content': 'the width of the block with a limit, such as fit-content(50%)',
  numbers: 'heading levels, such as 1 2',
  glyphs: 'a list of characters, such as 1, 2, 3',
  extends: 'the name of a theme, such as default or house-theme.yml',
};

/** The units that need an example of their own. */
const UNIT_EXAMPLES = [
  ['em', '1.2em'],
  ['%', '90%'],
  ['vw', '50vw'],
  ['vh', '50vh'],
] as const;

const joined = (examples: readonly string[], word: string): string =>
  examples.length < 2 ? examples.join('') : `${examples.slice(0, -1).join(', ')} ${word} ${examples.at(-1)}`;

function choiceText({ words }: FormOf<'choice'>): string {
  return words.length > LISTED_WORDS ? `one of ${words.length} words, such as ${joined(words.slice(0, 3), 'or')}` : (words.length === 1 ? words[0] : `one of ${joined(words, 'or')}`);
}

function lengthText({ units, plain }: FormOf<'length'>): string {
  if (plain !== undefined) return 'a share, such as 90%';
  return `a length, such as ${joined(['12', '0.5in', ...UNIT_EXAMPLES.flatMap(([unit, example]) => (units.includes(unit) ? [example] : []))], 'or')}`;
}

function sidesText({ of, order, counts }: FormOf<'sides'>): string {
  const several = counts ? joined(counts.map(String), 'or') : `up to ${order.length}`;
  return `${formText(of) ?? 'a value'}, or a list of ${several} of them (${order.join(', ')})`;
}

/** What one form accepts, in words, or `undefined` where nothing is known. */
function formText(form: ValueForm): string | undefined {
  switch (form.kind) {
    case 'colour': {
      return form.transparent ? 'a colour, such as 1A4E8A, or transparent' : 'a colour, such as 1A4E8A';
    }
    case 'font': {
      return 'the name of a font of the theme';
    }
    case 'length': {
      return lengthText(form);
    }
    case 'number': {
      return form.whole ? 'a whole number' : 'a number';
    }
    case 'choice': {
      return choiceText(form);
    }
    case 'flag': {
      return 'true or false';
    }
    case 'sides': {
      return sidesText(form);
    }
    case 'pair': {
      return `a list with ${joined(form.names, 'and')}`;
    }
    case 'list': {
      return form.names ? `a list of ${form.names.length} values (${form.names.map((name) => name.replaceAll('-', ' ')).join(', ')})` : 'a list';
    }
    case 'text': {
      return form.syntax ? TEXT_FORMS[form.syntax] : (form.quoted ? 'text, in quotes if it is a number' : 'text');
    }
    case 'image': {
      return 'a picture, such as image:logo.png[]';
    }
    default: {
      return undefined;
    }
  }
}

/**
 * What a setting accepts, to follow a word such as "Accepts".
 *
 * @param fact - The setting.
 * @returns The description without a full stop, or `undefined` when it is not known.
 */
export function acceptedText(fact: SettingFact): string | undefined {
  const forms = fact.forms.flatMap((form) => formText(form) ?? []);
  return forms.length === 0 ? undefined : forms.join('; or ');
}

/**
 * What a value that is not accepted does to the PDF.
 *
 * @param judgement - The judgement of the value.
 * @returns One sentence.
 */
export function outcomeText({ outcome, uses, onlyWith }: NotAccepted): string {
  if (outcome === 'fails' && onlyWith !== undefined) return `With this value, the PDF of a document with ${onlyWith} cannot be made.`;
  if (outcome === 'fails') return 'With this value, the PDF cannot be made.';
  if (uses !== undefined) return `The PDF uses ${uses} instead.`;
  return outcome === 'ignored' ? 'The PDF ignores this value.' : 'The PDF comes out wrong because of it.';
}

/**
 * Why a value is not accepted, how to correct it, and what it does to the PDF.
 *
 * @param fact - The setting.
 * @param written - The value as it is in the file.
 * @param judgement - The judgement of the value.
 * @returns The sentences for a warning.
 */
export function notAcceptedText(fact: SettingFact, written: string, judgement: NotAccepted): string {
  if (judgement.setLater !== undefined) return `“${written}” uses ${judgement.setLater}, which is set further down in this file. Move that above it. ${outcomeText(judgement)}`;
  const accepted = acceptedText(fact);
  return [written === '' ? 'This needs a value.' : `“${written}” is not accepted here.`, ...(accepted === undefined ? [] : [`Use ${accepted}.`]), outcomeText(judgement)].join(' ');
}

/** What the characters of each kind of name may be. */
const NAME_RULES: Readonly<Record<SettingFamily['id'], string>> = {
  role: 'Use up to 64 letters, digits and hyphens, and start with a letter.',
  admonition: 'Use up to 64 letters, digits and underscores, and start with a letter.',
  font: 'Use up to 64 letters, digits, spaces, dots, hyphens and underscores, and start with a letter.',
};

/**
 * Why a name cannot be used, and what to do instead.
 *
 * @param family - What the name is for.
 * @param problem - What is wrong with it.
 * @returns The sentences to show beside it.
 */
export function nameProblemText(family: SettingFamily['id'], problem: NameProblem): string {
  switch (problem) {
    case 'in-theme': {
      return 'This theme already has it.';
    }
    case 'in-parent': {
      return 'It is in the list already. Choose it there to change it.';
    }
    case 'underscore': {
      return 'The PDF cannot use an underscore in this name. Use a hyphen.';
    }
    case 'hyphen': {
      return 'The PDF cannot use a hyphen in this name. Use an underscore.';
    }
    case 'characters': {
      return NAME_RULES[family];
    }
  }
}

/**
 * What the group of a setting is called.
 *
 * @param fact - The setting.
 * @returns Such as "Headings", or `undefined` for a group without a name.
 */
export function groupLabel(fact: SettingFact): string | undefined {
  return SETTING_GROUPS.find(({ id }) => id === fact.group)?.label;
}

/**
 * The full name of a setting, as a control says it to assistive technology.
 *
 * @param setting - The setting, with the name of its role or admonition.
 * @returns Such as "Headings, Level 2, colour".
 */
export function settingName({ fact, family }: Pick<EffectiveSetting, 'fact' | 'family'>): string {
  const label = /^[A-Z]{2}/.test(fact.label) ? fact.label : fact.label.charAt(0).toLowerCase() + fact.label.slice(1);
  return [groupLabel(fact), fact.part, fact.side, family, label].filter((part) => part !== undefined).join(', ');
}

/**
 * The place and name of a setting, as a heading shows it.
 *
 * @param setting - The setting, with the name of its role or admonition.
 * @returns Such as "Headings › Level 2 › Colour".
 */
export function settingTitle({ fact, family }: Pick<EffectiveSetting, 'fact' | 'family'>): string {
  return [groupLabel(fact), fact.part, fact.side, family, fact.label].filter((part) => part !== undefined).join(' › ');
}

const linesText = (lines: readonly number[]): string => (lines.length === 1 ? `line ${lines[0]}` : `lines ${joined(lines.map(String), 'and')}`);

/**
 * Why the file was not changed, and what the member can do.
 *
 * @param refusal - The reason.
 * @param family - What a refused name was for.
 * @returns The sentences to show at the control.
 */
export function refusalText(refusal: ThemeChangeRefusal, family: SettingFamily['id'] = 'role'): string {
  switch (refusal.reason) {
    case 'read-only': {
      return 'You can read this theme but not change it.';
    }
    case 'not-connected': {
      return 'Not connected, so this change was not made. Try again when the connection is back.';
    }
    case 'unreadable': {
      return 'This file has a mistake that must be corrected in the YAML first.';
    }
    case 'changed': {
      return refusal.text === undefined ? 'This was reset meanwhile.' : `This changed to ${refusal.text} meanwhile.`;
    }
    case 'unknown-setting': {
      return 'The PDF does not know this setting.';
    }
    case 'name': {
      return nameProblemText(family, refusal.problem);
    }
    case 'value': {
      return 'A theme file cannot hold this value.';
    }
    case 'shared': {
      return `Line ${refusal.line} sets this together with other settings, which would change too. Change it in the YAML.`;
    }
    case 'used': {
      return `The value is used for a calculation in ${linesText(refusal.lines)}. Change that first.`;
    }
    case 'set-later': {
      return `The PDF calculates from the top down, and what this refers to is set further down, in ${linesText(refusal.lines)}. Move this below it in the YAML.`;
    }
    case 'font-used': {
      return `A font of this theme is used in ${linesText(refusal.lines)}. Choose another one there first.`;
    }
    case 'icon': {
      return 'The PDF takes an icon as a whole from one theme. Reset its other values in this theme together with this one.';
    }
    case 'parent-unknown': {
      return 'This change needs values of a theme this one is based on, which is not loaded or cannot be used. Try again when it is there.';
    }
    case 'other-changes': {
      return 'This file is written in a way in which other settings would change too. Change it in the YAML.';
    }
  }
}

const STYLE_NAMES: Readonly<Record<FaceStyle, string>> = { normal: 'normal', bold: 'bold', italic: 'italic', boldItalic: 'bold italic' };

/** Join names as in a sentence. */
function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/**
 * Say which styles a font has no file for and what is seen in their place.
 *
 * @param replaced - The styles, each with the one used instead.
 * @returns One sentence for the lack, and one for each style that stands in.
 */
export function replacedStylesText(replaced: readonly ReplacedStyle[]): string {
  const stands = [...new Set(replaced.map(({ by }) => by))].map((by) => {
    const styles = replaced.filter((entry) => entry.by === by).map(({ style }) => STYLE_NAMES[style]);
    return `Text in ${listed(styles)} is shown in ${STYLE_NAMES[by]}.`;
  });
  return [`No file for ${listed(replaced.map(({ style }) => STYLE_NAMES[style]))}.`, ...stands].join(' ');
}

/**
 * Say that files of a font are not there.
 *
 * @param files - The files, as the theme names them.
 * @returns What is missing and what that means.
 */
export function fontFilesText(files: readonly string[]): string {
  const [verb, them] = files.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${files.join(', ')} ${verb} not in the project. The PDF cannot be made without ${them}.`;
}

/**
 * Say that the fonts of another theme would not be found once the open one is based on it.
 *
 * @param files - The files, as that theme names them.
 * @returns Which files, why, and what helps.
 */
export function parentFontsText(files: readonly string[]): string {
  const [verb, them] = files.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${files.join(', ')} ${verb} not found from the folder of this theme, where the PDF looks for the fonts of both. It cannot be made without ${them}. Put the two themes and their fonts into one folder.`;
}

/**
 * Say that a theme in another folder cannot use a font of the open one.
 *
 * @param themes - The project paths of the themes that are based on the open one.
 * @returns Which themes, why, and what helps.
 */
export function fontOutOfReachText(themes: readonly string[]): string {
  const [verb, them] = themes.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${themes.join(', ')} ${verb} based on this theme from another folder, and the PDF looks for the files of this font from there. It will not find them. Put this theme and ${them} into one folder.`;
}

const DOCUMENTATION = 'https://docs.asciidoctor.org/pdf-converter/latest/theme/';

/**
 * Where the renderer's documentation describes a setting.
 *
 * @param fact - The setting.
 * @returns The address, or undefined for a setting it does not describe, such as one of an extension.
 */
export function documentationAddress({ documentation }: SettingFact): string | undefined {
  if (documentation === undefined) return undefined;
  const { page, anchor } = documentation;
  return `${DOCUMENTATION}${page.replace(/\.adoc$/, '')}/${anchor === undefined || anchor === '' ? '' : `#${anchor}`}`;
}

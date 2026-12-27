/**
 * @file The sentences members read about what a theme setting accepts.
 *
 * One place for all of them, so that the YAML editor and the controls explain a setting and a wrong value
 * in the same words.
 */
import type { Judgement, NameProblem, SettingFact, SettingFamily, ValueForm } from '@asciidocollab/shared/theme';

type NotAccepted = Extract<Judgement, { state: 'not-accepted' }>;
type FormOf<Kind extends ValueForm['kind']> = Extract<ValueForm, { kind: Kind }>;

/** The most words that are listed one by one. */
const LISTED_WORDS = 12;

const TEXT_FORMS: Readonly<Record<NonNullable<FormOf<'text'>['syntax']>, string>> = {
  asciidoc: 'text, which may have AsciiDoc in it',
  columns: 'the widths of the three parts, such as <40% =20% >40%',
  language: 'the code of a language, such as de',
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

function lengthText({ units }: FormOf<'length'>): string {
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
export function outcomeText({ outcome, uses }: NotAccepted): string {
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
  const accepted = acceptedText(fact);
  return [`“${written}” is not accepted here.`, ...(accepted === undefined ? [] : [`Use ${accepted}.`]), outcomeText(judgement)].join(' ');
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
      return 'It comes from the theme this one is based on. Choose it in the list to change it.';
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

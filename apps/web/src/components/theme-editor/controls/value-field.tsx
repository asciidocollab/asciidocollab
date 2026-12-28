'use client';

import { BUILT_IN_FONTS, parseColour, type JudgementContext, type ThemeFontFamily } from '@asciidocollab/shared/theme';
import { ChoiceList } from '@/components/ui/choice-list';
import { ColourField, type ColourState } from '@/components/ui/colour-field';
import { DraftInput } from '@/components/ui/draft-input';
import { Select, type SelectOption } from '@/components/ui/select';
import { Stepper, StepperInput } from '@/components/ui/stepper';
import { useAdjustment } from '@/hooks/use-adjustment';
import { isHexColour, printColour } from '@/lib/colour/hsv';
import type { ProjectFontChoices } from '@/hooks/use-project-fonts';
import { hasFiles, missingFiles, NOTO_SANS, replacedStyles, STANDARD_TEXT_FONTS, type DeclaredFont, type ProjectFont } from '@/lib/theme-editing/project-fonts';
import { fontFilesText, fontOutOfReachText, replacedStylesText } from '@/lib/theme-editing/setting-text';
import { amountOf, steppedText, usedText, type FieldForm, type ShownValue } from '@/lib/theme-editing/setting-input';
import { cn } from '@/lib/utilities';

/** What controls know about the theme they change. */
export interface ControlTheme extends JudgementContext {
  /** The fonts of the theme, with those of the themes it extends. */
  readonly families: readonly ThemeFontFamily[];
  /** Where the theme is in the project, which is where the files of its fonts are named from. */
  readonly path: string;
  /** The themes in other folders that are based on this one, by project path. Their fonts are looked for from there. */
  readonly basedOnThis: readonly string[];
  /** The fonts among the files of the project, for a theme that is in one. */
  readonly projectFonts?: ProjectFontChoices;
  /** The colours the theme uses already, six hexadecimal digits each. */
  readonly palette: readonly string[];
}

/** What every field of a setting is given. */
export interface FieldBasics {
  /** Its full name for assistive technology. */
  label: string;
  /** The fonts, values and colours of the theme. */
  theme: ControlTheme;
  /** Shows the choices at once, for a popup. */
  inline: boolean;
  /** Why it cannot be changed, if so. */
  disabledReason?: string | null;
  /** Marks a value that the PDF does not accept. */
  invalid: boolean;
  /** The element that says what is wrong. */
  describedBy?: string;
}

interface ValueFieldProperties extends FieldBasics {
  form: FieldForm;
  shown: ShownValue;
  /**
   * Called with what was typed, picked or stepped to.
   *
   * @param text - The value as a member would write it.
   * @param adjustment - The same for all changes of one movement.
   */
  onText: (text: string, adjustment?: symbol) => void;
  /**
   * Called with a font of the theme that was chosen.
   *
   * @param name - Its name, which is a text even when it looks like something else.
   */
  onFont: (name: string) => void;
  /**
   * Called with a font that the theme may not have yet: one of the project, or one that comes with the renderer.
   *
   * @param font - The font to declare and use.
   */
  onProjectFont?: (font: DeclaredFont) => void;
}

const TRANSPARENT = 'transparent';

function colourState({ text, value, calculated }: ShownValue, invalid: boolean): ColourState {
  if (invalid) return { kind: 'not-accepted' };
  const print = printColour(value);
  if (print !== undefined && !calculated) return { kind: 'print', colour: print };
  const colour = parseColour(value) ?? print;
  if (calculated) return colour === undefined || !isHexColour(colour) ? { kind: 'calculated' } : { kind: 'calculated', colour };
  if (colour === TRANSPARENT) return { kind: 'none' };
  if (text === '' || colour === undefined) return { kind: 'unset' };
  return { kind: 'colour', colour };
}

function ColourValue({ form, shown, onText, label, theme, inline, disabledReason, invalid, describedBy }: ValueFieldProperties) {
  const canBeNone = form.kind === 'colour' && form.transparent;
  return (
    <ColourField
      label={label}
      aria-describedby={describedBy}
      state={colourState(shown, invalid)}
      text={shown.text === TRANSPARENT ? 'None' : shown.text}
      swatches={() => theme.palette}
      open={inline}
      disabledReason={disabledReason}
      onPick={onText}
      onText={onText}
      onNone={canBeNone ? () => onText(TRANSPARENT) : undefined}
    />
  );
}

/** A size or a number, with buttons that make it smaller and larger. */
function AmountValue({ form, shown, onText, label, disabledReason, invalid, describedBy }: ValueFieldProperties) {
  const { pending, movement, adjust, end } = useAdjustment(onText);
  const text = pending ?? shown.text;
  const amount = amountOf(text);
  const step = (by: number, from = text): boolean => {
    const next = steppedText(from, by, form);
    if (next === undefined) return false;
    // Less than 0 is 0 again, which must not become a value of this theme when nobody typed it.
    const was = text === '' && from !== '' ? undefined : amount;
    const { number, unit } = amountOf(next) ?? {};
    if (number !== was?.number || unit !== was?.unit) adjust(next);
    return true;
  };
  const commit = (typed: string) => {
    // A key that steps can still be down. Its step comes first, and what was typed over it replaces it.
    end();
    onText(typed, movement);
  };
  const reason = disabledReason ?? (amount === undefined ? 'Type a number first' : undefined);
  return (
    <span className="flex items-center gap-1.5">
      <Stepper
        size="toolbar"
        decrease={{ label: `Less: ${label}`, tooltip: 'Less', onStep: () => step(-1), onStepEnd: end, disabledReason: reason ?? (amount?.number === 0 && 'Already 0') }}
        increase={{ label: `More: ${label}`, tooltip: 'More', onStep: () => step(1), onStepEnd: end, disabledReason: reason }}
      >
        <StepperInput
          size="toolbar"
          label={label}
          aria-describedby={describedBy}
          value={text}
          number={text === '' ? undefined : amount?.number}
          placeholder="Not set"
          invalid={invalid}
          disabledReason={disabledReason}
          onStep={step}
          onStepEnd={end}
          onCommit={commit}
        />
      </Stepper>
      {form.kind === 'length' && text !== '' && amount?.unit === '' && <span className="text-xs text-muted-foreground">pt</span>}
    </span>
  );
}

/** Text, and everything that has no control of its own. */
function TextValue({ form, shown, onText, label, disabledReason, invalid, describedBy }: ValueFieldProperties) {
  const result = shown.calculated ? usedText(shown.value) : '';
  const hasLines = shown.text.trimEnd().includes('\n');
  return (
    <span className="flex min-w-0 items-center gap-2">
      <DraftInput
        aria-label={shown.calculated ? `${label}, calculated` : label}
        aria-describedby={describedBy}
        // A field has one line and would join them into one word.
        value={hasLines ? shown.text.replaceAll('\n', ' ') : shown.text}
        placeholder="Not set"
        invalid={invalid}
        disabledReason={disabledReason ?? (hasLines ? 'This text has several lines. Change it in the YAML' : undefined)}
        keepsSpaces={form.kind === 'text'}
        onCommit={onText}
        className="w-full flex-1 font-mono text-xs"
      />
      {result !== '' && result !== shown.text && <span className="shrink-0 text-sm tabular-nums text-muted-foreground">= {result}</span>}
    </span>
  );
}

interface OptionsFieldProperties extends FieldBasics {
  options: readonly SelectOption[];
  /** The option that is chosen, or `undefined` when the value is none of them. */
  chosen: string | undefined;
  /** What the file says instead of an option. */
  text: string;
  /**
   * Called with the option that was picked.
   *
   * @param value - Its `value`.
   */
  onChoose: (value: string) => void;
}

/**
 * A choice of words or fonts, closed in a row and as a whole list in a popup.
 *
 * @param props - The options, and the one that is chosen.
 * @returns A drop-down, or the list itself.
 */
export function OptionsField({ options, chosen, text, onChoose, label, inline, disabledReason, invalid, describedBy }: OptionsFieldProperties) {
  if (inline) return <ChoiceList label={label} options={options} value={chosen ?? ''} onChange={onChoose} disabledReason={disabledReason} />;
  return (
    <span className={cn('block rounded-md', invalid && 'ring-1 ring-[hsl(var(--warning))]')}>
      <Select
        size="toolbar"
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={text === '' ? 'Not set' : text}
        options={options}
        value={chosen ?? ''}
        onChange={onChoose}
        disabledReason={disabledReason}
      />
    </span>
  );
}

/** Tells a font of the project from one of the theme in the list. No font name has a `/` in it. */
const PROJECT = 'project/';
const LOOKING = 'project/ looking';
const UNUSABLE = 'project/ unusable/';
/** Tells a font of the renderer that the theme has to declare from one it has. */
const UNDECLARED = 'renderer/';
const THEME_GROUP = 'Fonts of this theme';
const BUILT_IN_GROUP = 'Built-in fonts';
const STANDARD_FONT_NOTE = 'For Western European text. The PDF shows other letters as “¬”.';
const PROJECT_GROUP = 'Fonts in this project';

/** What is said below a font of the project: which copy it is, and the styles it lacks. */
function fontNote({ source, replaced }: ProjectFont): string {
  return [...(source === undefined ? [] : [`From ${source}.`]), ...(replaced.length === 0 ? [] : [replacedStylesText(replaced)])].join(' ');
}

function projectOptions({ families, projectFonts }: ControlTheme): SelectOption[] {
  if (projectFonts === undefined) return [];
  if (projectFonts.isLoading) return [{ value: LOOKING, label: 'Looking for fonts…', group: PROJECT_GROUP, unavailable: 'one moment' }];
  if (projectFonts.isListMissing) return [{ value: LOOKING, label: 'The files of this project', group: PROJECT_GROUP, unavailable: 'could not be loaded' }];
  const found = projectFonts.fonts.filter((font) => !families.some((family) => hasFiles(family, font)));
  return [
    // Each is declared in the theme as it is chosen, and would stay there when the next one is.
    ...found.map((font) => ({ value: PROJECT + font.name, label: font.name, group: PROJECT_GROUP, description: fontNote(font) || undefined, onlyFromList: true })),
    ...projectFonts.unusable.map((path) => ({ value: `${UNUSABLE}${path}`, label: path, group: PROJECT_GROUP, unavailable: 'cannot be used in a PDF' })),
    ...projectFonts.unread.map((path) => ({ value: `${UNUSABLE}${path}`, label: path, group: PROJECT_GROUP, unavailable: 'could not be loaded' })),
  ];
}

/** The fonts for text that need no file of the project, without those the theme has. */
function builtInOptions(families: readonly ThemeFontFamily[], canDeclare: boolean): SelectOption[] {
  return [
    ...(canDeclare && !families.some((family) => hasFiles(family, NOTO_SANS)) ? [{ value: UNDECLARED + NOTO_SANS.name, label: NOTO_SANS.name, group: BUILT_IN_GROUP, onlyFromList: true }] : []),
    ...STANDARD_TEXT_FONTS.filter((name) => !families.some((family) => family.name === name)).map((name) => ({ value: name, label: name, group: BUILT_IN_GROUP, description: STANDARD_FONT_NOTE })),
  ];
}

function FontValue({ shown, onFont, onProjectFont, form: _form, ...basics }: ValueFieldProperties) {
  const { families, path, projectFonts, basedOnThis } = basics.theme;
  const files = projectFonts?.files;
  const missing = (family: ThemeFontFamily) => (files === undefined ? [] : missingFiles(family, path, files));
  const others = [...builtInOptions(families, onProjectFont !== undefined), ...(onProjectFont === undefined ? [] : projectOptions(basics.theme))];
  const current = families.find(({ name }) => name === shown.text);
  const lacking = current === undefined ? [] : missing(current);
  const isKnown = current !== undefined && lacking.length === 0;
  const replaced = isKnown ? replacedStyles(current) : [];
  const outOfReach = isKnown && files !== undefined ? basedOnThis.filter((other) => missingFiles(current, other, files).length > 0) : [];
  return (
    <div className="min-w-0 space-y-2" onFocus={projectFonts?.load} onPointerEnter={projectFonts?.load}>
      <OptionsField
        {...basics}
        options={[...families.map((family) => ({ value: family.name, label: family.name, group: THEME_GROUP, ...(missing(family).length > 0 ? { unavailable: 'file missing' } : {}) })), ...others]}
        chosen={isKnown || (current === undefined && STANDARD_TEXT_FONTS.includes(shown.text)) ? shown.text : undefined}
        text={isKnown || BUILT_IN_FONTS.has(shown.text) || shown.text === '' ? shown.text : `${shown.text} (not available)`}
        onChoose={(value) => {
          const font = value === UNDECLARED + NOTO_SANS.name ? NOTO_SANS : projectFonts?.fonts.find(({ name }) => value === PROJECT + name);
          if (font === undefined) onFont(value);
          else onProjectFont?.(font);
        }}
      />
      {lacking.length > 0 && <p className="text-xs text-[hsl(var(--warning))]">{fontFilesText(lacking)}</p>}
      {outOfReach.length > 0 && <p className="text-xs text-[hsl(var(--warning))]">{fontOutOfReachText(outOfReach)}</p>}
      {replaced.length > 0 && <p className="text-xs text-muted-foreground">{replacedStylesText(replaced)}</p>}
    </div>
  );
}

/**
 * The field for one value that is not a choice of words.
 *
 * @param props - How the value is written, what it is now, and what to call.
 * @returns The field for that kind of value.
 */
export function ValueField(properties: ValueFieldProperties): React.JSX.Element {
  const { form, shown } = properties;
  if (form.kind === 'colour') return <ColourValue {...properties} />;
  // A calculation is a text of its own. Typing a plain value in its place ends it.
  if (shown.calculated) return <TextValue {...properties} />;
  if (form.kind === 'font') return <FontValue {...properties} />;
  if (form.kind === 'length' || form.kind === 'number') return <AmountValue {...properties} />;
  return <TextValue {...properties} />;
}

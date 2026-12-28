'use client';

import { memo, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { EffectiveSetting, ValueForm } from '@asciidocollab/shared/theme';
import type { ThemeChangeResult } from '@/lib/theme-editing/apply-theme-edit';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { chosenOption, factOfPart, inputProblem, inputShape, seenText, shownParts, shownValue, textOf, typedValue, wrongParts, type FieldForm } from '@/lib/theme-editing/setting-input';
import { notAcceptedText, refusalText, settingName } from '@/lib/theme-editing/setting-text';
import type { ThemeValue } from '@/lib/theme-editing/theme-value-text';
import { cn } from '@/lib/utilities';
import { NamedPartsField, SidesField } from './parts-field';
import { OptionsField, ValueField, type ControlTheme, type FieldBasics } from './value-field';

/** What the control of a setting needs. */
export interface SettingControlProperties {
  /** The dotted name, with the name of its role or admonition in it. */
  settingKey: string;
  /** What is known about it in this theme. */
  setting: EffectiveSetting;
  /** The fonts, values and colours of the theme. */
  theme: ControlTheme;
  /**
   * Changes the file.
   *
   * @param edit - What to change.
   * @param adjustment - The same for all changes of one movement, which are undone together.
   * @returns Whether it is done.
   */
  onEdit: (edit: ThemeEdit, adjustment?: symbol) => ThemeChangeResult;
  /** Why nothing can be changed, if so. */
  disabledReason?: string | null;
  /** Shows the choices at once, for a popup. */
  inline?: boolean;
}

/** An edit that sets a value, and is not made over a newer one. */
type ValueEdit = Extract<ThemeEdit, { seen?: unknown }>;

/** What an edit sets, in the words of the file. */
const enteredIn = (change: ValueEdit): string => textOf(change.kind === 'use-project-font' ? change.font.name : change.value);

/** Stands in a list of words for what is typed instead. No word of the renderer has a space in front. */
const OTHER = ' other';
const OTHER_LABELS: Readonly<Partial<Record<FieldForm['kind'], string>>> = {
  length: 'A size…',
  number: 'A number…',
  pair: 'Own values…',
};

/**
 * The control for a setting, suited to the kind of value it takes.
 *
 * It shows what the file says, right or wrong, and never corrects it. What the PDF would not accept is
 * refused with the reason and leaves the file as it is.
 *
 * @param props - The setting and what changes the file.
 * @returns The control, and under it what is wrong with the value or with what was typed.
 */
export const SettingControl = memo(function SettingControl({ settingKey, setting, theme, onEdit, disabledReason, inline = false }: SettingControlProperties): React.JSX.Element {
  const { fact, judgement } = setting;
  const messageId = useId();
  const shown = shownValue(setting);
  const [problem, setProblem] = useState<{ readonly text: string; readonly at: string }>();
  const [wantsOther, setWantsOther] = useState(false);
  // A change from elsewhere answers the question, whatever was typed before it.
  const refused = problem?.at === shown.text ? problem.text : undefined;
  const wrong = judgement?.state === 'not-accepted' ? notAcceptedText(fact, shown.text, judgement) : undefined;
  const message = refused ?? wrong;

  // What was typed can be set later, by the function of the moment at which the typing began.
  const latest = useRef({ onEdit, text: shown.text });
  latest.current = { onEdit, text: shown.text };
  const [overtaken, setOvertaken] = useState<ValueEdit>();
  const valueNow = seenText(setting, overtaken?.kind === 'set-part' ? overtaken.part : undefined);
  // It stays while the newer value changes further, as when a colleague types it, and is answered when both are the same.
  const question = overtaken !== undefined && enteredIn(overtaken) !== valueNow ? overtaken : undefined;

  const say = (text: string | undefined) => setProblem(text === undefined ? undefined : { text, at: latest.current.text });
  const moved = useRef<{ readonly by: symbol | undefined; readonly text: string }>(undefined);
  const apply = (change: ThemeEdit, adjustment?: symbol) => {
    let result = latest.current.onEdit(change, adjustment);
    // A movement that goes on after a pause can be ahead of what is shown. It may replace what it wrote itself.
    const isOwn = 'refused' in result && result.refused.reason === 'changed' && adjustment !== undefined && moved.current?.by === adjustment && result.refused.text === moved.current.text;
    if (isOwn && 'seen' in change) result = latest.current.onEdit({ ...change, seen: undefined }, adjustment);
    if (!('refused' in result) && 'seen' in change) moved.current = { by: adjustment, text: enteredIn(change) };
    const isOvertaken = 'refused' in result && result.refused.reason === 'changed' && 'seen' in change;
    setOvertaken(isOvertaken ? change : undefined);
    say(isOvertaken ? undefined : ('refused' in result ? refusalText(result.refused, settingKey.startsWith('admonition') ? 'admonition' : 'role') : undefined));
  };
  const edit = (change: ThemeEdit, value: ThemeValue, adjustment?: symbol, judgedAs = fact) => {
    const wrongInput = inputProblem(judgedAs, value, theme);
    if (wrongInput === undefined) apply(change, adjustment);
    else say(wrongInput);
  };
  const setValue = (value: ThemeValue, adjustment?: symbol) => edit({ kind: 'set-value', key: settingKey, value, seen: { text: seenText(setting) } }, value, adjustment);

  const basics: FieldBasics = {
    label: settingName(setting),
    theme,
    inline,
    disabledReason,
    invalid: wrong !== undefined,
    ...(message === undefined ? {} : { describedBy: messageId }),
  };
  const { options, field } = inputShape(settingKey, fact.forms);
  const chosen = chosenOption(fact.forms, options, shown.text);

  const fieldFor = (form: FieldForm): React.JSX.Element => {
    if (settingKey === 'font.catalog') return <FontNames names={theme.families.map(({ name }) => name)} />;
    if (form.kind === 'map') return <p className="text-sm text-muted-foreground">This has values under names of its own. Change it in the YAML.</p>;
    if (form.kind === 'sides') {
      const sides = shownParts(setting);
      return (
        <SidesField
          {...basics}
          settingKey={settingKey}
          form={form}
          shown={sides}
          wrong={wrong === undefined ? [] : wrongParts(fact, sides.map(() => form.of), sides)}
          onAll={setValue}
          onSide={(part, value, adjustment) => edit({ kind: 'set-part', key: settingKey, part, value, seen: { text: seenText(setting, part) } }, value, adjustment, factOfPart(fact, form.of))}
        />
      );
    }
    const named = namedParts(form);
    if (named !== undefined) {
      const parts = shownParts(setting);
      return <NamedPartsField {...basics} {...named} settingKey={settingKey} shown={parts} wrong={wrong === undefined ? [] : wrongParts(fact, named.forms, parts)} current={shown.text} onList={setValue} />;
    }
    return (
      <ValueField
        {...basics}
        form={form}
        // The field beside a list of words is for everything else.
        shown={chosen === undefined ? shown : { text: '', value: undefined, calculated: false }}
        onText={(text, adjustment) => {
          // A role can take a value away. Elsewhere the sign is no value to choose, and is refused like any wrong one.
          const value = text.trim() === '~' && fact.key.startsWith('role.') ? null : typedValue(fact.forms, text);
          if (value !== undefined) setValue(value, adjustment);
        }}
        onFont={setValue}
        onProjectFont={(font) => apply({ kind: 'use-project-font', key: settingKey, font, seen: { text: seenText(setting) } })}
      />
    );
  };

  const words = options.length > 0 && !(shown.calculated && field === undefined);
  // A wrong word says nothing in the fields of a list. The message quotes it.
  const isLost = wrong !== undefined && field?.kind === 'pair' && !Array.isArray(shown.value);
  const isOther = chosen === undefined && shown.text !== '' && !isLost;
  // The wish is met. When the value becomes a word again, that is what the list says.
  if (wantsOther && isOther) setWantsOther(false);
  const showsOther = field !== undefined && (wantsOther || !words || isOther);
  return (
    <div className={cn('min-w-0 space-y-2', setting.state !== 'defined' && 'text-muted-foreground')}>
      {words && (
        <OptionsField
          {...basics}
          options={field === undefined ? options : [...options, { value: OTHER, label: OTHER_LABELS[field.kind] ?? 'Own text…' }]}
          chosen={showsOther && wrong === undefined ? OTHER : chosen}
          text={shown.text}
          onChoose={(value) => {
            setWantsOther(value === OTHER);
            const option = options.find((candidate) => candidate.value === value);
            if (option !== undefined) setValue(option.written);
          }}
        />
      )}
      {showsOther && fieldFor(field)}
      {field === undefined && !words && fieldFor({ kind: 'unknown' })}
      {message !== undefined && (
        <p id={messageId} role={refused === undefined ? undefined : 'alert'} className="text-xs text-[hsl(var(--warning))]">
          {message}
        </p>
      )}
      {question !== undefined && <Overtaken by={valueNow} change={question} onKeep={() => setOvertaken(undefined)} onUse={() => apply({ ...question, seen: undefined })} />}
    </div>
  );
});

/** The fonts of a theme. One gets into the list by being chosen, so there is nothing to type here. */
function FontNames({ names }: { names: readonly string[] }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words">{names.length === 0 ? 'No fonts yet' : names.join(', ')}</p>
      <p className="text-xs text-muted-foreground">To add a font of the project, choose it in any setting for a font. To take one out, change this in the YAML.</p>
    </div>
  );
}

interface OvertakenProperties {
  /** The value that came between, or nothing when the setting was reset. */
  by: string | undefined;
  /** What the member entered. */
  change: ValueEdit;
  onKeep: () => void;
  onUse: () => void;
}

/** Asks which value counts, when one came into the file while the member entered another. */
function Overtaken({ by, change, onKeep, onUse }: OvertakenProperties) {
  const entered = enteredIn(change);
  return (
    <div role="alert" className="space-y-1 text-xs text-[hsl(var(--warning))]">
      <p className="break-words">{`This ${by === undefined ? 'was reset' : `changed to ${by}`} while you entered ${entered}.`}</p>
      <div className="flex flex-wrap gap-1">
        <Button size="compact" variant="outline" onClick={onUse}>
          <span className="max-w-40 truncate">Use {entered}</span>
        </Button>
        <Button size="compact" variant="ghost" onClick={onKeep}>
          <span className="max-w-40 truncate">{by === undefined ? 'Keep it reset' : `Keep ${by}`}</span>
        </Button>
      </div>
    </div>
  );
}

/** The parts of a value that is a list with a name for each place. */
function namedParts(form: FieldForm): { readonly names: readonly string[]; readonly forms: readonly ValueForm[] } | undefined {
  if (form.kind === 'pair') return { names: form.names, forms: form.of };
  return form.kind === 'list' && form.names !== undefined ? { names: form.names, forms: form.names.map(() => form.of) } : undefined;
}

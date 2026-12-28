'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { judgeName, type EffectiveSetting, type SettingGroup as Group } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchSelect, type SearchSelectOption } from '@/components/ui/search-select';
import type { ThemeChangeRefusal } from '@/lib/theme-editing/apply-theme-edit';
import { parentsText } from '@/lib/theme-editing/parent-themes';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { isChanged, type NamedSetting } from '@/lib/theme-editing/setting-lists';
import { nameIn, settingsOfName, themeNames, type NameFamily, type ThemeNames } from '@/lib/theme-editing/setting-names';
import { isWritten, type Settings } from '@/lib/theme-editing/setting-origin';
import { nameProblemText, refusalText } from '@/lib/theme-editing/setting-text';
import { screenColour } from '@/lib/theme-editing/theme-palette';
import type { DesignTheme } from './design-theme';
import { Note } from './note';
import { MoreSettings, SettingRows } from './setting-rows';
import type { DesignState } from './use-design-state';

/** What the name field is open for: another name for one that there is, or else a new one. */
export interface Naming {
  /** The name to change. */
  readonly rename?: string;
}

interface FamilySettingsProperties {
  family: NameFamily;
  group: Group;
  design: DesignTheme;
  state: DesignState;
  /** Whether the common settings are listed, and not only what the theme changes. */
  showsAll: boolean;
  naming: Naming | undefined;
  /**
   * Called to open the name field or to close it.
   *
   * @param naming - What it is to be open for, if anything.
   */
  onNaming: (naming: Naming | undefined) => void;
}

/** What differs between roles and kinds of admonitions in words. */
const WORDS: Readonly<Record<NameFamily, { readonly noun: string; readonly label: string; readonly search: string; readonly none: string; readonly renamed: string }>> = {
  role: {
    noun: 'role',
    label: 'Role',
    search: 'Search roles',
    none: 'No theme has a role yet.',
    renamed: 'Documents and themes based on this one keep the old name. Their text loses this look until somebody writes the new name there.',
  },
  admonition: {
    noun: 'kind of admonition',
    label: 'Kind',
    search: 'Search kinds',
    none: '',
    renamed: 'Documents and themes based on this one keep the old name. Their admonitions lose this look until somebody writes the new name there.',
  },
};

/** How an author uses a name. */
function UseNote({ family, name }: { family: NameFamily; name: string }) {
  if (family === 'admonition') return <Note>Documents need an extension that adds this kind of admonition.</Note>;
  return (
    <Note>
      Authors write <code>{`[.${name}]#text#`}</code> to use it.
    </Note>
  );
}

/** A small picture of what a name does to text, on the colour of the theme's page. */
function NameLook({ family, name, settings }: { family: NameFamily; name: string; settings: Settings }) {
  const valueOf = (setting: string): unknown => settings.get(`${family === 'role' ? 'role' : 'admonition.label'}.${name}.${setting}`)?.value;
  const textOf = (setting: string): string => String(valueOf(setting) ?? '');
  const icon = family === 'admonition' ? settings.get(`admonition.icon.${name}.stroke-color`)?.value : undefined;
  const [style, line, letters] = [textOf('font-style'), textOf('text-decoration'), textOf('text-transform')];
  return (
    <span
      className="rounded border bg-white px-1.5 text-xs text-black"
      style={{
        color: screenColour(valueOf('font-color') ?? icon ?? settings.get('base.font-color')?.value),
        backgroundColor: screenColour(valueOf('background-color')) ?? screenColour(settings.get('page.background-color')?.value),
        fontWeight: style.includes('bold') ? 'bold' : undefined,
        fontStyle: style.includes('italic') ? 'italic' : undefined,
        textDecorationLine: line === 'underline' || line === 'line-through' ? line : undefined,
        textTransform: letters === 'uppercase' || letters === 'lowercase' || letters === 'capitalize' ? letters : undefined,
      }}
    >
      Sample
    </span>
  );
}

interface NameFormProperties {
  family: NameFamily;
  names: ThemeNames;
  naming: Naming;
  disabledReason: string | null;
  /**
   * Takes the name.
   *
   * @param name - One that can be used.
   * @returns Why the file was not changed, if it was not.
   */
  onDone: (name: string) => ThemeChangeRefusal | undefined;
  onCancel: () => void;
}

/** Asks for a name, and says while it is typed whether it can be used. */
function NameForm({ family, names, naming: { rename }, disabledReason, onDone, onCancel }: NameFormProperties) {
  const [draft, setDraft] = useState(rename ?? '');
  const [refused, setRefused] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const name = draft.trim();
  const { noun, renamed } = WORDS[family];
  const label = rename === undefined ? `Name of the new ${noun}` : `New name for ${rename}`;
  const problem = name === '' || name === rename ? undefined : judgeName(family, name, { theme: names.own.filter((own) => own !== rename), parents: [...names.inherited, ...names.usual] });
  const isGone = rename !== undefined && !names.own.includes(rename);
  const wrong = isGone ? `This theme does not have ${rename} any more.` : problem && nameProblemText(family, problem);
  return (
    <form
      aria-label={label}
      className="mx-3 my-1.5 space-y-1.5 rounded-md border bg-muted/40 p-2.5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (name === rename) onCancel();
        else if (name !== '' && wrong === undefined && disabledReason === null) {
          const refusal = onDone(name);
          setRefused(refusal && refusalText(refusal, family));
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onCancel();
      }}
    >
      <div className="font-medium">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={field}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setRefused(undefined);
          }}
          aria-label={label}
          aria-invalid={wrong !== undefined}
          spellCheck={false}
          autoComplete="off"
          className="h-8 w-auto min-w-32 flex-1 px-2 py-0"
        />
        <span className="flex gap-2">
          <Button size="toolbar" type="submit" disabledReason={disabledReason ?? (name === '' ? 'Type a name first' : wrong)}>
            {rename === undefined ? 'Add' : 'Rename'}
          </Button>
          <Button size="toolbar" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </span>
      </div>
      {wrong !== undefined && <Note tone="warning">{wrong}</Note>}
      {refused !== undefined && (
        <Note tone="warning" role="alert">
          {refused}
        </Note>
      )}
      {wrong === undefined && refused === undefined && (rename === undefined ? <UseNote family={family} name={name === '' ? 'name' : name} /> : <Note>{renamed}</Note>)}
    </form>
  );
}

/** Every name that can be chosen, each once, under where it comes from. */
function nameOptions(family: NameFamily, names: ThemeNames, missing: readonly string[], settings: Settings, parents: string): readonly SearchSelectOption[] {
  const options = (from: readonly string[], group: string): readonly SearchSelectOption[] =>
    from.map((name) => {
      const problem = judgeName(family, name);
      return { value: name, label: name, group, description: problem && nameProblemText(family, problem), sample: <NameLook family={family} name={name} settings={settings} /> };
    });
  return [
    ...options(missing, 'Not in the file'),
    ...options(names.own, 'In this theme'),
    ...options(names.inherited, `From ${parents}`),
    ...options(names.usual, 'In every document'),
  ];
}

/** The name of the setting that the member is at, if it has one. */
function heldName({ held }: DesignState, family: NameFamily, settings: ReadonlyMap<string, EffectiveSetting>, facts: DesignTheme['facts'], names: readonly string[]): string | undefined {
  if (held === undefined) return undefined;
  return names.find((name) => [...held.keys].some((key) => settingsOfName(settings, facts, family, name).has(key)));
}

/**
 * The roles or the kinds of admonitions, of which a theme can have any number: one of them with its
 * settings, chosen from a list with a search field.
 *
 * @param props - Which of the two, the theme and what the member has chosen.
 * @returns The choice, what can be done with the name as a whole, and its settings.
 */
export function FamilySettings({ family, group, design, state, showsAll, naming, onNaming }: FamilySettingsProperties): React.JSX.Element {
  const { settings, facts, source, onEdit, disabledReason, onShowInYaml, announce } = design;
  const { noun, label, search, none } = WORDS[family];
  const parents = parentsText(source);
  const names = useMemo(() => themeNames(source, settings, family), [source, settings, family]);
  const listed = [...names.own, ...names.inherited, ...names.usual];
  const added = state.added[family];

  // What a colleague adds or removes does not take away the one that the member is at.
  const lastShown = useRef<string>(undefined);
  const held = heldName(state, family, settings, facts, lastShown.current === undefined ? [] : [lastShown.current]);
  const isThere = (name: string) => listed.includes(name) || name === added || name === held;
  const isChangedHere = (name: string) => [...settings].some(([key, setting]) => setting.family === name && isChanged({ key, setting }) && settingsOfName(settings, facts, family, name).has(key));
  const picked = state.names[family]?.find((name) => isThere(name));
  const shown = picked ?? held ?? names.own.find((name) => isChangedHere(name)) ?? listed.at(0);
  lastShown.current = shown;
  const missing = [...new Set([added, shown])].filter((name) => name !== undefined && !listed.includes(name)).join('\n');
  const options = useMemo(() => nameOptions(family, names, missing === '' ? [] : missing.split('\n'), settings, parents), [family, names, missing, settings, parents]);

  const ofName = useMemo(() => (shown === undefined ? new Map<string, EffectiveSetting>() : settingsOfName(settings, facts, family, shown)), [settings, facts, family, shown]);
  const itsDesign = useMemo<DesignTheme>(() => ({ ...design, settings: new Map([...settings, ...ofName]) }), [design, settings, ofName]);
  const entries: readonly NamedSetting[] = [...ofName].map(([key, setting]) => ({ key, setting }));
  // Somebody who has chosen a name wants to do something with it, and sees more than what is set.
  const showsCommon = showsAll || picked !== undefined || !entries.some((entry) => isChanged(entry));
  const isFirst = (entry: NamedSetting) => {
    if (state.held?.keys.has(entry.key)) return !state.held.inMore;
    return showsCommon ? entry.setting.fact.common || isWritten(entry.setting) : isChanged(entry);
  };

  const root = useRef<HTMLDivElement>(null);
  const focusPicker = () => (root.current?.querySelector('button') ?? root.current?.closest('section')?.querySelector<HTMLElement>('[data-add-name]'))?.focus();
  const wasNaming = useRef(false);
  useEffect(() => {
    if (wasNaming.current && naming === undefined) focusPicker();
    wasNaming.current = naming !== undefined;
  }, [naming]);

  // It is about the file as it was then.
  const [refusal, setRefusal] = useState<{ readonly text: string; readonly about: unknown }>();
  const change = (edit: ThemeEdit, message: string): ThemeChangeRefusal | undefined => {
    const result = onEdit(edit);
    if ('refused' in result) return result.refused;
    announce(message);
    return undefined;
  };
  const pick = (...next: readonly string[]) => {
    setRefusal(undefined);
    state.choose((now) => ({ names: { ...now.names, [family]: next }, held: undefined }));
  };
  const finish = (name: string): ThemeChangeRefusal | undefined => {
    const rename = naming?.rename;
    if (rename === undefined) {
      state.choose((now) => ({ added: { ...now.added, [family]: name } }));
    } else {
      const refused = change({ kind: 'rename-name', family, name: rename, to: name }, `${rename} is now ${name}. Undo brings the old name back.`);
      if (refused !== undefined) return refused;
      state.choose(({ added: now }) => ({ added: { ...now, [family]: now[family] === rename ? undefined : now[family] } }));
    }
    pick(...(rename === undefined ? [name] : [name, rename]));
    onNaming(undefined);
    return undefined;
  };
  if (naming !== undefined) {
    return (
      <div ref={root}>
        <NameForm key={naming.rename ?? ''} family={family} names={names} naming={naming} disabledReason={disabledReason} onDone={finish} onCancel={() => onNaming(undefined)} />
      </div>
    );
  }
  if (shown === undefined) {
    return (
      <div ref={root} className="px-3 py-2 text-sm text-muted-foreground">
        {none}
      </div>
    );
  }

  const isOwn = names.own.includes(shown);
  const isKept = names.kept.includes(shown);
  const isUsual = names.usual.includes(shown) || (family === 'admonition' && isKept && !entries.some(({ setting }) => setting.inherited?.origin !== undefined && 'theme' in setting.inherited.origin));
  const remove = () => {
    const outcome = isKept ? `${shown} is as without this theme` : `${shown} is removed`;
    const refused = change({ kind: 'remove-name', family, name: shown }, `${outcome}. Undo brings it back.`);
    if (refused !== undefined) {
      setRefusal({ text: refusalText(refused, family), about: source });
      return;
    }
    state.choose((now) => ({ names: { ...now.names, [family]: [shown] }, added: { ...now.added, [family]: undefined }, held: undefined }));
    focusPicker();
  };
  const origin = isUsual ? 'Every document has this kind' : `This ${noun} comes from ${parents}`;
  const notThere = !isOwn && !names.inherited.includes(shown) && !isUsual ? 'It is not in the file yet' : undefined;
  const cannotRename = disabledReason ?? notThere ?? (isOwn && !isKept ? null : `${origin}${isUsual ? ' under this name' : ', which gives it its name'}`);
  const cannotRemove = disabledReason ?? notThere ?? (isOwn ? null : `${origin}, and this theme changes nothing of it`);
  const problem = judgeName(family, shown);
  const unused = source.repeated.filter((place) => !('value' in place) && nameIn({ ...place, text: '' }, family)?.name === shown);
  const rows = { all: entries, design: itsDesign, state };
  return (
    <div ref={root}>
      <div className="px-3 pb-1.5 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="min-w-40 flex-1">
            <SearchSelect label={label} searchLabel={search} options={options} value={shown} onChange={(name) => pick(name)} />
          </div>
          <span className="flex gap-1.5">
            <Button size="compact" variant="outline" aria-label={`Rename ${shown}`} disabledReason={cannotRename} onClick={() => onNaming({ rename: shown })}>
              Rename
            </Button>
            {/* A second press of a double one would be on the next name. */}
            <Button size="compact" variant="outline" aria-label={`${isKept ? 'Reset' : 'Remove'} ${shown}`} disabledReason={cannotRemove} onClick={({ detail }) => detail < 2 && remove()}>
              {isKept ? 'Reset' : 'Remove'}
            </Button>
          </span>
        </div>
        {refusal?.about === source && (
          <Note tone="warning" role="alert">
            {refusal.text}
          </Note>
        )}
        {problem !== undefined && <Note tone="warning">{`The PDF ignores this ${noun}. ${nameProblemText(family, problem)}`}</Note>}
        {problem === undefined && !isUsual && <UseNote family={family} name={shown} />}
        {unused.map(({ line }) => (
          <Note key={line} tone="warning">
            {`Line ${line} begins another block for this ${noun}, which the PDF does not use.`}
            <Button size="compact" variant="ghost" onClick={() => onShowInYaml(line)}>
              Show line {line}
            </Button>
          </Note>
        ))}
      </div>
      <SettingRows entries={entries.filter((entry) => isFirst(entry))} {...rows} />
      <MoreSettings entries={entries.filter((entry) => !isFirst(entry))} group={group} {...rows} />
    </div>
  );
}

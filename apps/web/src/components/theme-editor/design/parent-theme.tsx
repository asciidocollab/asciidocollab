'use client';

import { useMemo, useState } from 'react';
import { Layers } from 'lucide-react';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { AppDialog } from '@/components/ui/app-dialog';
import { Button } from '@/components/ui/button';
import { Select, type SelectOption } from '@/components/ui/select';
import { previewThemeChange, type ThemeChangePreview } from '@/lib/theme-editing/parent-change';
import { DEFAULT_PARENT, chainProblem, circularParent, isDropped, parentLabel, parentOptions, unloadedParent, type ParentOption } from '@/lib/theme-editing/parent-themes';
import { pathNamedInTheme } from '@/lib/pdf/theme-path';
import { missingFiles } from '@/lib/theme-editing/project-fonts';
import { fontFilesText, parentFontsText, refusalText } from '@/lib/theme-editing/setting-text';
import type { SettingControlProperties } from '../controls/setting-control';
import type { EffectiveTheme } from '../use-effective-theme';
import { useRefusal } from '../use-refusal';
import { ChangedValues, changeCountText } from './changed-values';
import { Note } from './note';

/** The themes to choose from, those of the project apart. */
function selectOptions(options: readonly ParentOption[]): SelectOption[] {
  const hasOwn = options.some(({ path }) => path !== undefined);
  return options.map(({ value, label, description, path }) => ({
    value,
    label,
    ...(description === undefined ? {} : { description }),
    ...(hasOwn ? { group: path === undefined ? 'Supplied with the PDF engine' : 'In this project' } : {}),
  }));
}

function useParentOptions({ files, chain, source, theme }: EffectiveTheme): readonly SelectOption[] {
  return useMemo(() => selectOptions(parentOptions(theme.path, files, chain, source.parents)), [theme.path, files, chain, source.parents]);
}

/** What the closed box says when the parent is none that can be chosen. */
function parentsLabel(parents: readonly string[]): string {
  return parents.length === 0 ? 'No other theme' : parents.map((name) => parentLabel(name)).join(', then ');
}

interface BasedOnProperties {
  effective: EffectiveTheme;
  /** Why nothing can be changed, or null. */
  disabledReason: string | null;
  /** Whether the theme sets anything. */
  changesNothing: boolean;
  /**
   * Called with another theme to base this one on. Nothing is changed yet.
   *
   * @param parent - What the file would get in `extends`.
   */
  onPropose: (parent: string) => void;
}

/** Which theme this one is based on, with what is wrong with it or worth knowing about it. */
export function BasedOn({ effective, disabledReason, changesNothing, onPropose }: BasedOnProperties): React.JSX.Element {
  const { chain, source, projectPaths } = effective;
  const { parents } = source;
  const parentChoices = useParentOptions(effective);
  // A choice here opens a dialog, so a key on the closed box opens the list instead of making one.
  const options = useMemo(() => parentChoices.map((option) => ({ ...option, onlyFromList: true })), [parentChoices]);
  const unloaded = unloadedParent(chain, projectPaths);
  const problem = useMemo(() => (unloaded === undefined ? chainProblem(chain) : undefined), [chain, unloaded]);
  const circular = circularParent(chain);
  const only = parents.length === 1 && options.some(({ value }) => value === parents[0]) ? parents[0] : undefined;
  return (
    <div className="px-3 pt-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="shrink-0 text-muted-foreground" aria-hidden="true">
          Based on
        </span>
        <span className="min-w-36 max-w-sm flex-1">
          <Select size="toolbar" aria-label="Based on" value={only ?? ''} placeholder={parentsLabel(parents)} options={options} disabledReason={disabledReason} onChange={onPropose} />
        </span>
      </div>
      {unloaded !== undefined && <Note>{`${unloaded} has not been loaded yet, so the values that come from it are not shown here. It is tried again by itself.`}</Note>}
      {problem !== undefined && (
        <Note tone={problem.stopsPdf ? 'warning' : undefined}>
          {problem.text}
          {problem.stopsPdf && ' Until that is corrected, the PDF uses the default theme and nothing from this one. You can also choose another theme here.'}
        </Note>
      )}
      {circular !== undefined && <Note>{`${circular} is based on this theme as well. The PDF reads each theme once, so it uses ${circular} without this one, and then this one.`}</Note>}
      {parents.length === 0 && !changesNothing && (
        <Note>
          This theme is based on no other, so every value in it counts as its own. Base it on the default theme to see which of them really differ.
          {disabledReason === null && (
            <Button size="compact" variant="ghost" onClick={() => onPropose(DEFAULT_PARENT)}>
              Base it on the default theme
            </Button>
          )}
        </Note>
      )}
    </div>
  );
}

/** What the dialog for another parent needs. */
export interface ParentThemeDialogProperties {
  /** What was chosen before it opened, if anything. */
  proposed?: string;
  /** The settings of the open theme. */
  effective: EffectiveTheme;
  /** Every setting, with those of the enabled extensions. */
  facts: readonly SettingFact[];
  /** Why nothing can be changed, or null. */
  disabledReason: string | null;
  /** Changes the file. */
  onEdit: SettingControlProperties['onEdit'];
  /** Called when the member is done, with or without a change. */
  onClose: () => void;
  /**
   * Called when the dialog has gone, to say where the focus goes.
   *
   * @param event - Prevent its default to move the focus.
   */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Fonts that the PDF would not find. */
interface LostFonts {
  /** Those that are beside another theme of the chain, where moving the themes together helps. */
  readonly elsewhere: readonly string[];
  /** Those that are nowhere. */
  readonly nowhere: readonly string[];
  /** How many there are beyond the ones that are named. */
  readonly more: number;
}

const NO_LOST_FONTS: LostFonts = { elsewhere: [], nowhere: [], more: 0 };

/**
 * How many characters of paths are looked up beside the other themes, some 10,000 fonts of a usual length. A theme
 * written to be slow has thousands of fonts with paths of thousands of characters.
 */
const MOST_CHARACTERS_LOOKED_UP = 10_000_000;

/** How many are named of those that are elsewhere, and of those that are nowhere. */
const MOST_NAMED_FONTS = 20;

/** Find the fonts that a theme would not have from its own folder, and whether another theme of its chain has them. */
function findLostFonts({ families, chain }: ThemeChangePreview, themePath: string, files: ReadonlySet<string>): LostFonts {
  const all = [...new Set(families.flatMap((family) => missingFiles(family, themePath, files)))];
  // One theme for each folder: a chain can name the same theme many times.
  const themes = new Map(chain.entries.flatMap(({ path }) => (path === undefined ? [] : [[path.slice(0, path.lastIndexOf('/') + 1), path] as const])));
  const elsewhere: string[] = [];
  const nowhere: string[] = [];
  let characters = 0;
  for (const font of all) {
    characters += font.length * themes.size;
    if (characters > MOST_CHARACTERS_LOOKED_UP) break;
    const isBeside = [...themes.values()].some((path) => {
      const named = pathNamedInTheme(path, font);
      return named !== undefined && files.has(named);
    });
    (isBeside ? elsewhere : nowhere).push(font);
  }
  const named = { elsewhere: elsewhere.slice(0, MOST_NAMED_FONTS), nowhere: nowhere.slice(0, MOST_NAMED_FONTS) };
  return { ...named, more: all.length - named.elsewhere.length - named.nowhere.length };
}

/**
 * Asks which theme this one is to be based on, and shows what that would change before it is done.
 *
 * @param props - The theme and what changes it.
 * @returns The question, with the values that would differ.
 */
export function ParentThemeDialog({ proposed, effective, facts, disabledReason, onEdit, onClose, onCloseAutoFocus }: ParentThemeDialogProperties): React.JSX.Element {
  const { text, source, theme, files, settings, chain, projectPaths } = effective;
  const { parents } = source;
  const [chosen, setChosen] = useState(proposed ?? (parents.length === 1 ? parents[0] : undefined));
  const [refusal, setRefusal] = useRefusal(effective, chosen);
  const options = useParentOptions(effective);
  const isNew = chosen !== undefined && !(parents.length === 1 && parents[0] === chosen);
  const preview = useMemo(
    () => (isNew ? previewThemeChange({ text, path: theme.path, files, facts, settings, families: theme.families }, { kind: 'set-parents', parents: [chosen] }) : undefined),
    [isNew, chosen, text, theme, files, facts, settings],
  );
  const result = preview === undefined || 'refused' in preview ? undefined : preview;
  const refused = preview !== undefined && 'refused' in preview ? refusalText(preview.refused) : undefined;
  const wrong = useMemo(() => (result === undefined ? undefined : chainProblem(result.chain)), [result]);
  const problem = useMemo(() => {
    const unloaded = result === undefined ? undefined : unloadedParent(result.chain, projectPaths);
    if (unloaded !== undefined) return `${unloaded} has not been loaded yet. It is tried again by itself.`;
    return wrong?.stopsPdf ? `${wrong.text} With it, the PDF would use the default theme and nothing from this one.` : undefined;
  }, [result, wrong, projectPaths]);
  const notShown = useMemo(() => {
    const unloadedNow = unloadedParent(chain, projectPaths);
    if (unloadedNow !== undefined) return `${unloadedNow} has not been loaded yet, so it cannot be shown here what changes.`;
    if (wrong !== undefined) return `${wrong.text} What changes is not known here.`;
    const wrongNow = chainProblem(chain);
    return wrongNow === undefined || wrongNow.stopsPdf ? undefined : 'Not every theme that this one is based on at present can be shown here, so what changes is not known here.';
  }, [chain, projectPaths, wrong]);
  const circular = result === undefined ? undefined : circularParent(result.chain);
  const lostFonts = useMemo(
    // Without a project there are no files to look among.
    () => (result === undefined || projectPaths === undefined || projectPaths.length === 0 ? NO_LOST_FONTS : findLostFonts(result, theme.path, new Set(projectPaths))),
    [result, projectPaths, theme.path],
  );
  const stopped = disabledReason ?? refused ?? problem ?? (isNew ? undefined : 'Choose another theme first');

  return (
    <AppDialog
      open
      onOpenChange={(open) => !open && onClose()}
      onCloseAutoFocus={onCloseAutoFocus}
      icon={Layers}
      size="md"
      dismissal="escape"
      title="Base this theme on another one"
      description="It then has the look of that theme, except for what it sets itself."
      error={refusal ?? refused ?? problem}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabledReason={stopped}
            onClick={() => {
              if (chosen === undefined) return;
              const done = onEdit({ kind: 'set-parents', parents: [chosen] });
              if ('refused' in done) setRefusal(refusalText(done.refused));
              else onClose();
            }}
          >
            Base it on this
          </Button>
        </>
      }
    >
      <Select aria-label="Based on" value={chosen ?? ''} placeholder={parentsLabel(parents)} options={options} disabledReason={disabledReason} onChange={setChosen} />
      {result !== undefined && problem === undefined && (
        <div className="mt-3 space-y-2">
          {notShown === undefined ? (
            <p role="status" className="text-sm">
              {changeCountText(result)} What this theme sets itself stays as it is.
            </p>
          ) : (
            <Note>{`${notShown} What this theme sets itself stays as it is.`}</Note>
          )}
          {notShown === undefined && isDropped(chain) && <Note>At present the PDF uses the default theme and nothing from this one.</Note>}
          {parents.length > 1 && <Note>{`At present this theme is based on ${parents.length} others: ${parentsLabel(parents)}. This one replaces them all.`}</Note>}
          {lostFonts.elsewhere.length > 0 && <Note tone="warning">{parentFontsText(lostFonts.elsewhere)}</Note>}
          {lostFonts.nowhere.length > 0 && <Note tone="warning">{fontFilesText(lostFonts.nowhere)}</Note>}
          {lostFonts.more > 0 && <Note tone="warning">{lostFonts.more === 1 ? 'One more font file is not found.' : `${lostFonts.more} more font files are not found.`}</Note>}
          {circular !== undefined && <Note>{`${circular} is based on this theme as well. The PDF then reads each of them once.`}</Note>}
          {notShown === undefined && <ChangedValues changes={result.changes} />}
        </div>
      )}
    </AppDialog>
  );
}

import { useState } from 'react';
import { effectiveSettings, readThemeSource, resolveThemeChain, themeSettingFacts, type SettingFact } from '@asciidocollab/shared/theme';
import { DesignView } from '@/components/theme-editor/design/design-view';
import { ParentThemeDialog } from '@/components/theme-editor/design/parent-theme';
import { useDesignState } from '@/components/theme-editor/design/use-design-state';
import type { ProjectFontChoices } from '@/hooks/use-project-fonts';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { themesBasedOn } from '@/lib/theme-editing/parent-themes';
import { applyTextEdits } from '@/lib/theme-editing/theme-text';
import { planThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { themePalette } from '@/lib/theme-editing/theme-palette';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';

interface EditableDesignProperties {
  /** The theme file at the start. */
  start: string;
  /** Other theme files of the project, by path. */
  files?: Readonly<Record<string, string>>;
  /** What is found in the project. */
  projectFonts?: ProjectFontChoices;
  /** The paths of all files of the project, when they are more than those held. */
  projectPaths?: readonly string[];
  /** Whether the file is to refuse the next change, as when a colleague is quicker. */
  refuses?: () => boolean;
  facts?: readonly SettingFact[];
  disabledReason?: string | null;
  onShowInYaml?: (line: number) => void;
}

/** The Design view over a theme file in memory, whose text is shown beside it. */
export function EditableDesign({ start, files = {}, projectPaths = Object.keys(files), refuses, projectFonts, facts = themeSettingFacts(), disabledReason = null, onShowInYaml = () => {} }: EditableDesignProperties) {
  const [text, setText] = useState(start);
  const [proposed, setProposed] = useState<string>();
  const [isEqualFolded, setEqualFolded] = useState(true);
  const state = useDesignState();
  const source = readThemeSource(text, facts);
  const chain = projectThemeChain('my-theme.yml', text, files);
  const settings = effectiveSettings({ source, chain, facts });
  const { fontFamilies, values } = resolveThemeChain(chain).result;
  const theme = { families: fontFamilies, path: 'my-theme.yml', projectFonts, basedOnThis: themesBasedOn('my-theme.yml', { ...files, 'my-theme.yml': text }), fonts: new Set(fontFamilies.map(({ name }) => name)), values, palette: themePalette(settings) };
  const { problem } = source;
  const effective = { text, files, projectPaths, settings, theme, source, chain, ...(problem === undefined ? {} : { problem }) };
  const change = (edit: ThemeEdit) => {
    if (refuses?.() === true) return { refused: { reason: 'unreadable' } } as const;
    const plan = planThemeEdit(text, edit, { facts, settings, families: fontFamilies });
    if ('refused' in plan) return plan;
    setText(applyTextEdits(text, plan.edits));
    return { done: true } as const;
  };
  return (
    <>
      <DesignView
        effective={effective}
        onProposeParent={setProposed}
        isEqualFolded={isEqualFolded}
        onFoldEqual={setEqualFolded}
        facts={facts}
        state={state}
        disabledReason={disabledReason}
        onShowInYaml={onShowInYaml}
        onEdit={change}
      />
      {proposed !== undefined && <ParentThemeDialog proposed={proposed} effective={effective} facts={facts} disabledReason={disabledReason} onEdit={change} onClose={() => setProposed(undefined)} />}
      <pre data-testid="file">{text}</pre>
      <textarea aria-label="Somebody else" value={text} onChange={(event) => setText(event.target.value)} />
    </>
  );
}

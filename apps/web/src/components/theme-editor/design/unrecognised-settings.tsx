import type { ThemeDefinition } from '@asciidocollab/shared/theme';
import { judgeKey, type SettingFact } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import { Note } from './note';

interface UnrecognisedSettingsProperties {
  /** What the file sets under names that are no settings. */
  definitions: readonly ThemeDefinition[];
  /** Every setting, with those of the enabled extensions. */
  facts: readonly SettingFact[];
  /**
   * Called to go to one of them.
   *
   * @param line - 1-based line.
   */
  onShowInYaml: (line: number) => void;
}

/** Names in the file that the PDF does not know, which no control can stand for. */
export function UnrecognisedSettings({ definitions, facts, onShowInYaml }: UnrecognisedSettingsProperties): React.JSX.Element | null {
  if (definitions.length === 0) return null;
  const isOne = definitions.length === 1;
  return (
    <section aria-label="Settings that are not recognised" className="px-3 py-3 text-sm">
      <Note tone="warning">
        {isOne ? '1 setting is not recognised.' : `${definitions.length} settings are not recognised.`} The PDF ignores {isOne ? 'it' : 'them'}, unless this theme calculates with {isOne ? 'it' : 'them'}.
      </Note>
      <ul className="mt-1 space-y-1 pl-5">
        {definitions.map((definition) => {
          const name = definition.path.join('.');
          const judged = judgeKey(name, facts);
          return (
            <li key={`${definition.line} ${name}`} className="break-words text-xs">
              <code>{`${name}: ${definition.text.trim()}`}</code>
              {judged.state === 'other-name' && <> Use <code>{judged.use}</code> instead.</>}{' '}
              <Button size="compact" variant="ghost" aria-label={`Show ${name} in YAML`} onClick={() => onShowInYaml(definition.line)}>
                Show in YAML
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

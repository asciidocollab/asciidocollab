import type { SettingFact } from '@asciidocollab/shared/theme';
import { screenColour } from '@/lib/theme-editing/theme-palette';

interface ValueLookProperties {
  fact: SettingFact;
  /** The value in words. */
  label: string;
  /** The value the PDF has. */
  value: unknown;
}

/** A value to be read and not changed, with a swatch in front of a colour. */
export function ValueLook({ fact, label, value }: ValueLookProperties): React.JSX.Element {
  const colour = fact.forms.some(({ kind }) => kind === 'colour') ? screenColour(value) : undefined;
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      {colour !== undefined && <span className="h-3.5 w-3.5 shrink-0 rounded-sm border" style={{ background: colour }} aria-hidden="true" />}
      <span className="min-w-0 break-words tabular-nums">{label}</span>
    </span>
  );
}

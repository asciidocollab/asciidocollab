import type { ChangedValue, ThemeChangePreview, ValueLook as Look } from '@/lib/theme-editing/parent-change';
import { settingTitle } from '@/lib/theme-editing/setting-text';
import { ValueLook } from './value-look';

function Side({ change, look }: { change: ChangedValue; look: Look }) {
  return (
    <td className="py-1.5 pr-2 align-top">
      <ValueLook fact={change.setting.fact} label={look.label} value={look.value} />
      {look.isWrong && <span className="block text-xs text-[hsl(var(--warning))]">The PDF does not accept this then</span>}
    </td>
  );
}

/** What a change would make different in the PDF, value by value. */
export function ChangedValues({ changes }: { changes: readonly ChangedValue[] }): React.JSX.Element | null {
  if (changes.length === 0) return null;
  return (
    <table className="w-full table-fixed text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="w-1/2 py-1 font-normal">
            Setting
          </th>
          <th scope="col" className="font-normal">
            Now
          </th>
          <th scope="col" className="font-normal">
            After
          </th>
        </tr>
      </thead>
      <tbody>
        {changes.map((change) => (
          <tr key={change.key} className="border-t">
            <th scope="row" className="break-words py-1.5 pr-2 text-left align-top font-normal">
              {settingTitle(change.setting)}
            </th>
            <Side change={change} look={change.before} />
            <Side change={change} look={change.after} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Say how much a change makes different.
 *
 * @param preview - The values that it changes, and whether it changes fonts that no value names.
 * @returns One sentence.
 */
export function changeCountText({ changes, otherFonts }: Pick<ThemeChangePreview, 'changes' | 'otherFonts'>): string {
  const { length: count } = changes;
  if (count === 0 && otherFonts) return 'No value changes in the PDF, but some text gets another font.';
  if (count === 0) return 'Nothing in the PDF changes.';
  return count === 1 ? '1 value changes in the PDF.' : `${count} values change in the PDF.`;
}

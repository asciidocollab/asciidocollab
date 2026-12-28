import { ExternalLink } from 'lucide-react';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { documentationAddress } from '@/lib/theme-editing/setting-text';

/**
 * A link to what the renderer's documentation says about a setting.
 *
 * @param props - The setting.
 * @returns The link, or nothing for a setting that is not documented.
 */
export function DocumentationLink({ fact }: { fact: SettingFact }): React.JSX.Element | null {
  const address = documentationAddress(fact);
  if (address === undefined) return null;
  return (
    <a
      href={address}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded-sm text-xs text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Asciidoctor PDF documentation
      <ExternalLink className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

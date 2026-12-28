'use client';

import { useRef } from 'react';
import { Search, X } from 'lucide-react';
import { IconButton } from '@/components/ui/button';

interface SettingSearchProperties {
  query: string;
  /**
   * Called for each change of the text.
   *
   * @param query - What is searched for, empty for nothing.
   */
  onChange: (query: string) => void;
}

/** The field that searches all settings, whichever are listed. */
export function SettingSearch({ query, onChange }: SettingSearchProperties): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="relative min-w-32 flex-1">
      <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      <input
        ref={input}
        type="text"
        role="searchbox"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || query === '' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onChange('');
        }}
        aria-label="Search all settings"
        placeholder="Search all settings"
        spellCheck={false}
        className="h-6 w-full rounded-md border border-input bg-background pl-7 pr-7 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {query !== '' && (
        <span className="absolute right-0 top-0">
          <IconButton
            size="compact"
            variant="ghost"
            label="Clear search"
            icon={<X />}
            onClick={() => {
              onChange('');
              input.current?.focus();
            }}
          />
        </span>
      )}
    </span>
  );
}

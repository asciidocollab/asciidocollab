'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, ListChecks, MessageSquare, MessageSquareDiff, MessagesSquare, UserCheck, type LucideIcon } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { REVIEW_CHOICES, type ReviewChoice, type ReviewFilter } from '@/lib/review/review-filter';

const CHOICE_ICONS: Readonly<Record<ReviewChoice, LucideIcon>> = {
  everything: MessagesSquare, comments: MessageSquare, tasks: ListChecks, mine: UserCheck, suggestions: MessageSquareDiff,
};

/** The name of the switch for resolved items. */
export const INCLUDE_RESOLVED = 'Include resolved';

/** Settings the menu and the switch have in common. */
export interface ReviewFilterControlProperties {
  /** What the person goes through now. */
  filter: ReviewFilter;
  /**
   * Changes that.
   *
   * @param filter - What the person goes through from now on.
   */
  onFilterChange: (filter: ReviewFilter) => void;
  /** The size of the bar it stands in. */
  size: 'toolbar' | 'compact';
  /** Whether its name shows beside the icon. */
  named: boolean;
  /** Closes an open menu when it changes, such as the width of the bar. */
  closeSignal?: unknown;
}

/**
 * The menu that chooses what Previous and Next stop at and the comments panel lists. Its button shows the choice.
 *
 * @param props - The filter and how the button looks.
 * @returns The button and its menu.
 */
export function ReviewFilterMenu({ filter, onFilterChange, size, named, closeSignal }: ReviewFilterControlProperties) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [closeSignal]);
  const Current = CHOICE_ICONS[filter.show];
  const current = REVIEW_CHOICES.find(({ value }) => value === filter.show)?.label ?? '';
  const label = `Show: ${current}`;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        {named ? (
          <Button size={size} variant="ghost" opens="menu" icon={<Current />} aria-label={label} aria-expanded={open} tooltip="Choose what to go through">
            {current}
          </Button>
        ) : (
          <IconButton size={size} label={label} opens="menu" icon={<Current />} aria-expanded={open} />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={filter.show}>
          {REVIEW_CHOICES.map(({ value, label: name }) => {
            const Icon = CHOICE_ICONS[value];
            return (
              <DropdownMenuRadioItem key={value} value={value} onSelect={() => onFilterChange({ ...filter, show: value })}>
                <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
                {name}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The switch that also lets resolved comments and finished tasks through.
 *
 * @param props - The filter and how the button looks.
 * @returns The button, pressed while they count.
 */
export function IncludeResolvedButton({ filter, onFilterChange, size, named }: ReviewFilterControlProperties) {
  const toggle = () => onFilterChange({ ...filter, includeResolved: !filter.includeResolved });
  return named ? (
    <Button size={size} variant="ghost" icon={<CircleCheck />} pressed={filter.includeResolved} onClick={toggle}>
      {INCLUDE_RESOLVED}
    </Button>
  ) : (
    <IconButton size={size} label={INCLUDE_RESOLVED} icon={<CircleCheck />} pressed={filter.includeResolved} onClick={toggle} />
  );
}

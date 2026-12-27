'use client';

import type { ReactElement } from 'react';
import { CircleCheck, ListChecks, MessageSquare, MessageSquareDiff, MessagesSquare, UserCheck } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { REVIEW_CHOICES, type ReviewChoice, type ReviewFilter } from '@/lib/review/review-filter';

const CHOICE_ICONS: Readonly<Record<ReviewChoice, ReactElement>> = {
  everything: <MessagesSquare />, comments: <MessageSquare />, tasks: <ListChecks />, mine: <UserCheck />, suggestions: <MessageSquareDiff />,
};

const OPTIONS = REVIEW_CHOICES.map(({ value, label }) => ({ value, label, icon: CHOICE_ICONS[value] }));

/** The name of the switch for resolved items. */
export const INCLUDE_RESOLVED = 'Include resolved';

/** Settings the two controls have in common. */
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
}

/** Settings of the switch alone. */
export interface IncludeResolvedProperties extends ReviewFilterControlProperties {
  /** Whether its name shows beside the icon. */
  named: boolean;
}

/**
 * The drop-down that chooses what Previous and Next stop at and the comments panel lists.
 *
 * @param props - The filter and the size of the box.
 * @returns The box, showing the choice.
 */
export function ReviewFilterSelect({ filter, onFilterChange, size }: ReviewFilterControlProperties) {
  return (
    <Select
      aria-label="Show" tooltip="Choose what to go through" size={size} layout="hug" options={OPTIONS}
      value={filter.show} onChange={(show) => onFilterChange({ ...filter, show })}
    />
  );
}

/**
 * The switch that also lets resolved comments and finished tasks through.
 *
 * @param props - The filter and how the button looks.
 * @returns The button, pressed while they count.
 */
export function IncludeResolvedButton({ filter, onFilterChange, size, named }: IncludeResolvedProperties) {
  const toggle = () => onFilterChange({ ...filter, includeResolved: !filter.includeResolved });
  return named ? (
    <Button size={size} variant="ghost" icon={<CircleCheck />} pressed={filter.includeResolved} onClick={toggle}>
      {INCLUDE_RESOLVED}
    </Button>
  ) : (
    <IconButton size={size} label={INCLUDE_RESOLVED} icon={<CircleCheck />} pressed={filter.includeResolved} onClick={toggle} />
  );
}

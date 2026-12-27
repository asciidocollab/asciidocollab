import { memo } from 'react';
import { CircleHelp, CircleOff, CornerDownRight, Equal, Link2, Minus, PenLine, type LucideIcon } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import type { OriginKind, OriginText } from '@/lib/theme-editing/setting-origin';
import { cn } from '@/lib/utilities';

const OWN = 'text-primary';
const WARNING = 'text-[hsl(var(--warning))]';
const QUIET = 'text-muted-foreground';

const ICONS: Readonly<Record<OriginKind, readonly [LucideIcon, string]>> = {
  own: [PenLine, OWN],
  equal: [Equal, OWN],
  unused: [CircleOff, WARNING],
  parent: [CornerDownRight, QUIET],
  follows: [Link2, QUIET],
  unset: [Minus, QUIET],
  unknown: [CircleHelp, WARNING],
};

/** Where a value comes from, as an icon that says so in a tooltip and to assistive technology. */
export const OriginIcon = memo(function OriginIcon({ kind, text }: OriginText): React.JSX.Element {
  const [Icon, tone] = ICONS[kind];
  return (
    <Tooltip content={text}>
      {/* `relative`, or the hidden text is placed against the page and makes it scroll. */}
      <span data-origin={kind} className="relative inline-flex shrink-0 p-0.5">
        <Icon className={cn('h-3.5 w-3.5', tone)} aria-hidden="true" />
        <span className="sr-only">{text}</span>
      </span>
    </Tooltip>
  );
});

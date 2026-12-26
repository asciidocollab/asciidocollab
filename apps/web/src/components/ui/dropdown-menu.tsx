'use client';
import * as React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utilities';
import { OpensDialogMark } from './button';
import { OVERLAY_MOTION } from './motion';

const DropdownMenu = DropdownMenuPrimitive.Root;
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
const DropdownMenuPortal = DropdownMenuPrimitive.Portal;

const DropdownMenuContent = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(({ className, sideOffset = 4, align = 'start', ...props }, ref) => (
  <DropdownMenuPrimitive.Portal>
    <DropdownMenuPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        'z-50 min-w-[8rem] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto scroll-area rounded-md border bg-popover p-1 text-popover-foreground shadow-md',
        OVERLAY_MOTION,
        'origin-[var(--radix-dropdown-menu-content-transform-origin)]',
        className,
      )}
      {...props}
    />
  </DropdownMenuPrimitive.Portal>
));
DropdownMenuContent.displayName = DropdownMenuPrimitive.Content.displayName;

const ITEM_CLASS =
  'relative flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

/** Secondary text at the end of an entry, such as the markup it writes. Rendered as text, never as markup. */
function Hint({ text }: { text: string | undefined }) {
  if (text === undefined) return null;
  return <span className="ml-auto pl-4 font-mono text-xs text-muted-foreground">{text}</span>;
}

const DropdownMenuItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Item>,
  Omit<React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>, 'title'> & {
    inset?: boolean;
    // Says the entry opens a dialog rather than acting at once: adds the dialog mark after its text.
    opens?: 'dialog';
    // Secondary text at the end of the entry, such as the markup it writes.
    hint?: string;
  }
>(({ className, inset, opens, hint, children, ...props }, ref) => (
  <DropdownMenuPrimitive.Item
    ref={ref}
    className={cn(ITEM_CLASS, inset && 'pl-8', className)}
    aria-haspopup={opens}
    {...props}
  >
    {opens === undefined && hint === undefined ? (
      children
    ) : (
      <>
        {children}
        {opens === 'dialog' && (
          <span className="ml-2 inline-flex">
            <OpensDialogMark />
          </span>
        )}
        <Hint text={hint} />
      </>
    )}
  </DropdownMenuPrimitive.Item>
));
DropdownMenuItem.displayName = DropdownMenuPrimitive.Item.displayName;

/** The tick at the end of an entry that is on, in the place the drop-down choice has it. */
function Tick() {
  return (
    <DropdownMenuPrimitive.ItemIndicator className="absolute right-2">
      <Check className="h-4 w-4" aria-hidden="true" />
    </DropdownMenuPrimitive.ItemIndicator>
  );
}

/** An on/off entry; a tick after its text shows it is on. */
const DropdownMenuCheckboxItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.CheckboxItem>,
  Omit<React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem>, 'title'> & { hint?: string }
>(({ className, hint, children, ...props }, ref) => (
  <DropdownMenuPrimitive.CheckboxItem ref={ref} className={cn(ITEM_CLASS, 'pr-8', className)} {...props}>
    {children}
    <Hint text={hint} />
    <Tick />
  </DropdownMenuPrimitive.CheckboxItem>
));
DropdownMenuCheckboxItem.displayName = 'DropdownMenuCheckboxItem';

/** Holds the entries of one single-choice list and its current value. */
const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

/** One choice of a single-choice list; a tick after its text shows it is the current one. */
const DropdownMenuRadioItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.RadioItem>,
  Omit<React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>, 'title'> & { hint?: string }
>(({ className, hint, children, ...props }, ref) => (
  <DropdownMenuPrimitive.RadioItem ref={ref} className={cn(ITEM_CLASS, 'pr-8', className)} {...props}>
    {children}
    <Hint text={hint} />
    <Tick />
  </DropdownMenuPrimitive.RadioItem>
));
DropdownMenuRadioItem.displayName = 'DropdownMenuRadioItem';

const DropdownMenuSeparator = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <DropdownMenuPrimitive.Separator
    ref={ref}
    className={cn('-mx-1 my-1 h-px bg-border', className)}
    {...props}
  />
));
DropdownMenuSeparator.displayName = DropdownMenuPrimitive.Separator.displayName;

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuPortal,
};

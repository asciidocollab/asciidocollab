'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** An entry that acts: a tool, a menu tool's entry, or a font size step. */
export interface MoreAction {
  /** Tells the entry kinds apart. */
  kind: 'action';
  /** Stable key of the entry. */
  id: string;
  /** The tool's name. */
  name: string;
  /** The markup it writes, shown beside the name as text; an unavailable entry shows its `reason` instead. */
  hint?: string;
  /** Why the entry cannot run now; it is shown and the entry does nothing. */
  reason?: string | null;
  /** For a style or a heading level: whether it applies at the cursor, so the entry shows and announces it as checked. */
  checked?: boolean;
  /**
   * Set for an entry that does not go back to the editor, such as one that opens a form or a dialog: it runs once the
   * menu has closed and its button has the focus, because an open menu keeps the focus to itself.
   */
  leavesEditor?: boolean;
  /** Says that the entry opens a dialog. */
  opens?: 'dialog';
  /** Runs the entry. */
  onSelect: () => void;
}

/** An on/off setting. */
export interface MoreToggle {
  /** Tells the entry kinds apart. */
  kind: 'toggle';
  /** Stable key of the entry. */
  id: string;
  /** The setting's name. */
  name: string;
  /** Whether it is on. */
  checked: boolean;
  /**
   * Turns the setting on or off.
   *
   * @param checked - Whether it is now on.
   */
  onCheckedChange: (checked: boolean) => void;
}

/** A setting with one value out of several. */
export interface MoreChoice {
  /** Tells the entry kinds apart. */
  kind: 'choice';
  /** Stable key of the entry. */
  id: string;
  /** The setting's name, shown above its values. */
  name: string;
  /** The current value. */
  value: string;
  /** The values, each with its label. */
  options: ReadonlyArray<{ value: string; label: string }>;
  /**
   * Sets the value.
   *
   * @param value - The value chosen.
   */
  onValueChange: (value: string) => void;
}

/** A heading above the flattened entries of a menu tool. */
export interface MoreLabel {
  /** Tells the entry kinds apart. */
  kind: 'label';
  /** Stable key of the entry. */
  id: string;
  /** The menu tool's name. */
  name: string;
}

/** One line of the More tools menu. */
export type MoreEntry = MoreAction | MoreToggle | MoreChoice | MoreLabel;

/** Settings of the More tools menu. */
export interface RibbonMoreMenuProperties {
  /** The overflowed tools' entries, one list per group, in row order. */
  groups: ReadonlyArray<readonly MoreEntry[]>;
  /** Changes whenever the menu must close, such as the row's width. */
  closeSignal: unknown;
  /** Called after an entry ran, so focus can go back to the editor rather than to the menu button. */
  onRan: () => void;
}

const LABEL_CLASS = 'px-2 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground';

/**
 * The "More tools" menu: every tool that did not fit the row, by name with its markup or reason, menu tools
 * flattened to their entries and settings as checkable or single-choice entries. All text is rendered as text.
 *
 * @param props - The entries and when to close.
 * @returns The menu button and its menu.
 */
export function RibbonMoreMenu({ groups, closeSignal, onRan }: RibbonMoreMenuProperties) {
  const [open, setOpen] = useState(false);
  // A ref, not state: the menu closes and calls `onCloseAutoFocus` in the same render the entry ran in.
  const afterClose = useRef<{ run: () => void; leavesEditor: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [closeSignal]);

  const runAndClose = ({ onSelect, leavesEditor = false }: MoreAction) => {
    afterClose.current = { run: leavesEditor ? onSelect : onRan, leavesEditor };
    if (!leavesEditor) onSelect();
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild ref={button}>
        <IconButton size="toolbar" label="More tools" opens="menu" aria-expanded={open} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const next = afterClose.current;
          if (next === null) return;
          event.preventDefault();
          afterClose.current = null;
          // Before the action, which may open something that takes the focus, or give it back here later.
          if (next.leavesEditor) button.current?.focus();
          next.run();
        }}
      >
        {groups.map((entries, index) => (
          <Fragment key={entries[0]?.id ?? index}>
            {index > 0 && <DropdownMenuSeparator />}
            {entries.map((entry) => {
              switch (entry.kind) {
                case 'label': {
                  return (
                    <div key={entry.id} role="presentation" className={LABEL_CLASS}>
                      {entry.name}
                    </div>
                  );
                }
                case 'toggle': {
                  return (
                    <DropdownMenuCheckboxItem key={entry.id} checked={entry.checked} onCheckedChange={entry.onCheckedChange}>
                      {entry.name}
                    </DropdownMenuCheckboxItem>
                  );
                }
                case 'choice': {
                  return (
                    <Fragment key={entry.id}>
                      <div role="presentation" className={LABEL_CLASS}>
                        {entry.name}
                      </div>
                      <DropdownMenuRadioGroup value={entry.value} onValueChange={entry.onValueChange}>
                        {entry.options.map((option) => (
                          <DropdownMenuRadioItem key={option.value} value={option.value}>
                            {option.label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </Fragment>
                  );
                }
                default: {
                  const unavailable = entry.reason !== undefined && entry.reason !== null;
                  const shared = {
                    'aria-disabled': unavailable || undefined,
                    hint: unavailable ? (entry.reason ?? undefined) : entry.hint,
                    onSelect: (event: Event) => {
                      if (unavailable) {
                        event.preventDefault();
                        return;
                      }
                      runAndClose(entry);
                    },
                  };
                  return entry.checked === undefined ? (
                    <DropdownMenuItem key={entry.id} opens={entry.opens} {...shared}>
                      {entry.name}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuCheckboxItem key={entry.id} checked={entry.checked} {...shared}>
                      {entry.name}
                    </DropdownMenuCheckboxItem>
                  );
                }
              }
            })}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

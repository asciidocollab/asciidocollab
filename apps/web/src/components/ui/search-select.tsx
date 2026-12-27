"use client";

import * as React from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { groupBy } from "@asciidocollab/shared";
import { cn } from "@/lib/utilities";
import { AnchoredPanel } from "./anchored-panel";
import { OptionGroups } from "./option-groups";
import { Pressable } from "./pressable";
import type { SelectOption } from "./select";

/** One choice of a searchable list. */
export interface SearchSelectOption extends SelectOption {
  // What it looks like, at the end of its row. It is a picture of the choice, so its text is not read out.
  sample?: React.ReactNode;
}

/** Settings of a drop-down choice that has a search field. */
export interface SearchSelectProperties {
  // What is chosen here, such as "Role". The closed box is named by it and by the present choice.
  label: string;
  // Options with the same `group` follow each other. The heading over them says how many there are.
  options: readonly SearchSelectOption[];
  value: string;
  onChange: (value: string) => void;
  // The name of the search field, such as "Search roles".
  searchLabel: string;
  // Why it cannot be changed. It stays focusable, and its tooltip says this.
  disabledReason?: string | false | null;
}

const MOVES: Readonly<Record<string, (index: number, last: number) => number>> = {
  ArrowDown: (index, last) => Math.min(index + 1, last),
  ArrowUp: (index) => Math.max(index - 1, 0),
  PageDown: (index, last) => Math.min(index + 10, last),
  PageUp: (index) => Math.max(index - 10, 0),
};

/** The options with the text in their name, each group with the number of those that are left. */
function matching(options: readonly SearchSelectOption[], query: string): readonly SearchSelectOption[] {
  const text = query.trim().toLowerCase();
  const found = options.filter(({ label }) => label.toLowerCase().includes(text));
  const counts = groupBy(found, ({ group }) => group);
  return found.map((option) => (option.group === undefined ? option : { ...option, group: `${option.group} (${counts.get(option.group)?.length})` }));
}

/**
 * A drop-down choice for any number of options that a person looks for by name, each with a sample of its look.
 * The focus stays in the search field: the arrow keys move through the list below it, Enter takes a choice and
 * Escape leaves everything as it was. For a list that is known by heart, a `Select` is one press less.
 */
export function SearchSelect({ label, options, value, onChange, searchLabel, disabledReason }: SearchSelectProperties) {
  const anchor = React.useRef<HTMLButtonElement>(null);
  const [isOpen, setOpen] = React.useState(false);
  const chosen = options.find((option) => option.value === value);
  const reason = disabledReason || undefined;
  return (
    <>
      <Pressable
        ref={anchor}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`${label}: ${chosen?.label ?? "none"}`}
        aria-disabled={reason !== undefined || undefined}
        tooltip={reason}
        onClick={() => reason === undefined && setOpen(!isOpen)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || reason !== undefined) return;
          event.preventDefault();
          setOpen(true);
        }}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm hover:bg-accent/50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      >
        {chosen?.icon}
        <span className="min-w-0 flex-1 truncate">{chosen?.label}</span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
      </Pressable>
      {isOpen && (
        <AnchoredPanel anchor={anchor} label={`Choose: ${label}`} width="narrow" onClose={() => setOpen(false)}>
          <SearchList
            options={options}
            value={value}
            searchLabel={searchLabel}
            onTake={(next) => {
              setOpen(false);
              anchor.current?.focus();
              if (next !== value) onChange(next);
            }}
          />
        </AnchoredPanel>
      )}
    </>
  );
}

/** The search field and what it finds. Mounted while the list is open, so that each search starts anew. */
function SearchList({ options, value, searchLabel, onTake }: Pick<SearchSelectProperties, "options" | "value" | "searchLabel"> & { onTake: (value: string) => void }) {
  const id = React.useId();
  const rows = React.useRef<HTMLDivElement>(null);
  const [query, setQuery] = React.useState("");
  // By its value and not its place, as the options can change while the list is open.
  const [marked, setMarked] = React.useState(() => (options.find((option) => option.value === value) ?? options[0])?.value);
  const found = React.useMemo(() => matching(options, query), [options, query]);
  const at = found.findIndex((option) => option.value === marked);
  const idAt = (index: number) => `${id}-${index}`;
  const setAt = (index: number) => setMarked(found[index]?.value);
  const take = (option: SearchSelectOption | undefined) => {
    if (option !== undefined && !option.unavailable) onTake(option.value);
  };

  React.useLayoutEffect(() => {
    // The search field covers the top of what scrolls. jsdom has no layout to scroll in.
    const row = rows.current?.querySelectorAll("[role='option']")[at];
    if (row !== undefined && "scrollIntoView" in row) row.scrollIntoView({ block: "nearest" });
  }, [at, found]);

  return (
    <>
      <div className="sticky top-0 z-10 bg-popover p-2">
        <Search className="pointer-events-none absolute left-4 top-4 h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          data-initial-focus=""
          aria-label={searchLabel}
          aria-expanded
          aria-autocomplete="list"
          aria-controls={id}
          aria-activedescendant={at === -1 ? undefined : idAt(at)}
          placeholder={searchLabel}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setMarked(matching(options, event.target.value)[0]?.value);
          }}
          onKeyDown={(event) => {
            // The key chooses among the characters offered for what is being typed, and is for nothing else.
            if (event.nativeEvent.isComposing) {
              event.stopPropagation();
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              take(found[at]);
            } else if (Object.hasOwn(MOVES, event.key)) {
              event.preventDefault();
              setAt(MOVES[event.key](at, Math.max(0, found.length - 1)));
            }
          }}
          className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <div ref={rows} id={id} role="listbox" aria-label={searchLabel} className="px-1 pb-1">
        <OptionGroups
          options={found}
          render={(option, index) => (
            <div
              key={option.value}
              id={idAt(index)}
              role="option"
              aria-selected={option.value === value}
              aria-disabled={Boolean(option.unavailable) || undefined}
              // Keeps the focus in the search field.
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => setAt(index)}
              onClick={() => take(option)}
              className={cn(
                "flex cursor-default scroll-mt-14 items-center gap-2 rounded-sm px-2 py-1.5 aria-disabled:opacity-50",
                index === at && "bg-accent text-accent-foreground"
              )}
            >
              {option.icon}
              <span className="min-w-0 flex-1">
                <span className="block break-words">{option.label}</span>
                {option.description !== undefined && <span className="block text-xs text-muted-foreground">{option.description}</span>}
              </span>
              {option.sample !== undefined && (
                <span aria-hidden="true" className="max-w-[40%] shrink-0 truncate">
                  {option.sample}
                </span>
              )}
              {option.value === value && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
            </div>
          )}
        />
      </div>
      <p role="status" className={cn("text-sm text-muted-foreground", found.length === 0 ? "px-3 pb-3" : "sr-only")}>
        {found.length === 0 ? `Nothing matches “${query.trim()}”.` : `${found.length} found`}
      </p>
    </>
  );
}

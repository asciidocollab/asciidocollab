"use client";

import { Pressable } from '@/components/ui/pressable';
import { useState, useCallback, useRef } from "react";
import { ApiError, usersApi, UserSearchResult } from "@/lib/api";
import { Input } from "@/components/ui/input";

interface UserSearchComboboxProperties {
  projectId: string;
  value: UserSearchResult | null;
  onChange: (user: UserSearchResult | null) => void;
  placeholder?: string;
  disabled?: boolean;
}

/** Tells why a search gave no answer: too many of them in a short time, or anything else. */
function failureText(error: unknown): string {
  return error instanceof ApiError && error.status === 429
    ? "Too many searches. Wait a moment, then try again."
    : "The search failed. Try again.";
}

/** Renders a debounced search input with a dropdown of matching users that can be selected for project invitation. */
export function UserSearchCombobox({
  projectId,
  value,
  onChange,
  placeholder = "Search by name or full email address…",
  disabled = false,
}: UserSearchComboboxProperties) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const debounceReference = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSearch = useRef(0);

  const search = useCallback(
    (typed: string) => {
      const q = typed.trim();
      if (debounceReference.current) clearTimeout(debounceReference.current);
      // Whatever an earlier search still brings is no answer to what is typed now.
      latestSearch.current += 1;
      const turn = latestSearch.current;
      setFailure(null);
      setLoading(false);
      if (q.length < 2) { setResults([]); setOpen(false); return; }
      debounceReference.current = setTimeout(async () => {
        setLoading(true);
        try {
          const response = await usersApi.search(q, projectId);
          if (turn !== latestSearch.current) return;
          setResults(response.data.users);
          setOpen(true);
        } catch (error) {
          if (turn !== latestSearch.current) return;
          setResults([]);
          setFailure(failureText(error));
          setOpen(false);
        } finally {
          if (turn === latestSearch.current) setLoading(false);
        }
      }, 300);
    },
    [projectId],
  );

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const q = event.target.value;
    setQuery(q);
    if (value) onChange(null);
    search(q);
  };

  const handleSelect = (user: UserSearchResult) => {
    onChange(user);
    // The field shows the selection from here on; once that is cleared, it starts empty for the next person.
    setQuery("");
    search("");
  };

  return (
    <div className="relative">
      <Input
        value={value ? `${value.displayName} (${value.maskedEmail})` : query}
        onChange={handleInputChange}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={() => { if (results.length > 0) setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {failure !== null && (
        <p role="alert" className="mt-1 text-sm text-destructive">{failure}</p>
      )}
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md">
          {loading && (
            <p className="p-2 text-sm text-muted-foreground">Searching…</p>
          )}
          {!loading && results.length === 0 && query.trim().length >= 2 && (
            <p className="p-2 text-sm text-muted-foreground">No users found. An email address finds its account only when typed in full.</p>
          )}
          {!loading && results.map((user) => (
            <Pressable
              key={user.userId}
              className="w-full px-3 py-2 text-sm hover:bg-accent"
              onMouseDown={() => handleSelect(user)}
            >
              <span className="font-medium">{user.displayName}</span>
              <span className="ml-2 text-muted-foreground">{user.maskedEmail}</span>
            </Pressable>
          ))}
        </div>
      )}
    </div>
  );
}

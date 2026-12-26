'use client';

import { CheckCheck, ListX } from 'lucide-react';
import type { SuggestionDto } from '@asciidocollab/shared';
import { AppDialog } from '@/components/ui/app-dialog';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useWaitingSuggestions, type WaitingSuggestions } from '@/hooks/use-waiting-suggestions';
import { SuggestionCard } from './suggestion-card';
import { useSuggestionDecisions } from './suggestion-decisions';

/** A decision on many suggestions at once that a person is asked to look at first. */
export interface DecideAllQuestion {
  /** What happens to them. */
  verdict: 'accept' | 'reject';
  /** The file they are in, or null for the whole project. */
  fileId: string | null;
}

/** Properties for {@link DecideAllDialog}. */
export interface DecideAllDialogProperties {
  /** What is asked. */
  question: DecideAllQuestion;
  /** Closes the question, decided or not. */
  onClose: () => void;
}

/** Tells which suggestions a verdict can still reach. */
const REACHES: Readonly<Record<DecideAllQuestion['verdict'], (suggestion: SuggestionDto) => boolean>> = {
  accept: ({ outcome }) => outcome === 'OPEN',
  reject: ({ outcome }) => outcome !== 'ACCEPTING',
};

/** What each verdict is called on the button. */
const VERBS = { accept: 'Accept', reject: 'Reject' } as const;

function whyNot(waiting: WaitingSuggestions, reached: number, verdict: DecideAllQuestion['verdict'], busy: boolean): string | false {
  if (waiting.kind === 'loading') return 'Wait until the list has loaded';
  if (waiting.kind === 'error') return 'The list could not be read';
  if (waiting.kind === 'too-many') return 'Too many to show at once; decide file by file';
  if (reached === 0) return `No suggestions to ${verdict}`;
  return busy && 'Another decision is on its way';
}

function leftOut(verdict: DecideAllQuestion['verdict'], count: number): string {
  const what = count === 1 ? '1 suggestion' : `${count} suggestions`;
  return verdict === 'accept'
    ? `${what} not listed: outdated, or being accepted by somebody else.`
    : `${what} not listed: being accepted by somebody else.`;
}

/**
 * Shows every suggestion of a file or of the whole project and accepts or rejects them together. The
 * button works only on the complete list, which stays as it is while the dialog is open; the versions
 * shown are what is sent, so the server leaves alone whatever changed since.
 *
 * @param props - What is asked and what closes it.
 * @returns The open dialog.
 */
export function DecideAllDialog({ question: { verdict, fileId }, onClose }: DecideAllDialogProperties) {
  const { projectId, busy, accept, reject } = useSuggestionDecisions();
  const { waiting, reload } = useWaitingSuggestions(projectId, fileId);
  const all = waiting.kind === 'ready' ? waiting.suggestions : [];
  const reached = all.filter((suggestion) => REACHES[verdict](suggestion));
  const place = fileId === null ? 'the whole project' : 'this file';
  const reason = whyNot(waiting, reached.length, verdict, busy);

  const decide = () => {
    void (verdict === 'accept' ? accept(reached) : reject(reached));
    onClose();
  };

  const wording =
    verdict === 'accept'
      ? ({ icon: CheckCheck, description: 'Text changes can be undone right after; new files and images cannot.' } as const)
      : ({
          icon: ListX,
          tone: 'destructive',
          description: fileId === null ? 'The files stay as they are.' : 'The file stays as it is.',
          risk: 'The suggestions listed are removed, and this cannot be undone.',
        } as const);

  return (
    <AppDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="lg"
      body="fill"
      dismissal="escape"
      title={`${VERBS[verdict]} all suggestions in ${place}?`}
      {...wording}
      error={waiting.kind === 'error' ? 'Could not read the suggestions.' : null}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {waiting.kind === 'error' && (
            <Button variant="outline" onClick={reload}>
              Try again
            </Button>
          )}
          <Button variant={verdict === 'accept' ? 'default' : 'destructive'} disabledReason={reason} onClick={decide}>
            {reached.length === 0 ? `${VERBS[verdict]} all` : `${VERBS[verdict]} ${reached.length}`}
          </Button>
        </>
      }
      data-testid="decide-all"
    >
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {waiting.kind === 'loading' && 'Loading every suggestion…'}
        {waiting.kind === 'too-many' && `${waiting.total} items wait in the project, too many to show at once. Decide file by file.`}
        {waiting.kind === 'ready' && all.length === 0 && 'No suggestions wait for a decision.'}
        {all.length > reached.length && leftOut(verdict, all.length - reached.length)}
      </p>
      {reached.length > 0 && (
        <ScrollArea className="min-h-32 flex-1" tabIndex={0} aria-label="Suggestions" role="region">
          <ul className="flex flex-col gap-2">
            {reached.map((suggestion) => (
              <li key={suggestion.id} className="[content-visibility:auto]">
                <SuggestionCard suggestion={suggestion} showFile withDecisions={false} />
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
    </AppDialog>
  );
}

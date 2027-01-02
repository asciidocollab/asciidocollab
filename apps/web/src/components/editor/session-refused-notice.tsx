'use client';

import Link from 'next/link';
import type { GitOperationKind } from '@asciidocollab/shared';
import { Button } from '@/components/ui/button';
import { CopyTextButton } from '@/components/editor/copy-text-button';
import { isProjectEnd, isSessionEnd } from '@/lib/collab/session-end';
import type { SessionRefusal } from '@/hooks/use-collab-document';

interface SessionRefusedNoticeProperties {
  /** Why the server turned the editing session away. */
  refusal: SessionRefusal;
  /** What git is doing, or null when that is not known (yet). */
  operationKind: GitOperationKind | null;
  /** True when the operation is paused on conflicts that somebody has to decide about. */
  awaitsDecision: boolean;
  /** True when this page still holds typing that could not be sent before the session ended. */
  keepsTyping: boolean;
  /** Reads the text on this page, for copying it when nothing can save it; left out when there is none. */
  getText?: () => string;
  /** Opens the conflicts; left out for people who may not resolve them. */
  onOpenConflicts?: () => void;
}

/** Said of a file whose text is missing: what is wrong, what happens by itself, and what can be done. */
export const MISSING_TEXT = [
  'The text of this file is not on the server at the moment.',
  'This file is read-only; the page keeps trying, and editing returns by itself.',
  'If this lasts, ask an administrator to check the project storage.',
  'The file can also be deleted and created again.',
].join(' ');

/** Names the operation the way it starts a sentence. */
function operationName(kind: GitOperationKind | null): string {
  switch (kind) {
    case 'PULL': {
      return 'A pull';
    }
    case 'BRANCH_SWITCH': {
      return 'A branch switch';
    }
    case 'IMPORT': {
      return 'An import';
    }
    default: {
      return 'A git operation';
    }
  }
}

/** What is said of every refusal that does not depend on what git is doing. */
const EXPLANATIONS: Readonly<Record<Exclude<SessionRefusal, 'git-operation'>, string>> = {
  'file-deleted': 'This file was deleted. Nothing in it can be edited or saved any more.',
  'project-deleted': 'This project was deleted. Nothing in it can be edited or saved any more.',
  'no-access': 'You no longer have access to this project. Nothing in it can be edited or saved from here any more.',
  'signed-out': 'You are signed out. This file is read-only; sign in again in another tab, and editing returns by itself.',
  'other-user': 'Somebody else is signed in in this browser now. This file is read-only; sign in again in another tab, and editing returns by itself.',
  'access-changed': 'Your access to this project is being checked. This file is read-only for a moment.',
  'not-accepted':
    'The collaboration server is not accepting this editing session. This file is read-only; the page keeps trying, and editing returns by itself.',
  'text-missing': MISSING_TEXT,
};

function explain({ refusal, operationKind, awaitsDecision, onOpenConflicts }: SessionRefusedNoticeProperties): string {
  if (refusal !== 'git-operation') return EXPLANATIONS[refusal];
  const operation = operationName(operationKind);
  if (!awaitsDecision) {
    return `${operation} is running. This file is read-only until it finishes, then editing returns by itself.`;
  }
  const decider = onOpenConflicts ? '' : ' An editor of the project has to make it.';
  return `${operation} is waiting for a decision about its conflicts.${decider} This file is read-only until then, and editing returns by itself.`;
}

/**
 * Tells somebody who opened a file why they cannot type in it right now and what ends that. Nothing
 * here needs a reload: the page asks for the editing session again until it gets one. A deletion and
 * the end of somebody's access are final: a file's text can still be copied, and a project's page leads back to the other projects.
 */
export function SessionRefusedNotice(properties: SessionRefusedNoticeProperties) {
  const { refusal, awaitsDecision, keepsTyping, getText, onOpenConflicts } = properties;
  const isGone = isSessionEnd(refusal);
  // The text of a deleted file or a missing one is nowhere but on this page, whether or not the last of it was sent.
  const isOnlyHere = isGone || refusal === 'text-missing';
  const mayBeCopied = isOnlyHere || (keepsTyping && refusal !== 'git-operation');
  return (
    <>
      <span>
        {explain(properties)}
        {keepsTyping && !isGone && ' What you typed last is not saved yet: keep this page open and it is saved then.'}
        {keepsTyping && isGone && ' What you typed last was not saved.'}
        {isGone && getText && ' Copy the text if you still need it.'}
        {refusal === 'text-missing' && getText && ' Copy the text first: this page still has it.'}
      </span>
      {mayBeCopied && getText && <CopyTextButton getText={getText} />}
      {isProjectEnd(refusal) && (
        <Button asChild size="compact" variant="outline">
          <Link href="/dashboard">Back to projects</Link>
        </Button>
      )}
      {awaitsDecision && onOpenConflicts && (
        <Button size="compact" variant="outline" opens="dialog" onClick={onOpenConflicts}>Open conflicts</Button>
      )}
    </>
  );
}

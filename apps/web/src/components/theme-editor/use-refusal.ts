'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * Hold why a change was refused, for as long as what it is about stays the same. Another state of the file,
 * or another choice, is a new question that the old answer says nothing of.
 *
 * @param about - The file as it is read now, and what is chosen.
 * @returns The words to show, if any, and what sets or takes them away.
 */
export function useRefusal(...about: readonly unknown[]): readonly [string | undefined, (text: string | undefined) => void] {
  const [refusal, setRefusal] = useState<{ readonly text: string; readonly about: readonly unknown[] }>();
  const latest = useRef(about);
  latest.current = about;
  const refuse = useCallback((text: string | undefined) => setRefusal(text === undefined ? undefined : { text, about: latest.current }), []);
  const isCurrent = refusal?.about.every((part, index) => Object.is(part, about[index])) === true;
  return [isCurrent ? refusal?.text : undefined, refuse];
}

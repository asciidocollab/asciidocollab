import { useSyncExternalStore } from 'react';

/** The app is dark where its root element says so, whoever set it. */
function readIsDark(): boolean {
  return document.documentElement.classList.contains('dark');
}

/** Calls back when the classes of the root element change. */
function followRoot(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/**
 * Follows whether the app is shown dark, for a part of it that its stylesheets do not reach.
 *
 * @returns Whether it is dark now.
 */
export function useIsDark(): boolean {
  return useSyncExternalStore(followRoot, readIsDark, () => false);
}

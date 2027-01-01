/**
 * Notes what the page shows beside an answer, after every change of the page while the answer is there.
 * A wait would see only the last state, so it cannot tell that two things appeared one after the other.
 *
 * @param answer - Finds the answer, or null while it is not there.
 * @param beside - Reads what should have appeared together with it.
 * @returns Ends the watch and gives each different thing that was read, in order.
 */
export function watchBeside(answer: () => Element | null, beside: () => string | null): () => (string | null)[] {
  const seen = new Set<string | null>();
  const observer = new MutationObserver(() => {
    if (answer() !== null) seen.add(beside());
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  return () => {
    observer.disconnect();
    return [...seen];
  };
}

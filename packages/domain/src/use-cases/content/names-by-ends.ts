/**
 * Looks names up by how they start and end. A document can ask for thousands of such pairs, and a project can have
 * thousands of files, so that not each is compared with each.
 *
 * @param ends - How a name starts and ends that is meant, as far as that is known.
 * @returns Says of a name whether it is one of them.
 */
export function namesByEnds(ends: ReadonlyArray<readonly [start: string, end: string]>): (name: string) => boolean {
  const byStart = new Map<string, Set<string>>();
  for (const [start, end] of ends) {
    const known = byStart.get(start);
    if (known === undefined) byStart.set(start, new Set([end]));
    else known.add(end);
  }
  const lengthsOf = (texts: Iterable<string>): number[] => [...new Set([...texts].map(({ length }) => length))];
  const starts = lengthsOf(byStart.keys());
  const endLengths = new Map([...byStart].map(([start, known]) => [start, lengthsOf(known)]));
  return (name) => starts.some((length) => {
    const start = name.slice(0, length);
    const known = byStart.get(start);
    return known !== undefined && endLengths.get(start)?.some((size) => size <= name.length && known.has(name.slice(name.length - size))) === true;
  });
}

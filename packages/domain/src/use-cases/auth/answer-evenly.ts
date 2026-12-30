/**
 * Waits until a fixed time has passed since the work of a request began. Work that depends on whether an
 * account exists then takes the same time in both cases, as long as it is shorter than that.
 *
 * @param startedAt - When the work began, in milliseconds.
 * @param durationMs - How long the request takes at least from there.
 * @returns A promise that resolves at that time, or at once when it has passed.
 */
export async function waitOutDelay(startedAt: number, durationMs: number): Promise<void> {
  const remaining = durationMs - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

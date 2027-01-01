import { ApiError, isRetriableStatus } from '@/lib/api/transport';

/** The wait after the first failure, and the longest one as the waits double. */
const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 60_000;

/**
 * Asks the server at once, and again with growing waits while it cannot be reached or cannot answer now. A refusal
 * that asking again does not change, such as a missing file, ends it.
 *
 * @param ask - Sends the request.
 * @param onAnswer - Receives the answer, once at most.
 * @returns Stops asking; an answer still on its way is ignored from then on.
 */
export function askUntilAnswered<T>(ask: () => Promise<T>, onAnswer: (answer: T) => void): () => void {
  let isOver = false;
  let wait = FIRST_WAIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = async (): Promise<void> => {
    let answer: T;
    try {
      answer = await ask();
    } catch (error) {
      if (isOver || (error instanceof ApiError && !isRetriableStatus(error.status))) return;
      timer = setTimeout(() => void attempt(), wait);
      wait = Math.min(wait * 2, LONGEST_WAIT_MS);
      return;
    }
    if (!isOver) onAnswer(answer);
  };
  void attempt();
  return () => {
    isOver = true;
    clearTimeout(timer);
  };
}

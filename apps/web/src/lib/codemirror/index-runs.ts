import { createMaxWaitDebounce } from '@/lib/max-wait-debounce';

/** How long a pause has to be for a run to start, and how long one waits for a pause, in ms. */
const PAUSE = 250;
const LONGEST_WAIT = 1000;

type Waiting = (isComplete: boolean) => void;

/** Decides when the index of a project is made: one run at a time, and none for a state that is over. */
export class IndexRuns {
  private readonly pause = createMaxWaitDebounce(PAUSE, LONGEST_WAIT);
  /** Belongs to the newest run. */
  private newest = new AbortController();
  private isRunning = false;
  private isAskedAgain = false;
  private isClosed = false;
  /** Those who wait for the run that is going, and those who wait for one that starts later. */
  private waiting: Waiting[] = [];
  private waitingForNext: Waiting[] = [];

  /** @param work - Makes the index. It stops when its signal says that nobody wants it any more. */
  constructor(private readonly work: (signal: AbortSignal) => Promise<void>) {}

  /** Something changed: a run follows after a pause, or after a second without one. */
  ask(): void {
    if (!this.isClosed) this.pause.schedule(() => this.askNow());
  }

  private askNow(): void {
    if (this.isRunning) this.isAskedAgain = true;
    else this.start();
  }

  /**
   * Waits for a run that starts from now on, and so finds all there is now.
   *
   * @returns False when it failed, or the page was closed.
   */
  fresh(): Promise<boolean> {
    if (this.isClosed) return Promise.resolve(false);
    const run = new Promise<boolean>((resolve) => {
      this.waitingForNext.push(resolve);
    });
    if (!this.isRunning) this.start();
    return run;
  }

  /** The index is one of something else from now on, so the run that is going is given up. */
  restart(): void {
    if (!this.isClosed) this.start();
  }

  /** Nobody needs the index any more. */
  close(): void {
    this.isClosed = true;
    this.pause.cancel();
    this.newest.abort();
    this.tell([...this.waiting.splice(0), ...this.waitingForNext.splice(0)], false);
  }

  private start(): void {
    this.pause.cancel();
    this.newest.abort();
    const mine = new AbortController();
    this.newest = mine;
    this.isRunning = true;
    this.isAskedAgain = false;
    // Whoever waited for a run that is given up goes on with this one.
    this.waiting.push(...this.waitingForNext.splice(0));
    const end = (isComplete: boolean): void => {
      if (mine.signal.aborted) return;
      this.isRunning = false;
      this.tell(this.waiting.splice(0), isComplete);
      if (this.waitingForNext.length > 0 || this.isAskedAgain) this.start();
    };
    // One that throws must not keep those after it from starting.
    this.work(mine.signal).then(() => end(true), () => end(false));
  }

  private tell(waiting: readonly Waiting[], isComplete: boolean): void {
    for (const resolve of waiting) resolve(isComplete);
  }
}

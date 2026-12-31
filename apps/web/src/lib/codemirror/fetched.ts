/** How long a file or the file tree may take to arrive, in ms. */
export const LOAD_LIMIT = 20_000;

/** How long nothing asks again for something that failed, in ms. */
export const WAIT_AFTER_FAILURE = 30_000;

/** How many requests run at once, not counting as many that have reached half of their time. */
const LOADS_AT_ONCE = 6;

/**
 * What a request brought. `none` is an answer too: there is no such file, or not for this person. With `withheld` the
 * one known stays, as it may be back. After `refused` nothing else is asked for either, as whoever asks is not signed in
 * any more; see {@link Access}.
 */
export type Loaded<T> = { readonly kind: 'here'; readonly value: T } | { readonly kind: 'none' | 'withheld' | 'failed' | 'refused' };

const FAILED = { kind: 'failed' } as const;

/** Nothing came until the time was up. */
const SILENT = { kind: 'silent' } as const;

/**
 * Whether the server knows who asks. Once it has refused, one request goes out as a trial, at most one in half a minute
 * unless somebody waits; one may have signed in again in another tab.
 */
export class Access {
  /** When the next trial may go out, or null while nothing is refused. */
  nextTrial: number | null = null;

  /** Whether the last answer was a refusal. */
  get isRefused(): boolean {
    return this.nextTrial !== null;
  }

  /** Somebody waits, so the next trial goes out at once. */
  tryNow(): void {
    if (this.isRefused) this.nextTrial = 0;
  }

  /**
   * The server has answered a request, or a trial.
   *
   * @param kind - What it said. One that failed says nothing.
   */
  answered(kind: Loaded<unknown>['kind']): void {
    this.nextTrial = kind === 'refused' || kind === 'failed' ? Date.now() + WAIT_AFTER_FAILURE : null;
  }
}

/** One round of requests, and what has become of it. */
interface Round {
  /** How many requests were answered, whatever the answer was. */
  answers: number;
  /** Ends when nobody wants it any more, or a request ran out of time while no other was answered. */
  readonly end: AbortController;
}

/** Waits for a request until it is over or half of its time is. Returns whether it is over. */
function isSoonOver(request: Promise<void>): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), LOAD_LIMIT / 2);
    void request.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Waits for a request, but not longer than the limit, and not once nobody wants it any more.
 *
 * @param load - Makes it, and stops when its signal says so.
 * @param signal - Says that nobody wants it any more.
 * @returns What it brought.
 */
function withLimit<T>(load: (signal: AbortSignal) => Promise<Loaded<T>>, signal: AbortSignal): Promise<Loaded<T> | typeof SILENT> {
  const own = new AbortController();
  return new Promise((resolve) => {
    const end = (loaded: Loaded<T> | typeof SILENT): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', giveUp);
      resolve(loaded);
    };
    const giveUp = (): void => {
      own.abort();
      end(SILENT);
    };
    const timer = setTimeout(giveUp, LOAD_LIMIT);
    signal.addEventListener('abort', giveUp, { once: true });
    load(own.signal).then(end, () => end(FAILED));
  });
}

/**
 * Things from the server, such as the texts of files, as far as it has sent them. An old one stays until the new one
 * is here.
 */
export class Fetched<T> {
  /** Counts how often something came that was not known. */
  revision = 0;
  private readonly known = new Map<string, T | null>();
  private readonly stale = new Set<string>();
  /** What the last request for did not bring, with the time from which it may be asked for again. */
  private readonly failed = new Map<string, number>();
  /** Counts what is told about each one, to see whether it changed while it was loading. */
  private readonly changes = new Map<string, number>();
  private allChanges = 0;
  private questions = 0;
  /** The question whose answer is known. */
  private readonly answered = new Map<string, number>();
  /** When each was last asked for. */
  private readonly askedAt = new Map<string, number>();

  /**
   * @param load - Asks the server for one of them.
   * @param access - Whether it lets this person read, shared by all that is asked for.
   */
  constructor(private readonly load: (id: string, signal: AbortSignal) => Promise<Loaded<T>>, private readonly access = new Access()) {}

  /**
   * The newest that is known of one.
   *
   * @param id - Says which.
   * @returns It, or null when there is none or it has not come yet.
   */
  get(id: string): T | null {
    return this.known.get(id) ?? null;
  }

  /**
   * One has changed. The server is there, as it said so.
   *
   * @param id - Says which.
   */
  changed(id: string): void {
    this.changes.set(id, this.changesOf(id) + 1);
    this.stale.add(id);
    if (this.failed.has(id)) this.failed.set(id, 0);
  }

  /** Any may have changed. A server that does not answer is not asked more often for it. */
  allChanged(): void {
    this.allChanges++;
    for (const id of this.known.keys()) this.stale.add(id);
  }

  /** What failed may be asked for again at once: the stream is open again, or somebody waits. */
  tryAgain(): void {
    this.access.tryNow();
    for (const id of this.failed.keys()) this.failed.set(id, 0);
  }

  /**
   * Takes over what is newer than all the server has.
   *
   * @param id - Says which.
   * @param value - What it is now.
   */
  put(id: string, value: T): void {
    this.known.set(id, value);
    this.stale.delete(id);
    this.failed.delete(id);
    this.answered.set(id, ++this.questions);
  }

  /**
   * Whether one has to be asked for.
   *
   * @param id - Says which.
   * @returns False also while it is too early to ask again.
   */
  needs(id: string): boolean {
    return this.isOld(id) && (this.access.nextTrial ?? this.failed.get(id) ?? 0) <= Date.now();
  }

  /**
   * Whether the last request for one brought nothing or can not be made, so that what is known of it can be old.
   *
   * @param id - Says which.
   * @returns False also for one that was never asked for, unless nothing can be.
   */
  hasFailed(id: string): boolean {
    return this.failed.has(id) || (this.access.isRefused && this.isOld(id));
  }

  /**
   * When to ask again for what could not be had.
   *
   * @param ids - Those that are wanted. Nobody asks for others.
   * @returns The time, which can be over by now, or null when there is nothing to ask for.
   */
  nextTry(ids: Iterable<string>): number | null {
    const old = [...ids].filter((id) => this.isOld(id));
    if (this.access.isRefused) return old.length === 0 ? null : this.access.nextTrial;
    const times = old.flatMap((id) => this.failed.get(id) ?? []);
    return times.length === 0 ? null : Math.min(...times);
  }

  /**
   * Asks for some of them.
   *
   * @param ids - Says which.
   * @param signal - Says that they are not wanted any more.
   * @returns Resolves once each is here, has failed, took too long or is not wanted any more. When the server is silent
   * the rest has failed as well, so that nobody waits for each of them in turn.
   */
  async fetch(ids: readonly string[], signal: AbortSignal): Promise<void> {
    // Some that hang must not keep the others from their turn each time.
    const queue = ids.toSorted((one, other) => (this.askedAt.get(one) ?? 0) - (this.askedAt.get(other) ?? 0));
    const round: Round = { answers: 0, end: new AbortController() };
    const end = (): void => round.end.abort();
    if (signal.aborted) end();
    signal.addEventListener('abort', end, { once: true });
    const isTrial = this.access.isRefused;
    if (isTrial) await this.askFirst(queue, signal, round, isTrial);
    // Those that take long make room for as many others, which may well be answered. They are over when the next ones take long.
    const slow: Promise<void>[] = [];
    const askInTurn = async (): Promise<void> => {
      while (queue.length > 0 && !signal.aborted) {
        const request = this.askFirst(queue, signal, round, false);
        if (!(await isSoonOver(request))) slow.push(request);
      }
    };
    await Promise.all(Array.from({ length: LOADS_AT_ONCE }, askInTurn));
    await Promise.all(slow);
    signal.removeEventListener('abort', end);
  }

  private isOld(id: string): boolean {
    return !this.known.has(id) || this.stale.has(id);
  }

  private changesOf(id: string): number {
    return this.changes.get(id) ?? 0;
  }

  /** Asks for the first one that is left. */
  private async askFirst(queue: string[], signal: AbortSignal, round: Round, isTrial: boolean): Promise<void> {
    const id = queue.shift();
    if (id === undefined || signal.aborted) return;
    // What is refused may be asked for as soon as nothing is refused any more.
    if (round.end.signal.aborted || (this.access.isRefused && !isTrial)) this.failed.set(id, this.access.isRefused ? 0 : Date.now() + WAIT_AFTER_FAILURE);
    else await this.ask(id, signal, round, isTrial);
  }

  private async ask(id: string, signal: AbortSignal, round: Round, isTrial: boolean): Promise<void> {
    const before = [this.changesOf(id), this.allChanges, round.answers];
    const question = ++this.questions;
    this.askedAt.set(id, Date.now());
    const answer = await withLimit((own) => this.load(id, own), round.end.signal);
    // Whoever comes next asks again, and makes the trial if this was one.
    if (signal.aborted) return;
    if (answer.kind !== 'silent') round.answers++;
    else if (round.answers === before[2]) round.end.abort();
    const loaded = answer.kind === 'silent' ? FAILED : answer;
    if (isTrial || loaded.kind === 'refused') this.access.answered(loaded.kind);
    // Something newer is known by now.
    if (question < (this.answered.get(id) ?? 0)) return;
    if (loaded.kind !== 'here' && loaded.kind !== 'none') {
      this.failed.set(id, loaded.kind === 'refused' ? 0 : Date.now() + WAIT_AFTER_FAILURE);
      return;
    }
    const value = loaded.kind === 'here' ? loaded.value : null;
    if (this.known.get(id) !== value) this.revision++;
    this.known.set(id, value);
    this.answered.set(id, question);
    this.failed.delete(id);
    // One that has changed while it was loading is newer than the one before, but perhaps not the last one.
    if (before[0] === this.changesOf(id) && before[1] === this.allChanges) this.stale.delete(id);
    else this.stale.add(id);
  }
}

/** Which bytes a stored file holds, as far as the file system tells without reading them. */
export interface FileStamp {
  /** Another one after each write, unless the clock of the file system stood still in between. */
  readonly value: string;
  /** The later of the last changes to its bytes and to the file itself, in ms since the epoch. */
  readonly changedAt: number;
  /** How many bytes it holds. */
  readonly size: number;
}

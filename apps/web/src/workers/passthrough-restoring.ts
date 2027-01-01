import { AbstractNode } from 'asciidoctor';
import { broughtTextAt, LONG, type BroughtText } from './brought-text';
import { wrapEngineMethod } from './engine-method';

/** The place of a passthrough in a text: its number between the two marks of Asciidoctor. */
const PLACE_RE = /\u0096(\d+)\u0097/g;

/** What Asciidoctor writes for a passthrough it cannot find. */
const UNRESOLVED = '??pass??';

/** How many passthroughs may stand within each other. By hand one writes two or three. */
const MAX_DEPTH = 10;

/** Follows the passthroughs that are put back into one text. */
class RestoredPassthroughs {
  /** Those the present place stands in. */
  private readonly around = new Set<number>();
  /** How many characters each has that came back before. */
  private readonly lengths = new Map<number, number>();

  /**
   * Starts before the first one.
   *
   * @param brought - Counts those that come back again with all other text that the document brings in.
   */
  constructor(private readonly brought: BroughtText) {}

  /** Puts one back with the given function, or leaves it out where it holds itself or has no room. */
  async putBack(number: number, restore: () => unknown): Promise<string> {
    if (this.around.has(number) || this.around.size === MAX_DEPTH || !this.hasRoomFor(number)) return UNRESOLVED;
    this.around.add(number);
    try {
      const text = String(await restore());
      this.lengths.set(number, text.length);
      return text;
    } finally {
      this.around.delete(number);
    }
  }

  /** The first time it is the text of the author. Each further time takes work, however short it is. */
  private hasRoomFor(number: number): boolean {
    const length = this.lengths.get(number);
    return length === undefined || this.brought.take(Math.max(length, LONG));
  }
}

/**
 * Makes Asciidoctor put each passthrough back within limits. One that stands in itself is left out, and so is one that
 * comes back again when the document has no more room for that. It shows as one that Asciidoctor cannot find.
 *
 * Has to run once, before the first document is loaded.
 *
 * @throws {TypeError} When Asciidoctor puts passthroughs back in another way than the one this replaces.
 */
export function limitPassthroughs(): void {
  // Asciidoctor asks for the passthroughs within one at the same node, before it goes on with the next.
  const inWork = new WeakMap<object, RestoredPassthroughs>();

  wrapEngineMethod(AbstractNode, 'restorePassthroughs', (original) => {
    /** Lets Asciidoctor put each back by itself, in order, so that counters and footnotes in them count in order. */
    const restoreEach = async (node: object, text: string, restored: RestoredPassthroughs): Promise<string> => {
      let result = '';
      let end = 0;
      for (const { 0: mark, 1: number, index } of text.matchAll(PLACE_RE)) {
        result += text.slice(end, index);
        result += await restored.putBack(Number(number), () => Reflect.apply(original, node, [mark]));
        end = index + mark.length;
      }
      return result + text.slice(end);
    };

    return async function restorePassthroughs(text) {
      const outer = inWork.get(this);
      if (outer !== undefined) return restoreEach(this, String(text), outer);
      const restored = new RestoredPassthroughs(broughtTextAt(this));
      inWork.set(this, restored);
      try {
        return await restoreEach(this, String(text), restored);
      } finally {
        inWork.delete(this);
      }
    };
  });
}

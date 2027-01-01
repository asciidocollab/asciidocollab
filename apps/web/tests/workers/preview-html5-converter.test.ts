import { PreviewHtml5Converter } from '@/workers/preview-html5-converter';
import { projectPathOfImageSource } from '@/lib/asciidoc/image-source';

/** The stand-in engine's node factories, exposed by the mock below. */
interface FakeEngine {
  makeBlock: (attributes: Record<string, string>, documentAttributes: Record<string, string>) => FakeNode;
  makeInline: (target: string, type: string, documentAttributes: Record<string, string>) => FakeNode;
  makeDocument: (names: Array<string | number>, html: string, numbers: number[], attributes?: readonly string[]) => object;
}

/** What a test reads back from a stand-in node after a conversion. */
interface FakeNode {
  attributes: Record<string, string>;
  target?: string;
}

// The engine's own HTML converter writes an image address as Asciidoctor's `webPath` does: the
// `imagesdir` in effect (the node's own, else the document's) joined in front, spaces as `%20`, and
// nothing else escaped. The nodes answer `getAttribute` with the same node-then-document fallback.
jest.mock('asciidoctor', () => {
  class Node {
    constructor(
      public attributes: Record<string, string>,
      private readonly documentAttributes: Record<string, string>,
    ) {}

    getAttribute(name: string, fallback: unknown = null, inherit: unknown = null): unknown {
      const own = this.attributes[name];
      if (own !== undefined) return own;
      const inherited = inherit ? this.documentAttributes[name] : undefined;
      return inherited ?? fallback;
    }

    hasAttribute(name: string): boolean {
      return name in this.attributes;
    }

    setAttribute(name: string, value: string): boolean {
      this.attributes[name] = value;
      return true;
    }

    removeAttribute(name: string): unknown {
      const value = this.attributes[name];
      delete this.attributes[name];
      return value;
    }
  }
  class Block extends Node {}
  class Inline extends Node {
    constructor(
      public target: string,
      public type: string,
      documentAttributes: Record<string, string>,
    ) {
      super({}, documentAttributes);
    }
  }
  const address = (node: Node, target: unknown): string => {
    const directory = node.getAttribute('imagesdir', null, true);
    const joined = typeof directory === 'string' && directory !== '' ? `${directory}/${String(target)}` : String(target);
    return joined.replaceAll(' ', '%20');
  };
  class Document {
    constructor(
      public footnotes: Array<{ index: string | number }>,
      public html: string,
      public numbers: number[],
      private readonly names: readonly string[],
    ) {}

    hasAttribute(name: string): boolean {
      return this.names.includes(name);
    }

    isNotitle(): boolean {
      return this.hasAttribute('notitle');
    }

    isNoheader(): boolean {
      return this.hasAttribute('noheader');
    }

    isNested(): boolean {
      return false;
    }

    content(): string {
      return this.html;
    }
  }
  class Html5Converter {
    // Asciidoctor numbers a footnote while it converts the text of the first place that uses it.
    async convert_embedded(node: Document | string): Promise<string> {
      if (typeof node === 'string') return node;
      for (const [index, number] of node.numbers.entries()) node.footnotes[index]!.index = number;
      const title = node.hasAttribute('title') && !node.isNotitle() ? ['title'] : [];
      return [...title, ...['manpurpose', 'toc'].filter((name) => node.hasAttribute(name)), node.content()].join(' ');
    }

    async convert_image(node: Block): Promise<string> {
      return `<img src="${address(node, node.getAttribute('target'))}">`;
    }

    async convert_inline_image(node: Inline): Promise<string> {
      return `<img src="${address(node, node.target)}">`;
    }
  }
  return {
    __esModule: true,
    Block,
    Document,
    Inline,
    Html5Converter,
    makeBlock: (attributes: Record<string, string>, documentAttributes: Record<string, string>) =>
      new Block(attributes, documentAttributes),
    makeInline: (target: string, type: string, documentAttributes: Record<string, string>) =>
      new Inline(target, type, documentAttributes),
    makeDocument: (names: Array<string | number>, html: string, numbers: number[], attributes: readonly string[] = []) =>
      new Document(names.map((index) => ({ index })), html, numbers, attributes),
  };
});

const engine = jest.requireMock<FakeEngine>('asciidoctor');

/** The address in an `<img>` the converter wrote. */
function sourceOf(html: string): string {
  return /src="([^"]*)"/.exec(html)?.[1] ?? '';
}

/** What Asciidoctor writes for the number of a footnote until it knows it. */
const name = (index: number): string => `\u{1}\u{1}fn:${index}\u{1}\u{1}`;

describe('PreviewHtml5Converter', () => {
  const converter = new PreviewHtml5Converter('html5');

  it.each([
    // Real Asciidoctor.js 4.4.0 writes these same addresses through this converter.
    ['50% off%20.png', 'pics/50%25%20off%2520.png', null],
    ['50% off .png', 'pics/50%25%20off%20.png', 'pics/50% off .png'],
    ['x%zz%20y.png', 'pics/x%25zz%2520y.png', null],
    ['a b.png', 'pics/a%20b.png', 'pics/a b.png'],
    ['a%20b.png', 'pics/a%20b.png', 'pics/a b.png'],
    // A quote or an angle bracket would end the `src` attribute or the tag the engine copies the target into.
    ['the "best" shot.png', 'pics/the%20%22best%22%20shot.png', 'pics/the "best" shot.png'],
    ['a<b>.png', 'pics/a%3Cb%3E.png', 'pics/a<b>.png'],
    ['50% "x".png', 'pics/50%25%20%22x%22.png', 'pics/50% "x".png'],
  ])('writes block image %s as %s, which reads back as %s', async (target, source, path) => {
    const node = engine.makeBlock({ target }, { imagesdir: 'pics' });
    const html = await converter.convert_image(node);
    expect(sourceOf(html)).toBe(source);
    expect(projectPathOfImageSource(sourceOf(html))).toBe(path);
    expect(node.attributes).toEqual({ target });
  });

  it("puts back the block's own imagesdir after converting", async () => {
    const node = engine.makeBlock({ target: '50% off%20.png', imagesdir: 'own' }, { imagesdir: 'pics' });
    expect(sourceOf(await converter.convert_image(node))).toBe('own/50%25%20off%2520.png');
    expect(node.attributes).toEqual({ target: '50% off%20.png', imagesdir: 'own' });
  });

  it('writes an inline image the same way and puts its target back', async () => {
    const node = engine.makeInline('50% off%20.png', 'image', { imagesdir: '50% pics' });
    const html = await converter.convert_inline_image(node);
    expect(sourceOf(html)).toBe('50%25%20pics/50%25%20off%2520.png');
    expect(projectPathOfImageSource(sourceOf(html))).toBeNull();
    expect(node.target).toBe('50% off%20.png');
    expect(node.attributes).toEqual({});
  });

  it('leaves an icon to the engine', async () => {
    const node = engine.makeInline('50% off%20', 'icon', {});
    expect(sourceOf(await converter.convert_inline_image(node))).toBe('50%%20off%20');
  });

  it('writes the number of a footnote wherever Asciidoctor left its name', async () => {
    const node = engine.makeDocument([name(0), name(1)], `a [${name(1)}] b [${name(0)}] c [${name(1)}] fn:1`, [1, 2]);
    expect(await converter.convert_embedded(node)).toBe('a [2] b [1] c [2] fn:1');
  });

  it('leaves the text of a document as it is when Asciidoctor has numbered every footnote', async () => {
    expect(await converter.convert_embedded(engine.makeDocument([name(0)], 'a [1] b [1]', [1]))).toBe('a [1] b [1]');
    expect(await converter.convert_embedded(engine.makeDocument([1], 'a [1] \u{1}\u{1}b', [1]))).toBe('a [1] \u{1}\u{1}b');
    expect(await converter.convert_embedded(engine.makeDocument([], 'a', []))).toBe('a');
  });

  it('writes nothing above the text when the document hides its header', async () => {
    const header = ['title', 'manpurpose', 'toc'];
    expect(await converter.convert_embedded(engine.makeDocument([], 'a', [], header))).toBe('title manpurpose toc a');
    expect(await converter.convert_embedded(engine.makeDocument([], 'a', [], [...header, 'noheader']))).toBe('a');
  });

  it('leaves what is no document to Asciidoctor', async () => {
    expect(await converter.convert_embedded('a')).toBe('a');
  });

  it('leaves an image it cannot read the target or the folder of to Asciidoctor', async () => {
    const withoutTarget = engine.makeBlock({}, { imagesdir: 'pics' });
    expect(sourceOf(await converter.convert_image(withoutTarget))).toBe('pics/null');
    const withoutFolder = engine.makeBlock({ target: '50% off%20.png' }, {});
    expect(sourceOf(await converter.convert_image(withoutFolder))).toBe('50%25%20off%2520.png');
    // The stand-in reads the folder of an inline image for any node, and one of the other kind is no such image.
    const inline = engine.makeInline('a.png', 'image', {});
    const block = engine.makeBlock({ target: 'a.png' }, {});
    expect(sourceOf(await converter.convert_image(inline))).toBe('null');
    expect(sourceOf(await converter.convert_inline_image(block))).toBe('undefined');
    expect(sourceOf(await converter.convert_inline_image(inline))).toBe('a.png');
  });
});

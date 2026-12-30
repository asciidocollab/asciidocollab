import { buildPreviewMermaidConfig } from '@/workers/shims/mermaid';
import { drawMermaid } from '@/workers/shims/mermaid-engine';

/** The SVG that the real engine draws. */
function draw(source: string): Promise<string> {
  return drawMermaid('test', source, buildPreviewMermaidConfig());
}

describe('pictures in a flowchart', () => {
  const decode = jest.fn();
  let size = { width: 400, height: 100 };

  beforeEach(() => {
    size = { width: 400, height: 100 };
    decode.mockReset().mockResolvedValue(undefined);
    Object.assign(globalThis, {
      Image: class {
        public src = '';
        public naturalWidth = size.width;
        public naturalHeight = size.height;
        public decode = () => decode(this.src);
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'Image');
  });

  it.each([
    ['its own size', '', 'width="400" height="100"'],
    ['its proportions to a width', ', w: 200', 'width="200" height="50"'],
    ['its proportions to a height', ', h: 50', 'width="200" height="50"'],
    ['the size its author gave', ', w: 30, h: 60', 'width="30" height="60"'],
  ])('gives a picture %s', async (_name, sides, expected) => {
    const markup = await draw(`flowchart LR\n  A@{ img: "data:image/png;base64,AA=="${sides} }`);

    expect(markup).toContain(expected);
  });

  it('loads a picture once', async () => {
    await draw("flowchart LR\n  A@{ img: 'data:image/png;base64,BB==' }\n  B@{ img: 'data:image/png;base64,BB==' }");
    await draw("flowchart TB\n  A@{ img: 'data:image/png;base64,BB==' }");

    expect(decode.mock.calls).toEqual([['data:image/png;base64,BB==']]);
  });

  it.each([
    ['with more after an unquoted address', 'A@{ img: https://x.test/b.png, w: 200 }', 'width="200" height="50"'],
    ['with a quoted key', 'A@{ "img": "https://x.test/c.png" }', 'width="400" height="100"'],
    ['over several lines', 'A@{\n    img: https://x.test/d.png\n    w: 200\n  }', 'width="200" height="50"'],
    ['in a subgraph', 'subgraph S\n    A@{ img: "https://x.test/e.png" }\n  end', 'width="400" height="100"'],
  ])('finds a picture %s', async (_name, node, expected) => {
    expect(await draw(`flowchart LR\n  ${node}`)).toContain(expected);
  });

  it('draws a picture that does not say its size as a square', async () => {
    size = { width: 0, height: 0 };

    expect(await draw('flowchart LR\n  A@{ img: "https://x.test/sizeless.svg" }')).toContain('width="80" height="80"');
  });

  it('measures every picture of a diagram, and names each one that cannot be loaded', async () => {
    decode.mockRejectedValue(new Error('blocked'));

    await expect(draw('flowchart LR\n  A@{ img: "https://x.test/1.png" }\n  B@{ img: "https://x.test/2.png" }')).rejects.toThrow(
      'The picture of a node cannot be loaded: https://x.test/1.png, https://x.test/2.png',
    );
  });

  it('measures the pictures of the diagrams that a flowchart holds', async () => {
    const markup = await draw(
      ['flowchart LR', 'A@{ img: "https://x.test/outer.png" }', ...['one', 'two'].map((name) => `mermaid ${name} {\nflowchart LR\n  B@{ img: "https://x.test/${name}.png" }\n}`)].join('\n'),
    );

    for (const name of ['outer', 'one', 'two']) expect(markup).toContain(`href="https://x.test/${name}.png"`);
    expect(decode).toHaveBeenCalledTimes(3);
  });

  it('leaves another fault for the drawing to report', async () => {
    await expect(draw('flowchart LR\n  A[img')).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();
  });

  it('says when a picture cannot be loaded, and tries again later', async () => {
    decode.mockRejectedValueOnce(new Error('blocked'));
    const source = 'flowchart LR\n  A@{ img: "https://x.test/a.png" }';

    await expect(draw(source)).rejects.toThrow('The picture of a node cannot be loaded: https://x.test/a.png');
    expect(await draw(source)).toContain('width="400"');
  });

  it('is not kept from drawing by a label that reads like a picture', async () => {
    decode.mockRejectedValue(new Error('blocked'));

    expect(await draw('flowchart LR\n  A["img: https://x.test/a.png"]')).toContain('>https://x.test/a.png<');
  });

  it.each([
    ['its own size', '', 4032, 3024, 'width="4000" height="3000"'],
    ['the size its author gave', ', w: 4400, h: 2200', 400, 100, 'width="4000" height="2000"'],
    ['the side that follows from the other', ', w: 1000', 100, 800, 'width="500" height="4000"'],
  ])('keeps the proportions when %s is too large', async (_name, sides, width, height, expected) => {
    size = { width, height };

    expect(await draw(`flowchart LR\n  A@{ img: "https://x.test/${width}.jpg"${sides} }`)).toContain(expected);
  });

  it.each([
    ['both sides', 'w: 200, h: 200', 'width="800" height="200"'],
    ['the width', 'w: 200', 'width="200" height="50"'],
  ])('keeps the proportions where its author asks for that and gives %s', async (_name, sides, expected) => {
    expect(await draw(`flowchart LR\n  A@{ img: "https://x.test/f.png", ${sides}, constraint: on }`)).toContain(expected);
  });

  it.each(['https://x.test/a.png?a=1&b="2"', 'data:image/svg+xml;base64,PHN2Zy8+', '//x.test/a.png', 'images/a b.png', "data:image/svg+xml,<svg xmlns='x'/>"])(
    'shows the picture at %s',
    async (address) => {
      const written = address.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

      expect(await draw(`flowchart LR\n  A@{ img: ${JSON.stringify(address)}, label: "L" }`)).toContain(`<image href="${written}"`);
    },
  );

  it('shows a picture with a long address', async () => {
    const address = `data:image/png;base64,${'A'.repeat(45_000)}`;

    const markup = await draw(`flowchart LR\n  A@{ img: "${address}" }`);
    expect(markup.includes(`<image href="${address}"`)).toBe(true);
  });

  it('does not load what is no picture, on a subgraph', async () => {
    decode.mockRejectedValue(new Error('blocked'));

    expect(await draw('flowchart LR\n  subgraph S\n    A\n  end\n  S@{ img: "https://x.test/bad" }')).toContain('>S<');
    expect(decode).not.toHaveBeenCalled();
  });
});

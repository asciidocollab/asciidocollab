import { buildPreviewMermaidConfig } from '@/workers/shims/mermaid';
import { loadMermaid } from '@/workers/shims/mermaid-engine';

/** The SVG that the real engine draws. */
async function draw(source: string): Promise<string> {
  const mermaid = await loadMermaid(source);
  mermaid.initialize(buildPreviewMermaidConfig());
  const { svg } = await mermaid.render('test', source);
  return svg;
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
});

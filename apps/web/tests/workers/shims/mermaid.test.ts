import type { InitializeConfig } from 'mermaid';

import type { ShimInput } from '@asciidocollab/asciidoc-pdf';

import {
  buildPreviewMermaidConfig,
  createMermaidShim,
  type MermaidRenderer,
} from '@/workers/shims/mermaid';

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>A</text></svg>';

const blockInput = (source: string): ShimInput => ({ source, params: {}, preferredFormat: 'svg' });

const constantRenderer: MermaidRenderer = async () => SAMPLE_SVG;

describe('mermaid diagram shim', () => {
  it('exposes the diagram-shim identity', () => {
    const shim = createMermaidShim(constantRenderer);
    expect(shim.kind).toBe('diagram');
    expect(shim.name).toBe('mermaid');
    expect(shim.version).toMatch(/\d/);
  });

  it('renders source to UTF-8 SVG bytes on success', async () => {
    const shim = createMermaidShim(constantRenderer);

    const output = await shim.render(blockInput('graph TD; A-->B'));

    expect(output.ok).toBe(true);
    if (output.ok) {
      expect(output.asset.format).toBe('svg');
      expect(output.asset.rasterFallback).toBe(false);
      expect(new TextDecoder().decode(output.asset.bytes)).toBe(SAMPLE_SVG);
    }
  });

  it('gives the PDF renderer only colours it can read', async () => {
    const shim = createMermaidShim(async () => '<svg><style>.edgeLabel rect{fill:rgba(232,232,232, 0.8);}</style></svg>');
    const output = await shim.render({ source: 'graph LR', params: {}, preferredFormat: 'svg' });
    if (!output.ok) throw new Error('expected a successful render');
    expect(new TextDecoder().decode(output.asset.bytes)).toContain('fill:#e8e8e8;fill-opacity:0.8;');
  });

  it('applies the strict security configuration, with plain colours', async () => {
    let captured: InitializeConfig | undefined;
    const capturingRenderer: MermaidRenderer = async (config) => {
      captured = config;
      return SAMPLE_SVG;
    };

    await createMermaidShim(capturingRenderer).render(blockInput('graph TD; A-->B'));

    expect(captured?.securityLevel).toBe('strict');
    // The PDF renderer reads neither CSS variables nor computed colours.
    expect(captured?.output?.cssVariables).toBe(false);
    expect(captured?.startOnLoad).toBe(false);
  });

  it.each([
    ['neo-dark', 'neo-dark'],
    ['nonsense', undefined],
    ['constructor', undefined],
    ['', undefined],
  ])('asks for the theme %j as %j', async (theme, expected) => {
    const seen: unknown[] = [];
    const shim = createMermaidShim(async (config) => {
      seen.push(config.theme);
      return SAMPLE_SVG;
    });

    await shim.render({ ...blockInput('graph TD; A-->B'), params: { theme } });

    expect([...seen, buildPreviewMermaidConfig(theme).theme]).toEqual([expected, expected]);
  });

  it('adds the settings of a configuration file, but none that would loosen it', async () => {
    const configs: InitializeConfig[] = [];
    const shim = createMermaidShim(async (config) => {
      configs.push(config);
      return SAMPLE_SVG;
    });
    for (const config of [
      '{"theme":"dark","securityLevel":"loose","startOnLoad":true,"output":{"cssVariables":true},"class":{"padding":3}}',
      '{"markdownAlwaysOn":false,"class":{"markdownAlwaysOn":true}}',
      'no JSON',
    ]) {
      await shim.render({ source: 'graph TD', params: { theme: 'forest', config }, preferredFormat: 'svg' });
    }

    const strict = { startOnLoad: false, securityLevel: 'strict', output: { cssVariables: false } };
    expect(configs).toEqual([
      { ...strict, theme: 'dark', class: { markdownAlwaysOn: true, padding: 3 }, swimlane: { markdownAlwaysOn: true } },
      { ...strict, theme: 'forest', markdownAlwaysOn: false, class: { markdownAlwaysOn: true }, swimlane: { markdownAlwaysOn: false } },
      { ...strict, theme: 'forest', class: { markdownAlwaysOn: true }, swimlane: { markdownAlwaysOn: true } },
    ]);
  });

  it.each([
    ['zenuml\n  title Reserving a book\n  Member->Catalogue: Reserve a book', 3],
    ['quadrantChart\n  x-axis Low --> High\n  quadrant-1 Expand', 3],
    ['treemap-beta\n"A"\n  "B": 3', 3],
    ['xychart-beta\n  title "Sales"\n  x-axis [a, b]\n  y-axis "Books"\n  bar [1, 2]', 5],
  ])('leaves no baseline to a renderer that knows only one of them, in %j', async (source, least) => {
    const output = await createMermaidShim().render(blockInput(source));

    const markup = output.ok ? new TextDecoder().decode(output.asset.bytes) : '';
    expect(markup).not.toMatch(/dominant-baseline="(?!auto)/);
    expect(markup.match(/<text dy="0\.\d+em"/g)?.length).toBeGreaterThanOrEqual(least);
  });

  it('hands the block source to the engine unchanged (inert data)', async () => {
    let seen: string | undefined;
    const shim = createMermaidShim(async (_config, source) => {
      seen = source;
      return SAMPLE_SVG;
    });
    const source = 'graph TD; A-->B';

    await shim.render(blockInput(source));

    expect(seen).toBe(source);
  });

  it('maps a render throw to a malformed-diagram diagnostic and never throws', async () => {
    const shim = createMermaidShim(async () => {
      throw new Error('parse boom');
    });

    const output = await shim.render(blockInput('not a diagram'));

    expect(output.ok).toBe(false);
    if (!output.ok) {
      expect(output.diagnostic.code).toBe('malformed-diagram');
      expect(output.diagnostic.message).toContain('boom');
    }
  });

  it('reports a non-Error render failure by its string form', async () => {
    const shim = createMermaidShim(async () => {
      throw 'the engine gave up';
    });

    const output = await shim.render(blockInput('graph TD; A-->B'));

    expect(output.ok).toBe(false);
    if (!output.ok) {
      expect(output.diagnostic.message).toBe('the engine gave up');
    }
  });
});

describe('preview mermaid configuration', () => {
  it('matches the export configuration so the preview is strict too, and looks like the PDF', async () => {
    let exportConfig: InitializeConfig | undefined;
    await createMermaidShim(async (config) => {
      exportConfig = config;
      return SAMPLE_SVG;
    }).render(blockInput('graph TD; A-->B'));

    expect(buildPreviewMermaidConfig()).toEqual(exportConfig);
    expect(buildPreviewMermaidConfig().securityLevel).toBe('strict');
  });
});

describe('mermaid diagram shim — bundled engine', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    jest.dontMock('mermaid');
  });

  it('initializes the real engine with the strict config and returns its SVG', async () => {
    const initialized: InitializeConfig[] = [];
    const renderCalls: string[][] = [];
    jest.doMock('mermaid', () => ({
      __esModule: true,
      default: {
        initialize: (config: InitializeConfig) => {
          initialized.push(config);
        },
        registerPlugins: () => undefined,
        render: async (id: string, source: string) => {
          renderCalls.push([id, source]);
          return { svg: SAMPLE_SVG };
        },
      },
    }));
    const { createMermaidShim: create } = await import('@/workers/shims/mermaid');

    const output = await create().render(blockInput('graph TD; A-->B'));

    expect(initialized).toHaveLength(1);
    expect(initialized[0].securityLevel).toBe('strict');
    expect(renderCalls[0][1]).toBe('graph TD; A-->B');
    expect(output.ok).toBe(true);
    if (output.ok) {
      expect(new TextDecoder().decode(output.asset.bytes)).toBe(SAMPLE_SVG);
    }
  });
});

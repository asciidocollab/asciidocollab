import {
  createDiagramsMathStage,
  detectMermaidBlocks,
  detectRenderableBlocks,
  type RenderableBlock,
} from '../../../src/pipeline/stages/diagrams-math';
import {
  cancellationToken,
  createDiagnosticsCollector,
  type AssetCachePort,
  type PipelineVfs,
  type StageContext,
} from '../../../src/pipeline/orchestrator';
import {
  createShimRegistry,
  type RenderShim,
  type ShimInput,
  type ShimOutput,
} from '../../../src/ports/shim';
import { GeneratedAssetCache, computeSourceHash } from '../../../src/cache/content-address';
import * as stemNotation from '../../../src/pipeline/stages/stem-notation';
import { MAX_PAGE_FORMAT_SOURCE_BYTES } from '../../../src/pipeline/document-size-limit';
import type { RenderRequest } from '../../../src/protocol';
import type { AssembledDocument, IncludeAssembler } from '../../../src/ports/include-assembler';

// ---------------------------------------------------------------------------
// The detector is the single source of truth for what the diagrams-math stage
// renders and hashes. These tests pin its contract directly, and — the crucial
// seam — prove that the `(source, params)` it reports for every block is
// byte-identical to what the stage feeds `computeSourceHash`, so the cache key
// can never drift between detection and rendering.
// ---------------------------------------------------------------------------

const ROOT_PATH = 'main.adoc';
const ROOT_VFS_PATH = `/project/${ROOT_PATH}`;
const GEN_PREFIX = '/project/.gen/';

const DIAGRAM_SHIM_VERSION = 'diagram-v1';
const MATH_SHIM_VERSION = 'math-v1';

function makeRequest(): RenderRequest {
  return {
    requestId: 'req-1',
    mode: 'export',
    optimize: false,
    snapshot: {
      files: {},
      binaryAssets: {},
      rootPath: ROOT_PATH,
      openPath: ROOT_PATH,
      fontPaths: [],
      attributes: {},
    },
  };
}

function makeVfs(): PipelineVfs {
  const store = new Map<string, Uint8Array>();
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return {
    writeFile: (path, bytes) => void store.set(path, bytes),
    readFile: (path) => store.get(path) ?? null,
    writeText: (path, content) => void store.set(path, enc.encode(content)),
    readText: (path) => {
      const bytes = store.get(path);
      return bytes === undefined ? null : dec.decode(bytes);
    },
    exists: (path) => store.has(path),
    remove: (path) => void store.delete(path),
    list: (prefix) => [...store.keys()].filter((key) => key.startsWith(prefix)),
  };
}

function makeCache(): AssetCachePort {
  const cache = new GeneratedAssetCache();
  return {
    get: (hash) => cache.get(hash),
    has: (hash) => cache.has(hash),
    set: (asset) => cache.set(asset.sourceHash, asset),
  };
}

const noopAssembler: IncludeAssembler = {
  assemble: (request): AssembledDocument => ({
    content: request.readFile(request.rootPath) ?? '',
    unresolved: [],
  }),
};

const enc = new TextEncoder();

function okSvg(): ShimOutput {
  return { ok: true, asset: { format: 'svg', bytes: enc.encode('svg'), rasterFallback: false } };
}

function fakeShim(kind: RenderShim['kind'], name: string, version: string): RenderShim {
  return {
    kind,
    name,
    version,
    render: (_input: ShimInput): Promise<ShimOutput> => Promise.resolve(okSvg()),
  };
}

interface ContextParts {
  ctx: StageContext;
  vfs: PipelineVfs;
}

function makeContext(document: string): ContextParts {
  const vfs = makeVfs();
  vfs.writeText(ROOT_VFS_PATH, document);
  const context: StageContext = {
    request: makeRequest(),
    readFile: () => vfs.readText(ROOT_VFS_PATH),
    vfs,
    shims: createShimRegistry([
      fakeShim('diagram', 'mermaid', DIAGRAM_SHIM_VERSION),
      fakeShim('math', 'mathjax', MATH_SHIM_VERSION),
    ]),
    includeAssembler: noopAssembler,
    cache: makeCache(),
    diagnostics: createDiagnosticsCollector(),
    cancellation: cancellationToken(() => false),
  };
  return { ctx: context, vfs };
}

/** A document covering every detectable shape plus the two that must be excluded. */
const REPRESENTATIVE_DOCUMENT = [
  '= Title',
  '',
  'A mermaid diagram with named and positional attributes:',
  '',
  '[mermaid,scale=2,frame]',
  '----',
  'graph TD; A-->B;',
  '----',
  '',
  'A stem math block:',
  '',
  '[stem]',
  '++++',
  'sqrt(4) = 2',
  '++++',
  '',
  String.raw`Inline stem:[x^2] and latexmath:[\alpha] on one line.`,
  '',
  'An unsupported engine that must be skipped, not detected:',
  '',
  '[plantuml]',
  '----',
  'Alice -> Bob',
  '----',
  '',
  'A verbatim listing whose inline math must stay literal:',
  '',
  '[source]',
  '----',
  'stem:[not_rendered] here',
  '----',
].join('\n');

/** Version the stage would key a record's asset under, given its family. */
function shimVersionFor(block: RenderableBlock): string {
  return block.category === 'diagram' ? DIAGRAM_SHIM_VERSION : MATH_SHIM_VERSION;
}

/** A diagram block with these attributes. */
function block(attributes: string): string {
  return `[${attributes}]\n----\nA\n----\n`;
}

describe('detectRenderableBlocks', () => {
  it('tells a mermaid diagram its theme: its own, the one the document sets, or the one it starts with', () => {
    const text = [block('mermaid'), ':mermaid-theme: forest\n', block('mermaid'), block('mermaid, theme="neo-dark"'), block('graphviz')].join('\n');

    expect(detectRenderableBlocks(text, { 'mermaid-theme': 'base@' }).map(({ params }) => params.theme)).toEqual(['base', 'forest', 'neo-dark', undefined]);
    expect(detectRenderableBlocks(block('mermaid'))[0].params).not.toHaveProperty('theme');
  });

  it.each([
    ['[theme=forest]\n', 'mermaid', 'forest'],
    ['[theme=forest]\n// why\n.Title\n\n', 'mermaid', 'forest'],
    ['[theme=forest]\n', 'mermaid,theme=neo', 'neo'],
    ['[theme=forest]\ntext\n\n', 'mermaid', 'dark'],
    ['', 'mermaid,title="a, theme=neo"', 'dark'],
    ['', 'mermaid,theme="{own}"', 'base'],
    ['', "mermaid,title=Bob's flow,theme=neo,alt=Ann's", 'neo'],
    ['', String.raw`mermaid,title="a \", b",theme=neo`, 'neo'],
    ['', 'mermaid,title="never closed,theme=neo', 'neo'],
    ['[theme=forest]\n:foo: bar\n:!gone:\n', 'mermaid', 'forest'],
    ['[theme=forest]\n:foo: one \\\n  two\n', 'mermaid', 'forest'],
    ['[theme=forest]\n////\ntext\n[theme=neo]\n----\ncode\n----\n////\n', 'mermaid', 'forest'],
    ['[theme=forest]\n----\n////\n----\n\n', 'mermaid', 'dark'],
    ['[theme=forest]\nifdef::backend-pdf[]\n[theme=neutral]\nendif::[]\n', 'mermaid', 'neutral'],
    ['[theme=forest]\nifndef::backend-pdf[]\n[theme=neutral]\n----\ncode\n----\nendif::[]\n', 'mermaid', 'forest'],
    ['[theme=forest]\nifdef::backend-pdf[[theme=neutral]]\n', 'mermaid', 'neutral'],
    ['[theme=forest]\nifdef::backend-html5[[theme=neutral]]\n', 'mermaid', 'forest'],
  ])('reads the theme from all the attribute lines of a block: %j before [%s]', (before, attributes, theme) => {
    const text = `:own: base\n:mermaid-theme: dark\n\n${before}${block(attributes)}`;

    expect(detectRenderableBlocks(text)[0].params.theme).toBe(theme);
  });

  it('names the configuration file of a mermaid diagram, which is no part of its params', () => {
    const text = [':mermaid-config: all.json\n', block('mermaid'), `[config=above.json]\n${block('mermaid')}`, block('mermaid,config="own, too.json"'), block('mermaid,config=')].join('\n');
    const blocks = detectRenderableBlocks(text);

    expect(blocks.map(({ config }) => config)).toEqual(['all.json', 'above.json', 'own, too.json', undefined]);
    for (const { params } of blocks) expect(params).not.toHaveProperty('config');
    expect(detectRenderableBlocks(block('graphviz,config=a.json'))[0]).toMatchObject({ params: { config: 'a.json' } });
  });

  it('returns block and inline renderables in document order, excluding unsupported and verbatim', () => {
    const blocks = detectRenderableBlocks(REPRESENTATIVE_DOCUMENT);

    expect(blocks.map((block) => [block.category, block.notation, block.kind])).toEqual([
      ['diagram', 'mermaid', 'block'],
      ['math', 'stem', 'block'],
      ['math', 'stem', 'inline'],
      ['math', 'latexmath', 'inline'],
    ]);
  });

  it('carries the verbatim block source and 1-based line for each record', () => {
    const blocks = detectRenderableBlocks(REPRESENTATIVE_DOCUMENT);

    const mermaid = blocks[0];
    expect(mermaid.source).toBe('graph TD; A-->B;');
    expect(mermaid.line).toBe(5); // the `[mermaid,...]` attribute line

    const stemBlock = blocks[1];
    expect(stemBlock.source).toBe('sqrt(4) = 2');

    const inlineStem = blocks[2];
    expect(inlineStem.source).toBe('x^2');
    expect(inlineStem.line).toBe(17);
  });

  it('builds params from named + positional attrs plus the synthetic notation param', () => {
    const [mermaid] = detectRenderableBlocks(REPRESENTATIVE_DOCUMENT);

    expect(mermaid.params).toEqual({
      scale: '2',
      pos2: 'frame',
      'asciidoc-block-notation': 'mermaid',
    });
  });

  it('gives an inline math record the notation param plus the inline (non-display) marker', () => {
    const inlineStem = detectRenderableBlocks(REPRESENTATIVE_DOCUMENT)[2];

    // Inline math must render at text size, so it carries the display=false marker; a block math/diagram
    // omits it and the shim defaults to display layout.
    expect(inlineStem.params).toEqual({
      'asciidoc-block-notation': 'stem',
      'asciidoc-math-display': 'false',
    });
  });

  it('does not detect plantuml/ditaa or inline math inside a verbatim listing', () => {
    const blocks = detectRenderableBlocks(REPRESENTATIVE_DOCUMENT);

    expect(blocks.some((block) => block.notation === 'plantuml')).toBe(false);
    expect(blocks.some((block) => block.source.includes('not_rendered'))).toBe(false);
  });

  it('reports a cache key byte-identical to the one the stage renders and hashes', async () => {
    const { ctx, vfs } = makeContext(REPRESENTATIVE_DOCUMENT);

    await createDiagramsMathStage().run(ctx);

    // Hashes the stage actually wrote to `.gen`, deduped by content address.
    const stageHashes = new Set(
      vfs.list(GEN_PREFIX).map((path) => path.slice(GEN_PREFIX.length, -'.svg'.length)),
    );

    // Hashes re-derived from the detector's (source, params) with the family's shim version.
    const detectorHashes = new Set(
      detectRenderableBlocks(REPRESENTATIVE_DOCUMENT).map((block) =>
        computeSourceHash({
          source: block.source,
          renderParams: block.params,
          shimVersion: shimVersionFor(block),
        }),
      ),
    );

    expect(detectorHashes).toEqual(stageHashes);
    expect(detectorHashes.size).toBe(4);
  });
});

describe('detectMermaidBlocks', () => {
  const MERMAID = '[mermaid,theme=dark]\n----\ngraph TD\n----\n\n[mermaid]\n----\ngraph LR\n----';
  const OTHERS = ':mermaid-theme: forest\n:stem: latexmath\n\n[graphviz]\n----\ndigraph {}\n----\n\n'
    + '[stem]\n++++\nx\n++++\n\nA stem:[y] and words.\n\n----\nverbatim\n----\n\n';

  it('finds the mermaid diagrams as the detector of everything does, and nothing else', () => {
    const all = detectRenderableBlocks(OTHERS + MERMAID);
    const found = detectMermaidBlocks(OTHERS + MERMAID);
    expect(found).toEqual(all.filter(({ notation }) => notation === 'mermaid'));
    expect(found.map(({ params }) => params.theme)).toEqual(['dark', 'forest']);
  });

  it('asks nothing about the formulas of the document', () => {
    const reading = jest.spyOn(stemNotation, 'areInTex');
    detectMermaidBlocks(OTHERS);
    expect(reading).not.toHaveBeenCalled();
    detectRenderableBlocks(OTHERS);
    expect(reading).toHaveBeenCalled();
    reading.mockRestore();
  });

  it('finds none where the text is too long for the renderer, whatever the diagrams add to its length', () => {
    const long = `${'word '.repeat(MAX_PAGE_FORMAT_SOURCE_BYTES / 5)}\n\n`;
    const note = `////\n${long}////\n\n`;
    const drawing = `[mermaid]\n----\n${long}----\n\n`;
    expect(detectMermaidBlocks(`${long}more\n\n${MERMAID}`)).toEqual([]);
    expect(detectMermaidBlocks(`----\n${note}----\n\n${MERMAID}`)).toEqual([]);
    expect(detectMermaidBlocks(drawing + MERMAID)).toHaveLength(3);
  });
});

/**
 * Browser/worker shim that turns a mermaid diagram source into a prawn-svg-friendly SVG asset.
 *
 * The diagram source is treated as INERT DATA: mermaid runs in its most restrictive mode
 * (`securityLevel: 'strict'`), which a diagram's own text cannot change. Labels are always SVG `<text>`.
 * Colours are written out (`output.cssVariables: false`), because the downstream Ruby PDF renderer
 * (prawn-svg) reads no CSS variables and no computed colours.
 *
 * The actual mermaid call sits behind the {@link MermaidRenderer} seam so the contract and the
 * security configuration are unit-testable without a real DOM; the default renderer is only
 * exercisable in a real browser/worker (verified by e2e).
 */

import { readMermaidConfig } from '@asciidocollab/asciidoc-core';
import type { InitializeConfig } from 'mermaid';

import type {
  DiagnosticCode,
  RenderShim,
  ShimAssetFormat,
  ShimInput,
  ShimKind,
  ShimOutput,
} from '@asciidocollab/asciidoc-pdf';

import { drawMermaid } from './mermaid-engine';
import { placeBaselines, plainLabels, solidifyMermaidColors } from './mermaid-svg';

const DIAGRAM_KIND: ShimKind = 'diagram';
const SVG_FORMAT: ShimAssetFormat = 'svg';
const MALFORMED_CODE: DiagnosticCode = 'malformed-diagram';
const REMOTE_CODE: DiagnosticCode = 'remote-skipped';

const ENGINE_NAME = 'mermaid';
const ENGINE_VERSION = '13.0.0';

/** The id of the drawn SVG, and the prefix of the ids in it; fixed so output stays stable. */
const RENDER_TARGET_ID = 'adc-mermaid-render';

const SECURITY_LEVEL: NonNullable<InitializeConfig['securityLevel']> = 'strict';

/**
 * The seam over the real (DOM-bound) mermaid engine: apply {@link InitializeConfig} and render one
 * source string to an SVG string, without the pictures on another server, whose addresses it names.
 * Unit tests inject a fake; the default drives real mermaid.
 */
export type MermaidRenderer = (config: InitializeConfig, source: string, skipRemotePicture: (address: string) => void) => Promise<string>;

/** Every theme of mermaid. */
const THEMES: Readonly<Record<Exclude<NonNullable<InitializeConfig['theme']>, 'auto' | 'null'>, true>> = {
  default: true,
  base: true,
  dark: true,
  forest: true,
  neutral: true,
  neo: true,
  'neo-dark': true,
  redux: true,
  'redux-dark': true,
  'redux-color': true,
  'redux-dark-color': true,
  classic: true,
  'classic-dark': true,
};

/** Whether mermaid has a theme of that name; it draws with its default one otherwise. */
function isMermaidTheme(name: string): name is keyof typeof THEMES {
  return Object.hasOwn(THEMES, name);
}

/**
 * The strict configuration, with plain colours, applied to every render. What the configuration file says goes
 * before the theme of the block, as in Asciidoctor Diagram. One without settings that can be read changes nothing.
 */
function buildMermaidConfig(theme?: string, configText?: string): InitializeConfig {
  const file: InitializeConfig = configText === undefined ? {} : { ...readMermaidConfig(configText) };
  // These two read Markdown in every label until version 13; the types that still do need no setting.
  const markdownAlwaysOn = file.markdownAlwaysOn ?? true;
  return {
    ...(theme !== undefined && isMermaidTheme(theme) && { theme }),
    ...file,
    startOnLoad: false,
    securityLevel: SECURITY_LEVEL,
    output: { cssVariables: false },
    class: { markdownAlwaysOn, ...file.class },
    swimlane: { markdownAlwaysOn, ...file.swimlane },
  };
}

/**
 * The configuration for the on-screen preview render (main thread): the same as for the PDF, so a diagram
 * looks alike in both. Kept as a named seam for the preview call site and its tests.
 *
 * @param theme - The theme the block asks for, which a theme in the diagram itself replaces.
 * @param configText - The text of the configuration file the block asks for.
 * @returns The configuration to initialize mermaid with.
 */
export function buildPreviewMermaidConfig(theme?: string, configText?: string): InitializeConfig {
  return buildMermaidConfig(theme, configText);
}

/** Drives the real mermaid engine; only runnable in a browser/worker (DOM-dependent). */
const defaultMermaidRenderer: MermaidRenderer = (config, source, skipRemotePicture) =>
  drawMermaid(RENDER_TARGET_ID, source, config, skipRemotePicture);

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function succeed(svg: string, skippedPictures: ReadonlySet<string>): ShimOutput {
  return {
    ok: true,
    asset: {
      format: SVG_FORMAT,
      bytes: new TextEncoder().encode(svg),
      rasterFallback: false,
      ...(skippedPictures.size > 0 && {
        warning: {
          code: REMOTE_CODE,
          message: `This mermaid diagram is drawn without its remote pictures, which are never fetched during export: ${[...skippedPictures].join(', ').slice(0, 200)}`,
        },
      }),
    },
  };
}

function fail(error: unknown): ShimOutput {
  return { ok: false, diagnostic: { code: MALFORMED_CODE, message: messageOf(error) } };
}

/** Build a mermaid {@link RenderShim}, optionally over an injected renderer seam (for tests). */
export function createMermaidShim(renderer: MermaidRenderer = defaultMermaidRenderer): RenderShim {
  return {
    kind: DIAGRAM_KIND,
    name: ENGINE_NAME,
    version: ENGINE_VERSION,
    async render(input: ShimInput): Promise<ShimOutput> {
      try {
        const skipped = new Set<string>();
        const svg = await renderer(buildMermaidConfig(input.params.theme, input.params.config), input.source, (address) => skipped.add(address));
        // A few diagram types still write rgba(…), which prawn-svg paints black.
        return succeed(solidifyMermaidColors(placeBaselines(plainLabels(svg))), skipped);
      } catch (error) {
        return fail(error);
      }
    },
  };
}

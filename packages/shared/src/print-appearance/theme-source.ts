/**
 * @file Where a theme file writes each setting.
 *
 * The parser answers what a theme says; this answers where it says it, from the same reading of the
 * text, so that a warning, a control and the PDF can never disagree about what the file means. A place
 * points into the text as the member wrote it.
 *
 * Nothing is left out because it has no effect: a setting that a later line replaces is still in the
 * file, and somebody who changes it wonders why the PDF stays the same.
 */

import { isAlias, isMap, isNode, isScalar, isSeq, visit, type Pair, type YAMLMap } from 'yaml';
import { judgeKey } from '../render-config/theme-catalogue';
import type { SettingFact } from '../render-config/setting-fact';
import { DEPRECATED_THEME_CATEGORIES } from './deprecated-keys.generated';
import {
  ADMONITION_ICON_PREFIX,
  deprecatedLeafKey,
  documentKeySegment,
  isMergeKey,
  lineAt,
  lineStartsOf,
  parseThemeNodes,
  ROLE_KEY,
  writtenKeyName,
  type ThemeFontFamily,
  type ThemeNodes,
  type ThemeParseFailure,
} from './parse-theme';

/** Something a theme names, and where. */
export interface ThemePlace {
  /** The name the renderer stores it under, such as `heading_h2_font_color`. */
  readonly key: string;
  /** The names as written, from the outermost block inwards. */
  readonly path: readonly string[];
  /** 1-based line of the name. */
  readonly line: number;
  /** Where the last name of the path begins. */
  readonly keyFrom: number;
  /** Where it ends. */
  readonly keyTo: number;
  /**
   * Whether it is written with an anchor, an alias, a merge or a tag, but for the one of a text. It cannot be changed by itself
   * then, since other places may use the same text.
   */
  readonly indirect: boolean;
  /** The line that replaces it, when the renderer uses a later one instead. */
  readonly replacedBy?: number;
}

/** A piece of a value. */
export interface ThemeValuePart {
  /** The text as written. */
  readonly text: string;
  /** Where it begins. */
  readonly from: number;
  /** Where it ends. */
  readonly to: number;
}

/** A setting with a value. */
export interface ThemeDefinition extends ThemePlace {
  /** The value as the renderer's reader types it, before references and arithmetic. */
  readonly value: unknown;
  /** The value as written, empty when there is none. */
  readonly text: string;
  /** Where the value begins. */
  readonly valueFrom: number;
  /** Where it ends. */
  readonly valueTo: number;
  /** The values of a list. */
  readonly parts?: readonly ThemeValuePart[];
}

/** A name with other settings in it. */
export interface ThemeBlock extends ThemePlace {
  /** Whether it is written between braces. */
  readonly flow: boolean;
  /** Column of the first name in it, counted from 0. Absent when nothing is in it. */
  readonly childColumn?: number;
  /** Where the content ends. */
  readonly to: number;
}

/** Everything a theme file writes, in the order the renderer reads it. */
export interface ThemeSource {
  /** Every setting with a value, also those that a later line replaces. */
  readonly definitions: readonly ThemeDefinition[];
  /** Every name with settings in it. */
  readonly blocks: readonly ThemeBlock[];
  /** The themes it is based on, as written. */
  readonly parents: readonly string[];
  /** The fonts it declares. */
  readonly families: readonly ThemeFontFamily[];
  /** Whether the fonts of the themes it is based on stay available. */
  readonly mergesFamilies: boolean;
  /** Whether it has a list of fonts, which can be empty and then takes away the inherited ones. */
  readonly declaresFamilies: boolean;
  /** Settings and whole blocks that a later line replaces. */
  readonly repeated: readonly (ThemeDefinition | ThemeBlock)[];
  /** Settings the renderer does not know. */
  readonly unrecognised: readonly ThemeDefinition[];
  /** Why the text cannot be read. Everything else is empty then. */
  readonly problem?: ThemeParseFailure;
}

const FONT_CATALOGUE_KEY = 'font_catalog';

/** One name with its value in a block, after merges have been put in their place. */
interface Entry {
  readonly name: string;
  readonly value: unknown;
  /** The pair in the text that it comes from: its own, or the merge or alias that brings it here. */
  readonly at: Pair;
  readonly indirect: boolean;
  /** Whether a merge brings it here. */
  readonly merged: boolean;
}

/** Where the walk is. */
interface Position {
  readonly key: string;
  readonly path: readonly string[];
  /** The pair to point at instead of the ones found, inside something written elsewhere. */
  readonly at: Pair | undefined;
  readonly indirect: boolean;
  readonly replacedBy: number | undefined;
}

/** Says that a value is a text, which is the way to write one such as `2024`. It changes nothing elsewhere. */
const TEXT_TAG = 'tag:yaml.org,2002:str';

/** Whether a node carries an anchor or a tag, or stands for another one. */
function isMarked(node: unknown): boolean {
  return isAlias(node) || (isNode(node) && (node.anchor !== undefined || (node.tag !== undefined && !(isScalar(node) && node.tag === TEXT_TAG))));
}

/** Whether another place may use a part of a value, such as one number of a list. */
function hasSharedPart(node: unknown): boolean {
  let found = false;
  if (isMap(node) || isSeq(node)) {
    visit(node, {
      Value: (_key, { anchor }) => {
        found ||= anchor !== undefined;
      },
    });
  }
  return found;
}

/** Where a theme says something about an icon. */
interface IconPlace {
  readonly line: number;
  /** Its place among the blocks, if it is one. A list is a definition. */
  readonly block?: number;
  readonly from: number;
  readonly to: number;
}

/** Collects the places of one document. */
class PlaceReader {
  readonly definitions: ThemeDefinition[] = [];
  readonly blocks: ThemeBlock[] = [];
  private readonly starts: readonly number[];
  /** Where each icon was found last. */
  private readonly icons = new Map<string, IconPlace>();
  /** The places of icons that begin again further down, with the line there. */
  private readonly dropped: (IconPlace & { readonly by: number })[] = [];
  /** The blocks the walk is in, so that one that is merged into itself is not followed for ever. */
  private readonly open = new Set<unknown>();

  constructor(
    private readonly text: string,
    private readonly nodes: ThemeNodes,
  ) {
    this.starts = lineStartsOf(text.replaceAll(/\r(?!\n)/g, '\n'));
  }

  /** Read a block, in the order in which the renderer comes to its names. */
  read(map: YAMLMap, position: Position): void {
    if (this.open.has(map)) return;
    this.open.add(map);
    const last = new Map<string, Entry>();
    const replaced: (Entry & { by: Pair })[] = [];
    for (const entry of this.entriesOf(map, position)) {
      const earlier = last.get(entry.name);
      // Writing over what a merge brings in is what a merge is for, so that is no repetition.
      if (earlier !== undefined && !earlier.merged) replaced.push({ ...earlier, by: entry.at });
      // A name that comes again keeps its first place and takes the last value.
      last.set(entry.name, entry);
    }
    for (const { by, ...entry } of replaced) this.readEntry(entry, { ...position, replacedBy: position.replacedBy ?? lineAt(this.spanOf(by.key, 0)[0], this.starts) });
    for (const entry of last.values()) this.readEntry(entry, position);
    this.open.delete(map);
  }

  /** Mark every setting that a later one with the same name replaces, or that a later block of the same icon drops. */
  settle(): void {
    const winners = new Map(this.definitions.filter(({ replacedBy }) => replacedBy === undefined).map((definition) => [definition.key, definition]));
    for (const [index, definition] of this.definitions.entries()) {
      const winner = winners.get(definition.key);
      if (winner === undefined || definition.replacedBy !== undefined || winner === definition) continue;
      this.definitions[index] = { ...definition, replacedBy: winner.line };
    }
    for (const { block, from, to, by } of this.dropped) {
      if (block !== undefined) this.blocks[block] = { ...this.blocks[block], replacedBy: by };
      for (let index = from; index < to; index += 1) this.definitions[index] = { replacedBy: by, ...this.definitions[index] };
    }
  }

  /** Keep where an icon is. The renderer begins it anew each time, also with nothing in it. */
  private startIcon(key: string, place: IconPlace): void {
    const earlier = this.icons.get(key);
    if (earlier !== undefined) this.dropped.push({ ...earlier, by: place.line });
    this.icons.set(key, place);
  }

  /** The names in a block, with those of a merge where the merge stands. */
  private entriesOf(map: YAMLMap, { at, indirect }: Pick<Position, 'at' | 'indirect'>): readonly Entry[] {
    return map.items.flatMap((pair) => {
      const own = at ?? pair;
      // A name that is no plain text has been refused before.
      if (isScalar(pair.key) && !isMergeKey(pair.key)) {
        return [{ name: String(pair.key.value), value: pair.value, at: own, indirect: indirect || isMarked(pair.key), merged: false }];
      }
      return this.mergedInto(pair.value).flatMap((source) => {
        if (this.open.has(source)) return [];
        this.open.add(source);
        const entries = this.entriesOf(source, { at: own, indirect: true }).map((entry) => ({ ...entry, merged: true }));
        this.open.delete(source);
        return entries;
      });
    });
  }

  /** The blocks a merge brings in, in the order they are written over each other. */
  private mergedInto(value: unknown): readonly YAMLMap[] {
    const source = this.resolved(value);
    if (isMap(source)) return [source];
    if (isAlias(value) || !isSeq(source)) return [];
    const sources = source.items.map((item) => this.resolved(item));
    const maps = sources.filter((item) => isMap(item));
    // The first of a list wins, so it is written last. With anything else in the list nothing is merged.
    return maps.length === sources.length ? maps.toReversed() : [];
  }

  private readEntry(entry: Entry, { key: outer, path: outerPath, at: outerAt, replacedBy }: Position): void {
    const value = this.resolved(entry.value);
    const isFontName = outer === FONT_CATALOGUE_KEY || outer.startsWith(`${FONT_CATALOGUE_KEY}_`);
    const segment = isFontName ? writtenKeyName(entry.name) : documentKeySegment(entry.name, outer === ROLE_KEY);
    const key = outer === '' ? segment : `${outer}_${segment}`;
    const path = [...outerPath, writtenKeyName(entry.name)];
    const indirect = entry.indirect || isMarked(entry.value);
    const isIcon = replacedBy === undefined && key.startsWith(ADMONITION_ICON_PREFIX) && !outer.startsWith(ADMONITION_ICON_PREFIX);
    // The value of an icon's property is one value, whatever is in it.
    if (!isMap(value) || outer.startsWith(ADMONITION_ICON_PREFIX)) {
      const name = isFontName ? key : (deprecatedLeafKey(key) ?? key);
      const place = this.placeOf(entry.at, name, path, indirect || hasSharedPart(entry.value), replacedBy);
      const from = this.definitions.length;
      this.definitions.push({ ...place, ...this.valueOf(entry.at, value) });
      if (isSeq(value) && isIcon) this.startIcon(key, { line: place.line, from, to: from + 1 });
      return;
    }
    const category = Object.hasOwn(DEPRECATED_THEME_CATEGORIES, key) ? DEPRECATED_THEME_CATEGORIES[key] : key;
    const at = outerAt ?? (entry.merged || isAlias(entry.value) ? entry.at : undefined);
    const place = this.placeOf(entry.at, category, path, indirect, replacedBy);
    this.blocks.push({
      ...place,
      flow: value.flow === true,
      ...(at === undefined && value.items.length > 0 ? { childColumn: this.columnOf(this.spanOf(value.items[0].key, place.keyTo)[0]) } : {}),
      to: this.spanOf(entry.at.value, place.keyTo)[1],
    });
    const [block, from] = [this.blocks.length - 1, this.definitions.length];
    this.read(value, { key: category, path, at, indirect, replacedBy });
    if (isIcon) this.startIcon(key, { line: place.line, block, from, to: this.definitions.length });
  }

  private valueOf(at: Pair, value: unknown): Pick<ThemeDefinition, 'value' | 'text' | 'valueFrom' | 'valueTo' | 'parts'> {
    const [valueFrom, valueTo] = this.spanOf(at.value, this.spanOf(at.key, 0)[1]);
    const parts = isSeq(at.value) ? at.value.items.map((item) => this.partOf(item, valueFrom)) : undefined;
    return {
      value: this.plainValueOf(value),
      text: this.text.slice(valueFrom, valueTo),
      valueFrom,
      valueTo,
      ...(parts === undefined ? {} : { parts }),
    };
  }

  private plainValueOf(value: unknown): unknown {
    if (isScalar(value)) return value.value;
    return isMap(value) || isSeq(value) ? value.toJS(this.nodes.document, { maxAliasCount: -1 }) : null;
  }

  private placeOf({ key: node }: Pair, key: string, path: readonly string[], indirect: boolean, replacedBy: number | undefined): ThemePlace {
    const [keyFrom, keyTo] = this.spanOf(node, 0);
    return { key, path, line: lineAt(keyFrom, this.starts), keyFrom, keyTo, indirect, ...(replacedBy === undefined ? {} : { replacedBy }) };
  }

  private partOf(node: unknown, fallback: number): ThemeValuePart {
    const [from, to] = this.spanOf(node, fallback);
    return { text: this.text.slice(from, to), from, to };
  }

  /**
   * Where a node is in the text as written. The parser counts the line breaks and comments below a
   * list or a block to it, so those end where the last thing in them ends.
   */
  private spanOf(node: unknown, fallback: number): readonly [from: number, to: number] {
    if (!isNode(node) || !node.range) return [fallback, fallback];
    const from = this.nodes.offsetInText(node.range[0]);
    const to = this.nodes.offsetInText(node.range[1]);
    if (isSeq(node) && !node.flow) return [from, this.spanOf(node.items.at(-1), to)[1]];
    if (isMap(node) && !node.flow) {
      const last = node.items.at(-1);
      return [from, this.spanOf(last?.value, this.spanOf(last?.key, to)[1])[1]];
    }
    return [from, to];
  }

  private columnOf(offset: number): number {
    return offset - this.starts[lineAt(offset, this.starts) - 1];
  }

  /** What an alias stands for, or the node itself. */
  private resolved(node: unknown): unknown {
    return isAlias(node) ? this.nodes.targets.get(node) : node;
  }
}

const EMPTY: ThemeSource = { definitions: [], blocks: [], parents: [], families: [], mergesFamilies: false, declaresFamilies: false, repeated: [], unrecognised: [] };

/**
 * Read where a theme file writes its settings.
 *
 * @param text - The whole file.
 * @param facts - The settings of enabled extensions beside those of the renderer, which count as known.
 * @returns Every place, or the reason that the text cannot be read.
 */
export function readThemeSource(text: string, facts?: readonly SettingFact[]): ThemeSource {
  const { result, nodes } = parseThemeNodes(text);
  if (!result.ok) return { ...EMPTY, problem: result.failure };
  if (nodes === undefined || !isMap(nodes.document.contents)) return EMPTY;
  const reader = new PlaceReader(text, nodes);
  reader.read(nodes.document.contents, { key: '', path: [], at: undefined, indirect: isMarked(nodes.document.contents), replacedBy: undefined });
  reader.settle();
  const { definitions, blocks } = reader;
  const { extendsTargets, fontFamilies, fontCatalogueMerges, declaresFontCatalogue } = result.theme;
  return {
    definitions,
    blocks,
    parents: extendsTargets,
    families: fontFamilies,
    mergesFamilies: fontCatalogueMerges,
    declaresFamilies: declaresFontCatalogue,
    repeated: [...definitions, ...blocks].filter(({ replacedBy }) => replacedBy !== undefined),
    unrecognised: definitions.filter(({ path }) => judgeKey(path.join('.'), facts).state !== 'known'),
  };
}

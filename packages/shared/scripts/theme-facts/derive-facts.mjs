/**
 * Derive what is known about every theme setting from three inputs, in rising order of authority: the
 * tables of the official documentation, the renderer's own source, and the reviewed corrections.
 *
 * The renderer flattens a theme before it reads anything, so `heading.h1-font-color` and
 * `heading.h1.font-color` are one key to it. Settings are matched by that flat form here, and named as
 * the documentation nests them.
 */

/** The flat name the renderer stores a setting under. */
export const flatten = (key) => key.replaceAll(/[.-]/g, '_');

const ABSOLUTE = ['pt', 'in', 'cm', 'mm', 'px', 'pc'];
const TEXT_RELATIVE = ['em', 'rem', '%'];
const EDGES = ['top', 'right', 'bottom', 'left'];
const LEVELS = [1, 2, 3, 4, 5, 6];

/** The properties `theme_font` reads for a category. */
const FONT_PROPERTIES = ['font-family', 'font-size', 'font-style', 'font-color', 'font-kerning', 'line-height', 'text-transform'];
const CAPTION_PROPERTIES = ['align', 'text-align', 'background-color', 'margin-inside', 'margin-outside'];
/** What each category name in the converter is called in a theme, up to where a property follows. */
const FONT_CATEGORIES = {
  heading: 'heading.',
  abstract_title: 'abstract.title.',
  abstract: 'abstract.',
  admonition_label: 'admonition.label.',
  admonition: 'admonition.',
  code: 'code.',
  caption: 'caption.',
  example: 'example.',
  sidebar_title: 'sidebar.title.',
  sidebar: 'sidebar.',
  callout_list: 'callout-list.',
  conum: 'conum.',
  description_list_term: 'description-list.term-',
  table: 'table.',
  table_head: 'table.head.',
  table_header_cell: 'table.header-cell.',
  codespan: 'codespan.',
  footnotes: 'footnotes.',
  title_page: 'title-page.',
  title_page_title: 'title-page.title.',
  title_page_subtitle: 'title-page.subtitle.',
  title_page_authors: 'title-page.authors.',
  title_page_revision: 'title-page.revision.',
  toc_title: 'toc.title.',
  toc: 'toc.',
  image_alt: 'image.alt.',
};
/** Categories the converter names with an expression, which has to be in its source for these to hold. */
const COMPOSED_FONT_CATEGORIES = [
  { source: 'theme_font category do', prefixes: ['quote.', 'verse.'] },
  { source: 'theme_font %(#{category}_cite) do', prefixes: ['quote.cite.', 'verse.cite.'] },
  { source: '%(admonition_label_#{type})] do', prefixes: ['admonition.label.<name>.'] },
  { source: 'hlevel_category = %(#{category}_h#{opts[:level]})', prefixes: LEVELS.flatMap((n) => [`heading.h${n}-`, `toc.h${n}-`]) },
  { source: 'theme_font periphery do', prefixes: ['header.', 'footer.'] },
  {
    source: 'theme_font %(#{periphery}_#{side}_#{position}) do',
    prefixes: ['header', 'footer'].flatMap((area) =>
      ['recto', 'verso'].flatMap((side) => ['left', 'center', 'right'].map((column) => `${area}.${side}.${column}.`)),
    ),
  },
];
/** What the converter calls a block with a caption of its own. */
const CAPTION_CATEGORIES = {
  admonition: 'admonition',
  code: 'code',
  description_list: 'description-list',
  example: 'example',
  footnotes: 'footnotes',
  image: 'image',
  list: 'list',
  quote: 'quote',
  table: 'table',
  verse: 'verse',
};
/** Blocks filled and outlined by `theme_fill_and_stroke_block`, whose line and fill settings it composes. */
const BOX_CATEGORIES = { admonition: 'admonition', code: 'code', example: 'example', image: 'image', sidebar: 'sidebar' };
const BOX_PROPERTIES = ['background-color', 'border-color', 'border-radius', 'border-style', 'border-width'];
/** Nesting that no documented key shows. */
const EXTRA_CONTAINERS = ['page.numbering', 'title-page.logo', 'svg', 'thematic-break', 'code.caption', 'example.caption'];
/** Text whose look follows the text around it, not the body text. */
const FOLLOWS_SURROUNDING_TEXT = /^(button|codespan|kbd|link|mark|menu|role\.<name>)\./;

const TEXT_PROPERTY = /(font-(?:family|size|style|color|kerning)|line-height|text-transform)$/;

/** The documentation's word for a kind of value → the form this feature uses. */
function formOf(accept, key, pageSizes) {
  switch (accept.kind) {
    case 'color': {
      return { kind: 'colour', transparent: true };
    }
    case 'font-family': {
      return { kind: 'font' };
    }
    case 'measurement': {
      return { kind: 'length', units: ABSOLUTE };
    }
    case 'font-size': {
      return { kind: 'length', units: [...ABSOLUTE, ...TEXT_RELATIVE] };
    }
    case 'number': {
      return { kind: 'number' };
    }
    case 'integer': {
      return { kind: 'number', whole: true };
    }
    case 'choice': {
      return { kind: 'choice', words: accept.words };
    }
    case 'page-size': {
      return { kind: 'choice', words: pageSizes, anyCase: true };
    }
    case 'start-page': {
      return { kind: 'choice', words: key.startsWith('page.') ? ['cover', 'title', 'toc', 'after-toc', 'body'] : ['title', 'toc', 'after-toc', 'body'] };
    }
    case 'flag': {
      return { kind: 'flag' };
    }
    case 'image':
    case 'path': {
      return { kind: 'image' };
    }
    case 'map': {
      return { kind: 'map' };
    }
    case 'array': {
      return { kind: 'list', of: key === 'font.fallbacks' ? { kind: 'font' } : { kind: 'text' } };
    }
    case 'asciidoc':
    case 'columns':
    case 'icon':
    case 'fit-content': {
      return { kind: 'text', syntax: accept.kind };
    }
    case 'language': {
      return { kind: 'text' };
    }
    case 'integers': {
      return { kind: 'text', syntax: 'numbers' };
    }
    case 'unicode-ranges': {
      return { kind: 'text', syntax: 'glyphs' };
    }
    case 'text': {
      if (key === 'extends') return { kind: 'text', syntax: 'extends' };
      return key.endsWith('content') ? { kind: 'text', syntax: 'asciidoc' } : { kind: 'text' };
    }
    case 'tuple': {
      return { kind: 'pair', names: ['position', 'offset'], of: accept.places.map(([place]) => formOf(place, key, pageSizes)) };
    }
    case 'list': {
      const of = formOf(accept.of, key, pageSizes);
      if (key === 'quotes') return { kind: 'list', of, names: accept.parts };
      if (key === 'page.size') return { kind: 'pair', names: accept.parts, of: [of, of] };
      return {
        kind: 'sides',
        of,
        order: accept.parts ?? (key.startsWith('table.grid-') ? ['rows', 'columns'] : EDGES),
        ...(accept.withoutEffect ? { withoutEffect: accept.withoutEffect } : {}),
      };
    }
    default: {
      throw new Error(`The documentation has a kind of value this script does not know: ${accept.kind} (${key})`);
    }
  }
}

/** All forms of a setting. A single value beside a list of the same is that list's shorthand. */
function formsOf(accepts, key, pageSizes) {
  const forms = accepts.map((accept) => formOf(accept, key, pageSizes));
  const sides = forms.filter((form) => form.kind === 'sides').map((form) => JSON.stringify(form.of));
  const seen = new Set();
  return forms.filter((form) => {
    const text = JSON.stringify(form);
    if (sides.includes(text) || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

/** The form of an undocumented setting, from what its last word always means, or `unknown`. */
function formsFromName(key, documented) {
  if (/caption[.-]end$/.test(key)) return [{ kind: 'choice', words: ['top', 'bottom'] }];
  if (/(content-(name-only|with-email|with-url))$/.test(key)) return [{ kind: 'text', syntax: 'asciidoc' }];
  if (/margin-(left|right|top|inside|outside)$|(^|[.-])(width|rhythm)$|border-radius$/.test(key)) return [{ kind: 'length', units: ABSOLUTE }];
  if (/font-size(-small|-large|-min)?$/.test(key)) return [{ kind: 'length', units: [...ABSOLUTE, ...TEXT_RELATIVE] }];
  if (/logo\.display$/.test(key)) return [{ kind: 'choice', words: ['none'] }];
  const property = /(font-[a-z]+|line-height|text-transform|text-align|align|background-color)$/.exec(key)?.[1];
  const model = { align: 'caption.align', 'text-align': 'base.text-align', 'background-color': 'code.background-color' }[property] ?? `heading.${property}`;
  return documented.get(flatten(model))?.forms ?? [{ kind: 'unknown' }];
}

/** Every setting the converter reads, as dotted names. */
function readSettings(converter, containers) {
  const found = new Set();
  const categories = new Set();
  for (const [, inside] of converter.matchAll(/theme_font(?:_cascade)?[ (]\[*([^\]\n]*)/g)) {
    for (const [, name] of inside.matchAll(/(?<![\w:]):([a-z_]+)\b/g)) categories.add(name);
    if (/^'caption'/.test(inside)) categories.add('caption');
  }
  categories.delete('level');
  for (const category of categories) {
    if (!(category in FONT_CATEGORIES)) throw new Error(`The converter styles text of a category this script does not know: ${category}`);
  }
  const composed = COMPOSED_FONT_CATEGORIES.flatMap(({ source, prefixes }) => {
    if (!converter.includes(source)) throw new Error(`The converter no longer composes a name as expected: ${source}`);
    return prefixes;
  });
  const captions = Object.values(CAPTION_CATEGORIES).map((block) => `${block}.caption.`);
  for (const prefix of [...[...categories].map((category) => FONT_CATEGORIES[category]), ...composed, ...captions]) {
    for (const property of FONT_PROPERTIES) found.add(prefix + property);
  }
  for (const [, category] of converter.matchAll(/ink_caption \w+, category: :([a-z_]+)/g)) {
    if (!(category in CAPTION_CATEGORIES)) throw new Error(`The converter captions a block this script does not know: ${category}`);
  }
  for (const property of CAPTION_PROPERTIES) {
    if (!converter.includes(`%(#{category_caption}_${flatten(property)})`)) throw new Error(`The converter no longer reads ${property} of a caption`);
    for (const prefix of captions) found.add(prefix + property);
  }
  for (const property of BOX_PROPERTIES) {
    if (!converter.includes(`%(#{category}_${flatten(property)})`)) throw new Error(`The converter no longer reads ${property} of a block`);
    for (const [, category] of converter.matchAll(/theme_fill_and_stroke_b(?:lock|ounds) :([a-z_]+)/g)) {
      if (!(category in BOX_CATEGORIES)) throw new Error(`The converter draws a box this script does not know: ${category}`);
      found.add(`${BOX_CATEGORIES[category]}.${property}`);
    }
  }
  for (const [, category] of converter.matchAll(/compute_autofit_font_size \w+, :([a-z_]+)/g)) {
    if (!(category in FONT_CATEGORIES)) throw new Error(`The converter shrinks text of a category this script does not know: ${category}`);
    found.add(`${FONT_CATEGORIES[category]}font-size-min`);
  }
  const flatFound = new Set([...found].map(flatten));
  for (const [, flat] of converter.matchAll(/(?:@theme|\btheme)\.([a-z][a-z\d_]*)/g)) {
    if (flatFound.has(flat)) continue;
    const dotted = dottedFrom(flat, containers);
    if (dotted) found.add(dotted);
  }
  return found;
}

/**
 * The dotted name of a flat key, by the longest known heading that starts it. A key no heading starts is
 * not a setting, or one nobody can name yet, so there is no answer then: a guess would be a made-up name.
 */
function dottedFrom(flat, containers) {
  const name = flat.replaceAll('-', '_');
  let best;
  for (const container of containers) {
    if (name.startsWith(`${flatten(container)}_`) && container.length > (best?.length ?? 0)) best = container;
  }
  return best && `${best}.${name.slice(best.length + 1).replaceAll('_', '-')}`;
}

/** The settings used when this one is not set, nearest first. */
function fallbacksOf(key, documentedDefault, converter, find) {
  const targets = [];
  const add = (target) => {
    const found = target && find(target);
    if (found && found !== key && !targets.includes(found)) targets.push(found);
  };
  // The converter decides. The documentation often names only the last of several.
  const literal = new RegExp(String.raw`theme\.${flatten(key)}(?:&\.to_sym)?((?: \|\| \(?@?theme\.[a-z\d_]+)*)(?: \|\| @(base_text_align)\b)?`);
  const [, general = '', last] = literal.exec(converter) ?? [];
  for (const [, reference] of general.matchAll(/theme\.([a-z\d_]+)/g)) add(reference);
  if (targets.length === 0) add(last);
  const blockCaption = /^([a-z-]+)\.caption\.text-align$/.exec(key);
  if (blockCaption) {
    add('caption.text-align');
    add(`${blockCaption[1]}.caption.align`);
  }
  for (const [, reference] of (documentedDefault ?? '').matchAll(/\$([a-z\d<>-]+)/g)) {
    add(reference.replace('<category>', key.split('.')[0]));
  }

  const level = /^(heading|toc)\.h\d-(.+)$/.exec(key);
  if (level) add(`${level[1]}.${level[2]}`);
  const side = /^(header|footer)\.(?:recto|verso)\.(?:(?:left|center|right)\.)?(.+)$/.exec(key);
  if (side && side[2] !== 'content') add(`${side[1]}.${side[2]}`);
  const caption = /^[a-z-]+\.caption\.(.+)$/.exec(key);
  if (caption) add(`caption.${caption[1]}`);
  if (key.startsWith('admonition.label.<name>.')) add(key.replace('<name>.', ''));
  if (key.startsWith('ulist.marker.<type>.')) add(key.replace('<type>.', ''));
  if (key.startsWith('title-page.')) add(key.replace(/^title-page\.[a-z]+\.(?=font|text-t|line)/, 'title-page.'));
  if (key.startsWith('table.header-cell.')) add(key.replace('header-cell', 'head'));
  if (key.startsWith('table.head.')) add(key.replace('head.', ''));
  if (key.startsWith('toc.dot-leader.font-')) add(key.replace('dot-leader.', ''));
  if (key.startsWith('toc.title.')) add(key.replace('toc.title.', 'heading.h2-'));

  if (key.endsWith('font-size-min')) add('base.font-size-min');

  if (targets.length === 0 && !key.startsWith('base.') && !FOLLOWS_SURROUNDING_TEXT.test(key)) {
    const property = TEXT_PROPERTY.exec(key)?.[1];
    if (property) add(`base.${property}`);
  }
  if (/(?<!column-rule|bottom)-?border-color$/.test(key) && targets.length === 0) add('base.border-color');
  return targets;
}

/** Whether a name with `*` in it, or a plain one, names this setting. */
const names = (pattern, key) =>
  new RegExp(`^${pattern.split('*').map((part) => part.replaceAll(/[.<>]/g, String.raw`\$&`)).join('.+')}$`).test(key);

/**
 * Everything known about every setting, sorted by name.
 *
 * @param inputs - `documentation` (the extracted tables), `converter` (the renderer's source as one
 *   text), `themeValues` (dotted key → the default theme's text), `themeKeys` (flat keys any shipped
 *   theme sets), `deprecated` (older flat name → current one), `pageSizes` and `corrections`.
 */
export function deriveFacts({ documentation, converter, themeValues, themeKeys, deprecated, pageSizes, corrections }) {
  const facts = new Map();
  const documentedDefaults = new Map();
  for (const setting of documentation.settings) {
    facts.set(flatten(setting.key), {
      key: setting.key,
      forms: formsOf(setting.accepts, setting.key, pageSizes),
      documentation: { page: setting.page, ...(setting.anchor ? { anchor: setting.anchor } : {}) },
      source: 'documentation',
    });
    documentedDefaults.set(setting.key, setting.default);
  }

  const containers = new Set(EXTRA_CONTAINERS);
  for (const { key } of facts.values()) {
    const parts = key.split('.');
    for (let length = 1; length < parts.length; length += 1) containers.add(parts.slice(0, length).join('.'));
  }
  const older = new Map(deprecated);
  const documented = new Map(facts);
  const ownNames = /^(role|font_catalog|font_fallbacks|admonition_icon|ulist_marker_(checked|unchecked|disc|circle|square|none))/;
  const undocumented = [
    ...readSettings(converter, containers),
    ...[...themeValues.keys()],
    ...themeKeys.map((flat) => dottedFrom(flat, containers) ?? flat),
  ];
  for (const key of undocumented) {
    const flat = flatten(key);
    if (facts.has(flat) || older.has(flat) || ownNames.test(flat)) continue;
    facts.set(flat, { key, forms: formsFromName(key, documented), source: 'renderer' });
  }

  const matching = (pattern) => {
    const found = [...facts.values()].filter(({ key }) => names(pattern, key));
    if (found.length === 0) throw new Error(`A correction names a setting that does not exist: ${pattern}`);
    return found;
  };
  for (const { settings, reason, removed } of corrections) {
    if (!reason) throw new Error(`The correction of ${settings.join(', ')} has no reason`);
    if (removed) for (const { key } of settings.flatMap(matching)) facts.delete(flatten(key));
  }

  const find = (name) => facts.get(older.get(flatten(name)) ?? flatten(name))?.key;
  for (const [flat, fact] of facts) {
    const fallsBackTo = fallbacksOf(fact.key, documentedDefaults.get(fact.key), converter, find);
    if (fallsBackTo.length > 0) fact.fallsBackTo = fallsBackTo;
    else if (FOLLOWS_SURROUNDING_TEXT.test(fact.key) && TEXT_PROPERTY.test(fact.key)) fact.followsText = true;
    const sameAs = [...older].filter(([, current]) => current === flat).map(([old]) => dottedFrom(old, containers) ?? old);
    if (sameAs.length > 0) fact.sameAs = sameAs;
    const value = themeValues.get(fact.key) ?? [...themeValues].find(([key]) => flatten(key) === flat)?.[1];
    if (value !== undefined) fact.defaultValue = value;
  }

  for (const { settings, reason: _reason, removed, ...changes } of corrections) {
    if (removed) continue;
    for (const fact of settings.flatMap(matching)) {
      Object.assign(fact, changes);
      // What a wrong value does is not in the documentation, so stating it corrects nothing.
      if (Object.keys(changes).some((name) => name !== 'onInvalid' && name !== 'stopsAt')) fact.source = 'correction';
    }
  }
  for (const fact of facts.values()) {
    // A setting the converter never reads replaces nothing, whatever the documentation says.
    const read = fact.fallsBackTo?.filter((target) => !facts.get(flatten(target))?.effect);
    if (read?.length) fact.fallsBackTo = read;
    else delete fact.fallsBackTo;
  }
  for (const { key, fallsBackTo = [], overrides = [] } of facts.values()) {
    for (const target of [...fallsBackTo, ...overrides.map((override) => override.key)]) {
      if (facts.get(flatten(target))?.key !== target) throw new Error(`${key} refers to a setting that does not exist: ${target}`);
    }
  }
  return [...facts.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

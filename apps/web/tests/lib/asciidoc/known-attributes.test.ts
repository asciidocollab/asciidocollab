import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { hasMeaningOfItsOwn } from '@asciidocollab/asciidoc-core';

const TESTS = path.join(__dirname, '../..');

/** What the sources read as an attribute that only a block, a macro or a list has, and words that only look like one. */
const OTHERS = new Set([
  'a add admonition align allowfullscreen alt asciidoc attributeMissing attributeUndefined attribution audio autoplay c call checkbox checked citetitle',
  'cloaked-context coids colabswidth colcount colnumber colpcwidth cols colspan content-type content_model context controls cursor d default-alt',
  'default_attrs delete depth disablepictureinpicture docbook e end entry epub example fallback figure flip float foo format fragment frame grid gsub',
  'guard h halign halign-source has hash height highlight html icon id image indent index invalid-header item itemwidth key keys l label labelwidth',
  'language lead length levels line-comment linenums lines link list listing literal loop loweralpha lowerroman m manpage menu menuitem muted n name open',
  'orientation p page_break pass path pdf playlist pos_attrs positional_attrs poster preload push q r refid reftext reversed rotate rowcount rowspan s',
  'scale scaledwidth section see see-also separator set size skipFrontMatter start stripes style submenus subs synopsis table tableabswidth tablepcwidth',
  'tag tags target targetName term terms text textlabel thematic_break theme type upperalpha upperroman v valign valign-source video whitespace width',
  'window x',
].flatMap((names) => names.split(' ')));

/** Every name that the sources of Asciidoctor.js read, set or list as an attribute. */
function namesInSources(): string[] {
  const folder = path.join(realpathSync(path.join(TESTS, '../node_modules/asciidoctor')), '../@asciidoctor/core/src');
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.js'));
  const text = files.map((file) => readFileSync(path.join(folder, file), 'utf8')).join('\n');
  const patterns = [/(?:[aA]ttr(?:ibute)?s?|_overrides|Locked|\bget|\bset|\bhas|\bdelete)(?:\?\.)?[[(]\s*'([a-z][\w-]*)'/g, /^\s+'?([a-z][\w-]*)'?: ['&]/gm, /[aA]ttr(?:ibute)?s\.([a-z][\w-]*)/g];
  return [...new Set(patterns.flatMap((pattern) => [...text.matchAll(pattern)].map(([, name]) => name)))].toSorted();
}

describe('the names with a meaning of their own', () => {
  const names = namesInSources();

  it('are all that Asciidoctor.js reads as an attribute of the document', () => {
    expect(names.length).toBeGreaterThan(250);
    expect(names.filter((name) => !hasMeaningOfItsOwn(name) && !OTHERS.has(name))).toEqual([]);
  });

  it('are all that make another page of a document that never uses them', () => {
    const { stdout, stderr } = spawnSync(process.execPath, [path.join(TESTS, 'asciidoctor-comparison/named-attributes.mjs')], { input: JSON.stringify([...names, 'product']), encoding: 'utf8', timeout: 50_000 });
    expect(stderr).toBe('');
    const changing: string[] = JSON.parse(stdout);
    expect(changing).toEqual(expect.arrayContaining(['toc', 'sectnums', 'table-caption', 'hide-uri-scheme', 'icons', 'xrefstyle']));
    expect(changing.filter((name) => !hasMeaningOfItsOwn(name))).toEqual([]);
  }, 60_000);
});

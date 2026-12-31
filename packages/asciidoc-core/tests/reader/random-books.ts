import type { ConditionAnswers, IncludeResolver, ReadOptions } from '../../src/reader';

/** Random whole numbers below a limit. */
export type Dice = (limit: number) => number;

/** The file that includes the others. */
export const BOOK = 'main.adoc';

/** The files it can include. The last one is no AsciiDoc, and one of those named in the lines below is never there. */
const PARTS = ['a.adoc', 'b.adoc', 'c.adoc', 'code.rb'] as const;

/** One whose text is not known in some of the books. */
const HIDDEN = 'c.adoc';

/** What the lines are made of. Those that blocks depend on stand there more than once. */
const LINES = [
  '', '', '', '', '', '', 'word', 'word {k}', 'See <<_one>>.', '<<A Text>>', '  indented', '\tb', 'wrapped \\', '-- me', '> quoted', '"q"', '{set:k:1}', '{set:k!}', '{counter2:k}', '{counter:n}', 'x{empty}',
  '* item', '** sub', '. num', 'a::', 'a:: b', 'term;; x', '+', '+', '<1> call', '* t {counter:k}',
  '----', '----', '====', '====', '--', '....', '++++', '____', '////', '```', '|===', '|===', '!===', ',===', 'a|cell {counter:c}', '|x', 'a|* t {counter:k}', '[cols="1a,1"]',
  '== One', '== One', '=== Two {k}', '= Part', '== T footnote:[n]', '== T footnote:q[n]', '== U footnote:q[]', '.T {k} footnote:q[n]', '== T {set:x:1}', 'One', '---', '===', '[[id1]]', '[[id1,A Text]]', '[#id3,reftext=A Text]', '[#id2]', '[[{k}]]',
  '[source]', '[quote]', '[verse]', '[discrete]', '[abstract]', '[partintro]', '[appendix]', '[preface]', '[normal]', '[NOTE]', '[comment]', '.Title {counter:t}', '// c', '///', '//', "'''", 'image::i.png[]', 'toc::[]',
  ':k: v', ':k!:', ':k: {k}w', ':x:', ':x!:', ':leveloffset: +1', ':leveloffset: -1', ':leveloffset!:', ':sectids!:', ':sectids:', ':idprefix: p', ':idseparator: -', ':sectnums:', ':sectnums!:', ':numbered:', ':doctype: book', ':toc:', ':toc: macro', ':attribute-missing: drop-line', ':compat-mode:', ':compat-mode!:', ':w: a \\', ':skip-front-matter:',
  'ifdef::k[]', 'ifdef::x[]', 'ifndef::k[]', 'ifdef::x,k[]', 'ifdef::x+k[]', 'ifndef::x,y[]', 'ifeval::["{k}" == "v"]', 'ifeval::["{x}" == ""]', 'endif::[]', 'endif::[]', 'endif::[]', 'endif::k[]', 'ifdef::k[== In {k}]', 'ifdef::x[----]', String.raw`\ifdef::k[]`,
  'include::a.adoc[]', 'include::b.adoc[]', 'include::c.adoc[]', 'include::{k}.adoc[]', 'include::a.adoc[leveloffset=+1]', 'include::b.adoc[tag=t]', 'include::b.adoc[lines=2..5]', 'include::c.adoc[indent=2]', 'include::c.adoc[depth=1]', 'include::gone.adoc[]', 'include::gone.adoc[opts=optional]', 'include::code.rb[]', 'include::main.adoc[]', String.raw`\include::b.adoc[]`,
  '// tag::t[]', '// end::t[]',
  'x {k} {n} {w}', '* {k} {set:n:2}', '|{n} {set:k:c}', '[{k}]*b* {set:k:{n}}', ':w: pass:q,a[*{k}* {n}]', ':w: {k} image:{k}.png[]', '[id=]', '.T {set:w:t} {k}', 'image::{k}.png[{w}]', 'see image:{w}.png[] pass:a[{k}]', ':imagesdir: d{n}', '{set:imagesdir:e}', '[subs=attributes]',
  '\n[id=]\n== L {k} {set:k:l}\n', '\n[id=]\n== L {counter:n}\n', '\n[id=]\n.L {set:n:5}\nimage::l.png[]\n', '\n|===\na|{counter:n}\n2*a|{k}\n|===\n',
];

const TOPS = ['', '', '= Book\n', '= Book\nAna B\n:k: v\n\n', '= Book\n:doctype: book\n\n', '= cmd(1)\n:doctype: manpage\n\n', '= cmd(1)\n:doctype: manpage\n\n== NAME\n\ncmd - does\n\n', ':doctype: manpage\n== NAME\n\ncmd - does\n\n', '---\ntitle: x\n---\n'];

/** The attributes some of the books are read with. */
const GIVEN: ReadonlyArray<Readonly<Record<string, string>>> = [{}, { x: '' }, { embedded: '' }, { 'skip-front-matter': '' }, { leveloffset: '1' }, { k: 'v', embedded: '' }];

/**
 * What conditions are told, for readings that take over pieces from each other. They are the ways into regions of the lines above.
 */
export const SETTINGS: readonly ConditionAnswers[] = [
  new Map(), new Map([['x', true]]), new Map([['k', true]]), new Map([['k', false], ['x', true]]), new Map([['k', 'v']]), new Map([['"{k}" == "v"', true]]), new Map([['x', false]]),
];

/** The texts of a book. */
export type Files = Readonly<Record<string, string>>;

/** A book, and what it is read with. */
export interface RandomBook {
  /** Its texts at first. */
  readonly files: Files;
  /**
   * The options of the reader, which finds some of the texts.
   *
   * @param files - The texts of now.
   * @returns Options that are the same each time but for the texts.
   */
  optionsFor(files: Files): ReadOptions;
}

/**
 * Random numbers that are the same each time.
 *
 * @param seed - The seed of the run.
 * @param index - The number of the book in it, so that each can be made again by itself.
 * @returns The dice.
 */
export function diceFor(seed: number, index: number): Dice {
  let state = (Math.imul(seed, 0x9E_37_79_B1) ^ Math.imul(index + 1, 0x85_EB_CA_77)) >>> 0;
  return (limit) => {
    state = (state + 0x6D_2B_79_F5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}

const oneOf = <Item>(dice: Dice, items: readonly Item[]): Item => items[dice(items.length)];

function someLines(dice: Dice, count: number): string {
  // Most of the text is harmless, so that not all below the first lines stands in one open block.
  return Array.from({ length: count }, (_, index) => (dice(3) === 0 ? oneOf(dice, LINES) : (index % 2 === 0 ? '' : `word ${index}`))).join('\n') + (dice(3) === 0 ? '' : '\n');
}

/** A region, often a longer one than a piece of a document, with nothing but a line behind it. */
function someRegion(dice: Dice): string {
  const condition = oneOf(dice, LINES.filter((line) => /^if.*\[(?:".*)?\]$/.test(line)));
  const lines = Array.from({ length: 1 + dice(200) }, (_, index) => (dice(40) === 0 ? oneOf(dice, LINES) : `word ${index}`));
  return `\n${condition}\n${lines.join('\n')}\nendif::[]\n${oneOf(dice, LINES)}\n`;
}

/**
 * Makes a book.
 *
 * @param dice - Decides it.
 * @returns Its texts, and how it is read.
 */
export function randomBook(dice: Dice): RandomBook {
  // Above the other lines no block is open where the region starts.
  const long = dice(2) === 0 ? '== One\n' + someRegion(dice) : '';
  const files = Object.fromEntries([[BOOK, oneOf(dice, TOPS) + long + someLines(dice, 20 + dice(300))], ...PARTS.map((name) => [name, someLines(dice, 1 + dice(dice(3) === 0 ? 150 : 20))])]);
  const attributes = new Map(Object.entries(oneOf(dice, GIVEN)));
  const isHidden = dice(3) === 0;
  const isEndless = dice(200) === 0;
  const resolverOf = (texts: Files): IncludeResolver => (target, _, open) => {
    if (texts[target] === undefined || (open.has(target) && !isEndless)) return 'missing';
    return isHidden && target === HIDDEN ? 'unavailable' : { file: target, content: texts[target] };
  };
  return { files, optionsFor: (texts) => ({ file: BOOK, attributes, locked: new Set(['embedded']), resolveInclude: resolverOf(texts) }) };
}

/** Between which lines of a file a line is put in: at its start or its end, above or below a directive, or where a piece ends. */
function bordersOf(lines: readonly string[], ends: readonly number[]): number[] {
  return [0, lines.length, ...ends, ...lines.flatMap((line, index) => (/^(?:if|endif|include)/.test(line) ? [index, index + 1] : []))];
}

/**
 * Changes some of the texts as somebody who edits them does.
 *
 * @param dice - Decides what is changed.
 * @param files - The texts so far.
 * @param ends - The lines of the book at which a reading of it can go on.
 * @returns New texts.
 */
export function edited(dice: Dice, files: Files, ends: readonly number[]): Files {
  const now = { ...files };
  for (let count = dice(4); count > 0; count--) {
    const name = dice(2) === 0 ? BOOK : oneOf(dice, PARTS);
    const lines = now[name].split('\n');
    const at = dice(lines.length + 1);
    const line = Math.min(at, lines.length - 1);
    switch (dice(8)) {
      case 0: {
        lines.splice(at, 1 + dice(3));
        break;
      }
      case 1: {
        lines[line] = oneOf(dice, LINES);
        break;
      }
      case 2: {
        lines[line] += oneOf(dice, [' ', 'x', '[]', '\r']);
        break;
      }
      case 3: {
        const moved = lines.splice(at, 1 + dice(4));
        lines.splice(dice(lines.length + 1), 0, ...moved);
        break;
      }
      case 4:
      case 5: {
        lines.splice(oneOf(dice, bordersOf(lines, name === BOOK ? ends : [])), 0, oneOf(dice, LINES));
        break;
      }
      default: {
        lines.splice(at, 0, oneOf(dice, LINES));
      }
    }
    now[name] = lines.join('\n');
  }
  return now;
}

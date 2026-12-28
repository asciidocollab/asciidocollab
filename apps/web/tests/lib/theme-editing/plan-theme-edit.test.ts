import { effectiveSettings, loadThemeChain, readThemeSource } from '@asciidocollab/shared/theme';
import { planThemeEdit, type ThemeEdit, type ThemeEditContext, type ThemeEditPlan } from '@/lib/theme-editing/plan-theme-edit';
import { applyTextEdits } from '@/lib/theme-editing/theme-text';

/** What the settings of a theme come to, with the other themes of its project. */
function contextOf(text: string, files: Readonly<Record<string, string>> = {}): ThemeEditContext {
  const chain = loadThemeChain({ path: 'my-theme.yml', text, resolvePath: (_from, target) => target.replace('./', ''), readTheme: (path) => files[path] });
  return { settings: effectiveSettings({ source: readThemeSource(text), chain }) };
}

function plan(text: string, edit: ThemeEdit, files?: Readonly<Record<string, string>>): ThemeEditPlan {
  return planThemeEdit(text, edit, contextOf(text, files));
}

/** The file after a change, or the reason that it was refused. */
function change(text: string, edit: ThemeEdit, files?: Readonly<Record<string, string>>) {
  const result = plan(text, edit, files);
  return 'refused' in result ? result.refused : applyTextEdits(text, result.edits);
}

const set = (key: string, value: Extract<ThemeEdit, { kind: 'set-value' }>['value']): ThemeEdit => ({ kind: 'set-value', key, value });
const setPart = (key: string, part: number, value: Extract<ThemeEdit, { kind: 'set-part' }>['value']): ThemeEdit => ({ kind: 'set-part', key, part, value });
const setParents = (...parents: string[]): ThemeEdit => ({ kind: 'set-parents', parents });
const reset = (...keys: string[]): ThemeEdit => ({ kind: 'reset', keys });

type Case = [label: string, before: string, edit: ThemeEdit, after: string];

describe('setting a value that the file has', () => {
  it.each<Case>([
    ['keeps the comment behind it', 'base:\n  font-size: 12 # big\n  font-color: 333333\n', set('base.font-size', 14), 'base:\n  font-size: 14 # big\n  font-color: 333333\n'],
    ['keeps double quotes', 'base:\n  font-color: "333333"\n', set('base.font-color', '1A4E8A'), 'base:\n  font-color: "1A4E8A"\n'],
    ['keeps single quotes', "base:\n  font-family: 'Noto Serif'\n", set('base.font-family', "It's"), "base:\n  font-family: 'It''s'\n"],
    ['writes a colour without quotes where they are not needed', 'link:\n  font-color: 333333\n', set('link.font-color', '1A4E8A'), 'link:\n  font-color: 1A4E8A\n'],
    ['takes a colour with a hash and no quotes for no comment', 'link:\n  font-color: #333333\n', set('link.font-color', '1A4E8A'), 'link:\n  font-color: 1A4E8A\n'],
    ['keeps the comment behind such a colour', 'link:\n  font-color: #333333  # brand\n', set('link.font-color', '1A4E8A'), 'link:\n  font-color: 1A4E8A  # brand\n'],
    ['keeps such a colour beside what changes', 'link:\n  font-color: #333333 # brand\n  font-style: bold\n', set('link.font-style', 'italic'), 'link:\n  font-color: #333333 # brand\n  font-style: italic\n'],
    ['puts a colour of digits in quotes', 'link:\n  font-color: 1A4E8A\n', set('link.font-color', '112233'), "link:\n  font-color: '112233'\n"],
    ['writes a calculation as it is', 'code:\n  font-size: 9\n', set('code.font-size', '$base_font_size * 0.9'), 'code:\n  font-size: $base_font_size * 0.9\n'],
    ['uses the spelling that is there', 'heading_h2_font_color: 333333\n', set('heading.h2-font-color', 'AA0000'), 'heading_h2_font_color: AA0000\n'],
    ['uses the old name that is there', 'blockquote:\n  font_size: 12\n', set('quote.font-size', 13), 'blockquote:\n  font_size: 13\n'],
    ['uses the headings that are there', 'heading:\n  h2:\n    font:\n      color: 333333\n', set('heading.h2-font-color', 'AA0000'), 'heading:\n  h2:\n    font:\n      color: AA0000\n'],
    ['changes the place that counts', 'base:\n  font-size: 12\nbase_font_size: 13\n', set('base.font-size', 14), 'base:\n  font-size: 12\nbase_font_size: 14\n'],
    ['fills in a value that is missing', 'base:\n  font-size: # soon\n  font-color: 333333\n', set('base.font-size', 14), 'base:\n  font-size: 14 # soon\n  font-color: 333333\n'],
    ['works between braces', 'base: {font-size: 12, font-color: 333333}\n', set('base.font-size', 14), 'base: {font-size: 14, font-color: 333333}\n'],
    ['gives a value to a name between braces that has none', 'base: {font-size, font-color: 333333}\n', set('base.font-size', 14), 'base: {font-size: 14, font-color: 333333}\n'],
    ['keeps the line ends of the file', 'base:\r\n  font-size: 12\r\nlink:\r\n  font-color: 333333\r\n', set('base.font-size', 14), 'base:\r\n  font-size: 14\r\nlink:\r\n  font-color: 333333\r\n'],
    ['changes only the values of a list that differ', 'page:\n  margin: [0.5in, 1in,  1in, 2cm] # wide\n', set('page.margin', ['0.5in', '1in', '2in', '2cm']), 'page:\n  margin: [0.5in, 1in,  2in, 2cm] # wide\n'],
    ['changes a value in a list with a line for each', 'page:\n  margin:\n  - 1 # top\n  - 2\n', set('page.margin', [1, 3]), 'page:\n  margin:\n  - 1 # top\n  - 3\n'],
    ['adds values to such a list', 'page:\n  margin:\n    - 1 # top\n    - 2 # right\nbase:\n  font-size: 9\n', set('page.margin', [1, 2, 3, 4]), 'page:\n  margin:\n    - 1 # top\n    - 2 # right\n    - 3\n    - 4\nbase:\n  font-size: 9\n'],
    ['adds values to a list on one line', 'page:\n  margin: [1, 2]\n', set('page.margin', [1, 2, 3]), 'page:\n  margin: [1, 2, 3]\n'],
    ['makes one value out of a list and keeps its comments', 'page:\n  margin: # sides\n    - 1 # top\n    - 2 # right\n', set('page.margin', 5), 'page:\n  # sides\n  # top\n  margin: 5 # right\n'],
    ['makes a shorter list', 'page:\n  margin: [1, 2, 3, 4]\n', set('page.margin', [1, 2]), 'page:\n  margin: [1, 2]\n'],
    ['makes a list out of one value', 'page:\n  margin: 1in\n', set('page.margin', ['1in', 5]), 'page:\n  margin: [1in, 5]\n'],
    ['fills in a value that a list leaves out', 'page:\n  margin:\n    -\n    - 2\n', set('page.margin', [1, 2]), 'page:\n  margin: [1, 2]\n'],
    ['replaces text of several lines', 'footer:\n  recto-right-content: |\n    One\n    Two\n  font-size: 9\n', set('footer.recto-right-content', '{page-number}'), "footer:\n  recto-right-content: '{page-number}'\n  font-size: 9\n"],
    ['takes a value away', 'base:\n  font-color: 333333\n', set('base.font-color', null), 'base:\n  font-color: ~\n'],
    ['writes a flag', 'page:\n  numbering: true\n', set('base.font-kerning', 'none'), 'page:\n  numbering: true\nbase:\n  font-kerning: none\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it('changes nothing when the value is there already', () => {
    expect(plan("base:\n  font-color: '1A4E8A'\n", set('base.font-color', '1A4E8A'))).toEqual({ edits: [] });
    expect(plan('page:\n  margin: [1, 2]\n', set('page.margin', [1, 2]))).toEqual({ edits: [] });
  });
});

describe('setting a value that the file does not have', () => {
  it.each<Case>([
    ['starts an empty file', '', set('base.font-size', 14), 'extends: default\nbase:\n  font-size: 14\n'],
    ['goes below the comments of a file without settings', '# mine', set('base.font-size', 14), '# mine\nextends: default\nbase:\n  font-size: 14\n'],
    ['adds the heading it needs', 'extends: default\n', set('heading.h2-font-color', 'AA0000'), 'extends: default\nheading:\n  h2-font-color: AA0000\n'],
    ['adds it above what is calculated from it', 'extends: default\nlink:\n  font-color: AA0000\n\n# Titles\n# are large\nheading:\n  h1-font-size: $base_font_size * 2\n', set('base.font-size', 14), 'extends: default\nlink:\n  font-color: AA0000\n\nbase:\n  font-size: 14\n# Titles\n# are large\nheading:\n  h1-font-size: $base_font_size * 2\n'],
    ['adds it above that under the same heading', 'heading:\n  line-height: 2\n  h1:\n    font-color: $heading-font-color\n  h2-font-color: $heading-font-color\n', set('heading.font-color', 'AA0000'), 'heading:\n  line-height: 2\n  font-color: AA0000\n  h1:\n    font-color: $heading-font-color\n  h2-font-color: $heading-font-color\n'],
    ['adds it to a heading that is above that already', 'base:\n  line-height: 1.5\nheading:\n  h1-font-size: $base_font_size * 2\n', set('base.font-size', 14), 'base:\n  line-height: 1.5\n  font-size: 14\nheading:\n  h1-font-size: $base_font_size * 2\n'],
    ['adds it to a heading that is below that', 'heading:\n  h1-font-size: $base_font_size * 2\nbase:\n  line-height: 1.5\n', set('base.font-size', 14), 'heading:\n  h1-font-size: $base_font_size * 2\nbase:\n  line-height: 1.5\n  font-size: 14\n'],
    ['adds a calculation below what it is calculated from', 'code:\n  font-size: $base_font_size\nlink:\n  font-size: 9\n', set('base.font-size', '$link_font_size'), 'code:\n  font-size: $base_font_size\nlink:\n  font-size: 9\nbase:\n  font-size: $link_font_size\n'],
    ['adds it to a file whose last line has no end', 'extends: default', set('base.font-size', 14), 'extends: default\nbase:\n  font-size: 14'],
    ['goes under the heading that is there', 'base:\n  font-size: 12 # big\n\nlink:\n  font-color: 333333\n', set('base.font-color', '1A4E8A'), 'base:\n  font-size: 12 # big\n  font-color: 1A4E8A\n\nlink:\n  font-color: 333333\n'],
    ['goes under the innermost heading', 'heading:\n    h2:\n        font-size: 12\n    h3-font-size: 9\n', set('heading.h2-font-color', 'AA0000'), 'heading:\n    h2:\n        font-size: 12\n        font-color: AA0000\n    h3-font-size: 9\n'],
    ['goes under a heading with nothing in it', 'base: # text\nlink:\n  font-color: 333333\n', set('base.font-size', 14), 'base: # text\n  font-size: 14\nlink:\n  font-color: 333333\n'],
    ['goes between braces', 'base: {font-size: 12}\n', set('base.font-color', '1A4E8A'), 'base: {font-size: 12, font-color: 1A4E8A}\n'],
    ['goes between empty braces', 'base: {}\n', set('base.font-size', 12), 'base: {font-size: 12}\n'],
    ['goes behind a last comma', 'base: {font-size: 12, }\n', set('base.font-color', '1A4E8A'), 'base: {font-size: 12, font-color: 1A4E8A }\n'],
    ['goes behind a comment between braces', 'base: {font-size: 12 # big\n  }\n', set('base.font-color', '1A4E8A'), 'base: {font-size: 12, # big\n  font-color: 1A4E8A\n  }\n'],
    ['goes below a comment between braces that have their own lines', 'base: {\n    font-size: 12 # big\n}\n', set('base.font-color', '1A4E8A'), 'base: {\n    font-size: 12, # big\n    font-color: 1A4E8A\n}\n'],
    ['adds no second comma there', 'base: {\n  font-size: 12, # big, and more\n}\n', set('base.font-color', '1A4E8A'), 'base: {\n  font-size: 12, # big, and more\n  font-color: 1A4E8A\n}\n'],
    ['goes below a comment that is all there is between braces', 'base: { # nothing\n}\n', set('base.font-size', 12), 'base: { # nothing\n  font-size: 12\n}\n'],
    ['goes behind the last setting when the comment is further up', 'base: {\n  font-size: 12, # big\n  line-height: 1\n}\n', set('base.font-color', '1A4E8A'), 'base: {\n  font-size: 12, # big\n  line-height: 1, font-color: 1A4E8A\n}\n'],
    ['goes below a comment behind braces between braces', 'role: {\n  lead: {font-size: 12} # big\n}\n', set('role.note.font-size', 12), 'role: {\n  lead: {font-size: 12}, # big\n  note: {font-size: 12}\n}\n'],
    ['needs braces for a name between braces', 'role: {}\n', set('role.lead.font-size', 12), 'role: {lead: {font-size: 12}}\n'],
    ['joins words as the file does', 'base:\n  font_size: 12\n  line_height: 1\n', set('heading.h2-font-color', 'AA0000'), 'base:\n  font_size: 12\n  line_height: 1\nheading:\n  h2_font_color: AA0000\n'],
    ['moves a heading in by as much as the file does', 'base:\n    font-size: 12\n', set('role.lead.font-size', 9), 'base:\n    font-size: 12\nrole:\n    lead:\n        font-size: 9\n'],
    ['starts where the other names start', '  base:\n    font-size: 12\n', set('link.font-color', '1A4E8A'), '  base:\n    font-size: 12\n  link:\n    font-color: 1A4E8A\n'],
    ['follows text of several lines', 'footer:\n  recto-right-content: |\n    One\n', set('footer.font-size', 9), 'footer:\n  recto-right-content: |\n    One\n  font-size: 9\n'],
    ['sets a role', 'role:\n  my-role:\n    font-size: 9\n', set('role.my-role.font-color', '1A4E8A'), 'role:\n  my-role:\n    font-size: 9\n    font-color: 1A4E8A\n'],
    ['keeps the name of a role as it is', 'base:\n  font_size: 12\n  line_height: 1\n', set('role.my-role.font-size', 9), 'base:\n  font_size: 12\n  line_height: 1\nrole:\n  my-role:\n    font_size: 9\n'],
    ['keeps a name from being read as something else', 'role:\n  lead:\n    font-size: 9\n', set('role.no.font-size', 9), "role:\n  lead:\n    font-size: 9\n  'no':\n    font-size: 9\n"],
    ['sets an admonition', 'extends: default\n', set('admonition.icon.my_note.stroke-color', '1A4E8A'), 'extends: default\nadmonition:\n  icon:\n    my_note:\n      stroke-color: 1A4E8A\n'],
    ['does not take the name of an admonition apart', 'admonition:\n  icon:\n    my:\n      size: 9\n', set('admonition.icon.my_note.size', 12), 'admonition:\n  icon:\n    my:\n      size: 9\n    my_note:\n      size: 12\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });
});

describe('a text that keeps the blank lines behind it', () => {
  const text = 'footer:\n  recto-right-content: |+\n    One\n\n\n';

  it.each<Case>([
    ['has them when a setting comes behind it at the end of the file', text, set('footer.font-size', 9), `${text}  font-size: 9\n`],
    ['has them when a heading comes behind it', text, set('base.font-size', 9), `${text}base:\n  font-size: 9\n`],
    ['has them when a setting comes between it and another', `${text}base:\n  font-size: 9\n`, set('footer.font-size', 9), `${text}  font-size: 9\nbase:\n  font-size: 9\n`],
    ['has them in a file with other line ends', text.replaceAll('\n', '\r\n'), set('footer.font-size', 9), `${text}  font-size: 9\n`.replaceAll('\n', '\r\n')],
    ['has them when it is folded and says how far it is moved in', 'x: >2+\n  One\n\n', set('base.font-size', 9), 'x: >2+\n  One\n\nbase:\n  font-size: 9\n'],
    ['gets no more of them when what follows is taken out', `${text}base:\n  font-size: 9\n\n\nlink:\n  font-size: 8\n`, reset('base.font-size'), `${text}link:\n  font-size: 8\n`],
    ['gets no more of them when several that follow are taken out', `${text}base:\n  font-size: 9\n\nlink:\n  font-size: 8\n\ncode:\n  font-size: 7\n`, reset('base.font-size', 'link.font-size'), `${text}code:\n  font-size: 7\n`],
    ['leaves the blank lines behind a setting that has another one above it', `${text}base:\n  font-size: 9\nlink:\n  font-size: 8\n\ncode:\n  font-size: 7\n`, reset('link.font-size'), `${text}base:\n  font-size: 9\n\ncode:\n  font-size: 7\n`],
    ['leaves the blank lines behind a comment that stays', `${text}base:\n  # big\n  font-size: 9\n\nlink:\n  font-size: 8\n`, reset('base.font-size'), `${text}  # big\n\nlink:\n  font-size: 8\n`],
  ])('%s', (_, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
    const texts = [before, after].map((file) => readThemeSource(file).definitions[0].value);
    expect(texts[1]).toBe(texts[0]);
  });

  it('is not needed for a text whose last line has no end', () => {
    expect(change('x:\n  - |\n    One', set('base.font-size', 9))).toBe('x:\n  - |\n    One\nbase:\n  font-size: 9');
    expect(change('x: |\n  One', set('base.font-size', 9))).toBe('x: |\n  One\nbase:\n  font-size: 9');
    expect(change('x: |+\n  One', set('base.font-size', 9))).toBe('x: |+\n  One\nbase:\n  font-size: 9');
  });
});

describe('a calculation, which only knows what is above it', () => {
  it.each<Case>([
    ['gets a line of its own when its heading ends before what it refers to', 'table:\n  border-width: 1\nbrand_color: 1A4E8A\n', set('table.border-color', '$brand_color'), 'table:\n  border-width: 1\nbrand_color: 1A4E8A\ntable-border-color: $brand_color\n'],
    ['goes under its heading when that is no higher', 'brand_color: 1A4E8A\ntable:\n  border-width: 1\nlink:\n  font-size: 9\n', set('table.border-color', '$brand_color'), 'brand_color: 1A4E8A\ntable:\n  border-width: 1\n  border-color: $brand_color\nlink:\n  font-size: 9\n'],
    ['goes above what is calculated from it when it refers to nothing in this file', 'code:\n  font-size: $base_font_size\n', set('base.font-size', '$base_line_height_length'), 'base:\n  font-size: $base_line_height_length\ncode:\n  font-size: $base_font_size\n'],
    ['goes between what it is calculated from and what is calculated from it', 'base:\n  font-size: 10\nheading:\n  h2-font-size: $heading_h1_font_size * 0.5\n', set('heading.h1-font-size', '$base_font_size * 4'), 'base:\n  font-size: 10\nheading:\n  h1-font-size: $base_font_size * 4\n  h2-font-size: $heading_h1_font_size * 0.5\n'],
    ['goes above the first that is not too high for it', 'code:\n  font-size: $base_font_size\nlink:\n  font-size: 9\ntable:\n  font-size: $base_font_size\n', set('base.font-size', '$link_font_size'), 'code:\n  font-size: $base_font_size\nlink:\n  font-size: 9\nbase:\n  font-size: $link_font_size\ntable:\n  font-size: $base_font_size\n'],
    ['stays below what it is calculated from in the same part as what is calculated from it', 'code:\n  font-size: 9\n  line-height: $base_font_size\n', set('base.font-size', '$code_font_size'), 'code:\n  font-size: 9\n  line-height: $base_font_size\nbase:\n  font-size: $code_font_size\n'],
    ['can refer to what it replaces', 'base:\n  font-size: 12\n', set('base.font-size', '$base_font_size * 2'), 'base:\n  font-size: $base_font_size * 2\n'],
    ['stays where it is when it referred to the same before', 'code:\n  font-size: $link_font_size * 2\nlink:\n  font-size: 9\n', set('code.font-size', '$link_font_size * 3'), 'code:\n  font-size: $link_font_size * 3\nlink:\n  font-size: 9\n'],
  ])('%s', (_, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it.each<[string, string, ThemeEdit, number]>([
    ['a value that is higher already', 'base:\n  font-size: 10.5\n  line-height-length: 15\n', set('base.font-size', '$base_line_height_length * 0.7'), 3],
    ['one side of such a value', 'page:\n  margin: [1, 2, 3, 4]\nbase:\n  font-size: 12\n', setPart('page.margin', 0, '$base_font_size'), 4],
    ['a value of a role, which needs its heading', 'role:\n  warn:\n    font-size: 9\nbrand_color: 1A4E8A\n', set('role.warn.font-color', '$brand_color'), 4],
  ])('is refused, with the line it needs, for %s', (_, before, edit, line) => {
    expect(change(before, edit)).toEqual({ reason: 'set-later', lines: [line] });
  });
});

describe('a setting whose name others begin with', () => {
  it.each<Case>([
    ['is written with the other mark beside a heading of the same name', 'title-page:\n  text-align: left\n', set('title-page', true), 'title-page:\n  text-align: left\ntitle_page: true\n'],
    ['is written with a hyphen beside one with an underscore', 'title_page:\n  text_align: left\n', set('title-page', true), 'title_page:\n  text_align: left\ntitle-page: true\n'],
    ['is written in one line when its name has no such mark', 'page:\n  margin:\n    inner: 9\n', set('page.margin', 5), 'page:\n  margin:\n    inner: 9\npage-margin: 5\n'],
    ['leaves room for the others', 'extends: default\ntitle-page: true\n', set('title-page.text-align', 'left'), 'extends: default\ntitle-page: true\ntitle-page-text-align: left\n'],
    ['leaves room for others with more names', 'title-page: true\n', set('title-page.logo.top', '10%'), 'title-page: true\ntitle-page-logo:\n  top: 10%\n'],
  ])('%s', (_, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });
});

describe('a text of digits, which the renderer would read as a number even in quotes', () => {
  it.each<Case>([
    ['is marked as a text', 'extends: default\n', set('footer.recto.right.content', '2024'), "extends: default\nfooter:\n  recto:\n    right:\n      content: !!str '2024'\n"],
    ['is marked in the place of another', 'footer:\n  recto-right-content: Page # end\n', set('footer.recto.right.content', '007'), "footer:\n  recto-right-content: !!str '007' # end\n"],
    ['keeps the mark that is there', "footer:\n  recto-right-content: !!str '2024'\n", set('footer.recto.right.content', '2025'), "footer:\n  recto-right-content: !!str '2025'\n"],
    ['loses the mark when it is no longer needed', "footer:\n  recto-right-content: !!str '2024' # end\n", set('footer.recto.right.content', 'Page'), "footer:\n  recto-right-content: 'Page' # end\n"],
    ['needs none between braces or for a colour', 'link: {font-size: 9}\n', set('link.font-color', '112233'), "link: {font-size: 9, font-color: '112233'}\n"],
  ])('%s', (_, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });
});

describe('setting one part of a value', () => {
  it.each<Case>([
    ['keeps the others of a single number with a point', 'page:\n  margin: 10.0\n', setPart('page.margin', 0, 20), 'page:\n  margin: [20, 10.0, 10.0, 10.0]\n'],
    ['keeps the others in a list of such numbers', 'page:\n  margin: [0.5in, 12.0, 10, 12]\n', setPart('page.margin', 0, 20), 'page:\n  margin: [20, 12.0, 10, 12]\n'],
  ])('%s', (_, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it('never takes a value for nothing that cannot be a part', () => {
    expect(change('page:\n  margin: [{a: 1}, 2]\n', setPart('page.margin', 1, 20))).toEqual({ reason: 'other-changes' });
  });

  it.each<Case>([
    ['of a list with all parts', 'page:\n  margin: [1in, 2, 3, 4]\n', setPart('page.margin', 3, 9), 'page:\n  margin: [1in, 2, 3, 9]\n'],
    ['of one value for all', 'page:\n  margin: 1in\n', setPart('page.margin', 3, 9), 'page:\n  margin: [1in, 1in, 1in, 9]\n'],
    ['of one that is calculated', 'page:\n  margin: $base_font_size * 2\n', setPart('page.margin', 0, 9), 'page:\n  margin: [9, $base_font_size * 2, $base_font_size * 2, $base_font_size * 2]\n'],
    ['of two values', 'page:\n  margin: [1in, 2]\n', setPart('page.margin', 3, 9), 'page:\n  margin: [1in, 2, 1in, 9]\n'],
    ['of three values', 'page:\n  margin: [1in, 2, 3]\n', setPart('page.margin', 0, 9), 'page:\n  margin: [9, 2, 3, 2]\n'],
    ['of a list with a line for each', 'page:\n  margin:\n    - 1 # top\n    - 2\n', setPart('page.margin', 0, 9), 'page:\n  margin:\n    - 9 # top\n    - 2\n    - 1\n    - 2\n'],
    ['of a list that leaves one out', 'page:\n  margin:\n    -\n    - 2\n    - 3\n    - 4\n', setPart('page.margin', 3, 9), 'page:\n  margin: [~, 2, 3, 9]\n'],
    ['of rows and columns', 'table:\n  grid-width: 1\n', setPart('table.grid-width', 1, 0), 'table:\n  grid-width: [1, 0]\n'],
    ['that is a colour, of one colour in digits', 'table:\n  border-color: 112233\n', setPart('table.border-color', 0, 'FF0000'), "table:\n  border-color: [FF0000, '112233', '112233', '112233']\n"],
    // The renderer takes a list for a border as a colour for each side, and one for the lines as a single colour.
    ['that is a colour, of three written as digits', 'table:\n  border-color: [1, 2, 3]\n', setPart('table.border-color', 1, 'FF0000'), 'table:\n  border-color: [1, FF0000, 3, 2]\n'],
    ['that is a colour, of one written as numbers', 'table:\n  grid-color: [1, 2, 3]\n', setPart('table.grid-color', 1, 'FF0000'), 'table:\n  grid-color: [[1, 2, 3], FF0000]\n'],
    ['of a page size in numbers', 'page:\n  size: [400, 600]\n', setPart('page.size', 1, 500), 'page:\n  size: [400, 500]\n'],
    ['of a value that comes from a parent', 'extends: default\n', setPart('page.margin', 3, 9), 'extends: default\npage:\n  margin: [36, 48.24, 48.24, 9]\n'],
    ['of a length that nothing sets', '', setPart('abstract.padding', 0, 9), 'extends: default\nabstract:\n  padding: [9, 0, 0, 0]\n'],
    ['of a colour that follows another setting', 'base:\n  font-size: 9\n', setPart('table.grid-color', 0, 'FF0000'), "base:\n  font-size: 9\ntable:\n  grid-color: [FF0000, '000000']\n"],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it('leaves the other parts empty when it is not known what they are', () => {
    expect(planThemeEdit('v: 1\n', setPart('table.grid-color', 0, 'FF0000'))).toEqual({ edits: [{ from: 4, to: 4, insert: '\ntable:\n  grid-color: [FF0000, ~]' }] });
  });

  it('writes calculated values without the many digits they have', () => {
    const files = { 'house.yml': 'extends: default\nbase:\n  font-size: 11\ncode:\n  padding: $base_font_size * 1.1\nadmonition:\n  icon:\n    tip:\n      name: far-bell\n      size: $base_font_size * 1.1\n' };
    const based = 'extends: ./house.yml\n';
    expect(change(based, setPart('code.padding', 0, 5), files)).toBe(`${based}code:\n  padding: [5, 12.1, 12.1, 12.1]\n`);
    expect(change(`${based}code:\n  padding: [1, 2, 3, 4]\n`, { kind: 'reset-part', key: 'code.padding', part: 1 }, files)).toBe(`${based}code:\n  padding: [1, 12.1, 3, 4]\n`);
    expect(change(based, set('admonition.icon.tip.name', 'far-star'), files)).toContain('      size: 12.1\n');
  });

  it('changes nothing when the part has the value already', () => {
    expect(plan('page:\n  margin: 1in\n', setPart('page.margin', 3, '1in'))).toEqual({ edits: [] });
  });

  it('refuses a part of a value that other settings share', () => {
    expect(change('page:\n  margin: &sides [1in, 2in]\n  margin-rotated: *sides\n', setPart('page.margin-rotated', 0, '3in'))).toEqual({ reason: 'shared', line: expect.any(Number) });
  });

  it('refuses a part that there is not', () => {
    expect(change('', setPart('page.margin', 4, 1))).toEqual({ reason: 'value' });
    expect(change('', setPart('base.font-size', 0, 1))).toEqual({ reason: 'value' });
  });

  it('gives one part back to the parent and keeps the others', () => {
    const parent = { 'house.yml': 'extends: default\npage:\n  margin: [10, 20]\n' };
    const text = 'extends: ./house.yml\npage:\n  margin: [1, 2, 3, 4]\n';
    expect(change(text, { kind: 'reset-part', key: 'page.margin', part: 3 }, parent)).toBe('extends: ./house.yml\npage:\n  margin: [1, 2, 3, 20]\n');
    expect(change('page:\n  margin: 5\n', { kind: 'reset-part', key: 'page.margin', part: 0 })).toBe('page:\n  margin: [0, 5, 5, 5]\n');
  });
});

describe('resetting', () => {
  it.each<Case>([
    ['takes the setting out', 'base:\n  font-size: 12\n  font-color: 333333\n', reset('base.font-size'), 'base:\n  font-color: 333333\n'],
    ['takes an empty heading out', 'extends: default\nheading:\n  h2:\n    font-size: 12\nbase:\n  font-size: 9\n', reset('heading.h2-font-size'), 'extends: default\nbase:\n  font-size: 9\n'],
    ['leaves nothing of a colour with a hash', 'link:\n  font-color: #333333\nbase:\n  font-size: 12\n', reset('link.font-color'), 'base:\n  font-size: 12\n'],
    ['keeps every comment', '# mine\nbase: # text\n  # how big\n  font-size: 12 # big\n  # end\nlink:\n  font-color: 333333\n', reset('base.font-size'), '# mine\n# text\n  # how big\n  # big\n  # end\nlink:\n  font-color: 333333\n'],
    ['takes every spelling out', 'base:\n  font-size: 12\n  font_size: 13\nbase_font_size: 14\nlink:\n  font-color: 333333\n', reset('base.font-size'), 'link:\n  font-color: 333333\n'],
    ['keeps settings that are more general or more specific', 'heading:\n  font-color: 111111\n  h2-font-color: 222222\n  h3-font-color: 333333\n', reset('heading.h2-font-color'), 'heading:\n  font-color: 111111\n  h3-font-color: 333333\n'],
    ['takes a list with a line for each out', 'page:\n  margin:\n    - 1 # top\n    - 2\n  layout: portrait\n', reset('page.margin'), 'page:\n    # top\n  layout: portrait\n'],
    ['takes the first entry between braces out', 'base: {font-size: 12, font-color: 333333}\n', reset('base.font-size'), 'base: {font-color: 333333}\n'],
    ['takes the last entry between braces out', 'base: {font-size: 12, font-color: 333333}\n', reset('base.font-color'), 'base: {font-size: 12}\n'],
    ['takes several entries between braces out', 'base: {font-size: 12, font-color: 333333, line-height: 1}\n', reset('base.font-color', 'base.line-height'), 'base: {font-size: 12}\n'],
    ['takes braces with nothing in them out', 'base: {font-size: 12}\nlink:\n  font-color: 333333\n', reset('base.font-size'), 'link:\n  font-color: 333333\n'],
    ['takes out several settings', 'base:\n  font-size: 12\nlink:\n  font-color: 333333\ncode:\n  font-size: 9\n', reset('base.font-size', 'link.font-color'), 'code:\n  font-size: 9\n'],
    ['can leave nothing', 'base:\n  font-size: 12', reset('base.font-size'), ''],
    ['leaves a file alone that does not have the setting', 'base:\n  font-size: 12\n', reset('base.font-color'), 'base:\n  font-size: 12\n'],
    ['takes a value out that others calculate with when a parent has one too', 'extends: default\nbase:\n  font-size: 12\ncode:\n  font-size: $base_font_size\n', reset('base.font-size'), 'extends: default\ncode:\n  font-size: $base_font_size\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it.each([
    ['codespan:\n  background-color: F5F5F5\nbutton:\n  background-color: $literal_background_color\n', 'codespan.background-color'],
    ['quote:\n  font-size: 9\nbutton:\n  font-size: $blockquote-font-size * 2\n', 'quote.font-size'],
    ['base:\n  text-align: left\nheading:\n  text-align: $base_align\n', 'base.text-align'],
  ])('refuses to take out a value that others calculate with under an older name: %j', (text, key) => {
    expect(change(text, reset(key))).toEqual({ reason: 'used', lines: [4] });
  });

  it('refuses to take out a value that others calculate with, and says where', () => {
    const text = 'brand:\n  accent-color: AA0000\nlink:\n  font-color: $base_font_color\nbase:\n  font-color: 112233\ncode:\n  font-color: $base-font-color\n';
    expect(change(text, reset('base.font-color'))).toEqual({ reason: 'used', lines: [4, 8] });
    expect(change(text, reset('base.font-color', 'link.font-color', 'code.font-color'))).toBe('brand:\n  accent-color: AA0000\n');
  });
});

describe('the first part of a value in an empty file', () => {
  it.each([
    ['', 'page.margin', 0, '1in', 'extends: default\npage:\n  margin: [1in, 0.67in, 0.67in, 0.67in]\n'],
    ['# ours\n', 'code.padding', 1, 9, '# ours\nextends: default\ncode:\n  padding: [11, 9, 11, 11]\n'],
  ])('leaves the others as the default theme has them: %j, %s', (text, key, part, value, after) => {
    const settings = effectiveSettings({ source: readThemeSource(after), chain: loadThemeChain({ path: 'my-theme.yml', text: after, resolvePath: () => undefined, readTheme: () => undefined }) });
    const changed = change(text, setPart(key, part, value));
    expect(typeof changed).toBe('string');
    const result = effectiveSettings({ source: readThemeSource(String(changed)), chain: loadThemeChain({ path: 'my-theme.yml', text: String(changed), resolvePath: () => undefined, readTheme: () => undefined }) });
    expect(result.get(key)?.value).toEqual(settings.get(key)?.value);
  });
});

describe('an icon, which the PDF takes from one theme as a whole', () => {
  const FILES = { 'house.yml': 'extends: default\nadmonition:\n  icon:\n    tip:\n      name: far-bell\n      stroke-color: FF0000\n      size: 30\n' };
  const BASED = 'extends: ./house.yml\n';
  const WHOLE = `${BASED}admonition:\n  icon:\n    tip:\n      name: far-bell\n      stroke-color: FF0000\n      size: 40\n`;

  it('keeps its other inherited values when one is set', () => {
    expect(change(BASED, set('admonition.icon.tip.size', 40), FILES)).toBe(WHOLE);
    expect(change(WHOLE, set('admonition.icon.tip.size', 50), FILES)).toBe(WHOLE.replace('40', '50'));
    expect(change('extends: default\n', set('admonition.icon.tip.size', 40))).toBe('extends: default\nadmonition:\n  icon:\n    tip:\n      size: 40\n');
  });

  it('gets the inherited value back for one that is reset beside others', () => {
    expect(change(WHOLE, reset('admonition.icon.tip.size'), FILES)).toBe(WHOLE.replace('40', '30'));
    expect(change(WHOLE, reset('admonition.icon.tip.name'), FILES)).toEqual({ reason: 'icon' });
    expect(change(`${WHOLE}base:\n  font-size: 9\n`, reset('base.font-size', 'admonition.icon.tip.size'), FILES)).toBe(WHOLE.replace('40', '30'));
    expect(change(WHOLE, reset('admonition.icon.tip.name', 'admonition.icon.tip.stroke-color', 'admonition.icon.tip.size'), FILES)).toBe(BASED);
    expect(change('admonition:\n  icon:\n    tip:\n      name: far-bell\n      size: 9\n', reset('admonition.icon.tip.size'))).toBe('admonition:\n  icon:\n    tip:\n      name: far-bell\n');
  });

  it('goes to the last block of the icon, which drops the ones before', () => {
    const earlier = 'admonition:\n  icon:\n    tip:\n      stroke-color: FF0000\n';
    const last = 'admonition_icon_tip:\n  size: 20\n';
    expect(change(earlier + last, set('admonition.icon.tip.stroke-color', '1A4E8A'))).toBe(`${earlier + last}  stroke_color: 1A4E8A\n`);
    // Without the last block, the colour of the one before would count again.
    expect(change(earlier + last, reset('admonition.icon.tip.size'))).toEqual({ reason: 'other-changes' });
    expect(change(earlier + last, reset('admonition.icon.tip.size', 'admonition.icon.tip.stroke-color'))).toBe('');
  });
});

describe('a theme whose parent is not loaded or cannot be used', () => {
  const BASED = 'extends: ./company.yml\n';
  const MARGIN = `${BASED}page:\n  margin: [1, 2, 3, 4]\n`;
  const ICON = `${BASED}admonition:\n  icon:\n    tip:\n      name: far-bell\n      size: 9\n`;

  it.each<[string, string, ThemeEdit]>([
    ['one side of a margin that the parent may set', BASED, setPart('page.margin', 3, '1in')],
    ['the way back for one side', MARGIN, { kind: 'reset-part', key: 'page.margin', part: 3 }],
    ['the first value of an icon', BASED, set('admonition.icon.tip.size', 9)],
    ['the first value of an icon with a name of its own', BASED, set('admonition.icon.brand.size', 9)],
    ['the way back for one of the values of an icon', ICON, reset('admonition.icon.tip.size')],
    ['a font to declare', BASED, { kind: 'use-project-font', key: 'base.font-family', font: { name: 'Brand', paths: { normal: 'a.ttf', bold: 'a.ttf', italic: 'a.ttf', boldItalic: 'a.ttf' } } }],
  ])('is not given %s', (_label, text, edit) => {
    expect(change(text, edit)).toEqual({ reason: 'parent-unknown' });
  });

  it.each<Case>([
    ['a whole margin', BASED, set('page.margin', 5), `${BASED}page:\n  margin: 5\n`],
    ['one side of its own margin', MARGIN, setPart('page.margin', 3, 5), MARGIN.replace('4', '5')],
    ['another value of its own icon', ICON, set('admonition.icon.tip.size', 12), ICON.replace('9', '12')],
    ['the way back for a whole icon', ICON, reset('admonition.icon.tip.name', 'admonition.icon.tip.size'), BASED],
  ])('still takes %s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });
});

describe('the fonts a theme declares', () => {
  const OWN = 'extends: default\nfont:\n  catalog:\n    merge: true\n    # ours\n    Brand:\n      normal: brand.ttf\n      bold: brand.ttf\n';

  it('are taken out as a whole', () => {
    expect(change(`${OWN}  fallbacks: [M+ 1p Fallback]\n`, reset('font.catalog'))).toBe('extends: default\nfont:\n    # ours\n  fallbacks: [M+ 1p Fallback]\n');
    expect(change(OWN, reset('font.catalog'))).toBe('extends: default\n    # ours\n');
    expect(change('extends: default\nfont_catalog:\n  Brand: brand.ttf\n', reset('font.catalog'))).toBe('extends: default\n');
    expect(change('extends: default\nfont:\n  catalog:\n', reset('font.catalog'))).toBe('extends: default\n');
    expect(change('extends: default\nfont:\n  catalog: {}\n', reset('font.catalog'))).toBe('extends: default\n');
    expect(change('extends: default\nfont:\n  catalog:\n    Brand: {}\n  fallbacks: []\n', reset('font.catalog'))).toBe('extends: default\nfont:\n  fallbacks: []\n');
    expect(change('extends: default\nnone: &none {}\nfont:\n  catalog: *none\n', reset('font.catalog'))).toEqual({ reason: 'shared', line: 4 });
    expect(change('extends: default\nfont_catalog: ~\n', reset('font.catalog'))).toBe('extends: default\n');
    expect(change('font_catalog:\n  Brand: brand.ttf\nbase:\n  font-size: 9\n', reset('font.catalog'))).toBe('base:\n  font-size: 9\n');
    expect(change('font_catalog:\n  Brand: brand.ttf\nbase:\n  font-family: Brand\n', reset('font.catalog'))).toEqual({ reason: 'font-used', lines: [4] });
  });

  it('stay while the theme uses one of them', () => {
    const used = `${OWN}  fallbacks: [Brand]\nbase:\n  font-family: Brand\n`;
    expect(change(used, reset('font.catalog'))).toEqual({ reason: 'font-used', lines: [9, 11] });
    expect(change(used, reset('font.catalog', 'base.font-family', 'font.fallbacks'))).toBe('extends: default\n    # ours\n');
  });

  it('stay while a setting comes to one of them by way of another name', () => {
    const used = `brand-face: Brand\n${OWN}  fallbacks: [$brand-face]\nbase:\n  font-family: $brand-face\nheading:\n  font-family: $base-font-family\n`;
    expect(change(used, reset('font.catalog'))).toEqual({ reason: 'font-used', lines: [10, 12] });
    // The heading follows the text.
    expect(change(used, reset('font.catalog', 'base.font-family', 'font.fallbacks'))).toBe('brand-face: Brand\nextends: default\n    # ours\nheading:\n  font-family: $base-font-family\n');
  });

  it('are no value to be set', () => {
    expect(change('extends: default\n', set('font.catalog', ['Noto Serif']))).toEqual({ reason: 'value' });
  });
});

describe('choosing the themes a theme is based on', () => {
  it.each<Case>([
    ['replaces one', 'extends: default # start\nbase:\n  font-size: 12\n', setParents('base'), 'extends: base # start\nbase:\n  font-size: 12\n'],
    ['makes a list', 'extends: default\n', setParents('default', './house.yml'), "extends: [default, './house.yml']\n"],
    ['adds to a list', 'extends:\n  - default\n', setParents('default', 'house'), 'extends:\n  - default\n  - house\n'],
    ['makes one of a list', 'extends: [default, base]\n', setParents('base'), 'extends: base\n'],
    ['starts with it, below the comments', '# mine\n\nbase:\n  font-size: 12\n', setParents('default'), '# mine\n\nextends: default\nbase:\n  font-size: 12\n'],
    ['starts an empty file', '', setParents('default'), 'extends: default\n'],
    ['takes it out', 'extends: default\nbase:\n  font-size: 12\n', setParents(), 'base:\n  font-size: 12\n'],
    ['changes nothing when it is so already', 'extends: default\n', setParents('default'), 'extends: default\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it('refuses a shared place and a name no file can hold', () => {
    expect(change('extends: &x default\n', setParents('base'))).toEqual({ reason: 'shared', line: 1 });
    expect(change('', setParents('\uD800'))).toEqual({ reason: 'value' });
  });
});

describe('what is refused', () => {
  it.each<[string, string, ThemeEdit, object]>([
    ['a file that cannot be read', 'base:\n  - [\n', set('base.font-size', 1), { reason: 'unreadable' }],
    ['a setting that there is not', '', set('base.bananas', 1), { reason: 'unknown-setting' }],
    ['a reset of a setting that there is not', '', reset('base.font-size', 'base.bananas'), { reason: 'unknown-setting' }],
    ['a value with an anchor', 'base:\n  font-size: &size 12\ncode:\n  font-size: *size\n', set('base.font-size', 1), { reason: 'shared', line: 2 }],
    ['a value that stands for another one', 'base:\n  font-size: &size 12\ncode:\n  font-size: *size\n', set('code.font-size', 1), { reason: 'shared', line: 4 }],
    ['one side of a margin with an anchor', 'page:\n  margin: [&a 20, 30, 40, 50]\ncode:\n  padding: *a\n', setPart('page.margin', 0, 25), { reason: 'shared', line: 2 }],
    ['another side of it', 'page:\n  margin: [&a 20, 30, 40, 50]\ncode:\n  padding: *a\n', set('page.margin', [20, 30, 40, 5]), { reason: 'shared', line: 2 }],
    ['the reset of a value with an anchor', 'base:\n  font-size: &size 12\ncode:\n  font-size: *size\n', reset('base.font-size'), { reason: 'shared', line: 2 }],
    ['an addition to a heading with an anchor', 'base: &text\n  font-size: 12\ncode:\n  <<: *text\n', set('base.font-color', 'AA0000'), { reason: 'shared', line: 1 }],
    ['a value that a merge brings in', 'base: &text\n  font-size: 12\ncode:\n  <<: *text\n', set('code.font-size', 1), { reason: 'shared', line: 4 }],
    ['a name the PDF cannot use for a role', '', set('role.my_role.font-size', 1), { reason: 'name', problem: 'underscore' }],
    ['a name the PDF cannot use for an admonition', '', set('admonition.icon.my-note.size', 1), { reason: 'name', problem: 'hyphen' }],
    ['a number that is none', '', set('base.font-size', Number.NaN), { reason: 'value' }],
    ['half a character', 'base:\n  font-family: x\n', set('base.font-family', '\uD800'), { reason: 'value' }],
    ['half a character in a list', 'page:\n  margin: [1, 2]\n', set('page.margin', [1, '\uD800']), { reason: 'value' }],
    ['half a character as a part', 'page:\n  margin: [1, 2]\n', setPart('page.margin', 0, '\uD800'), { reason: 'value' }],
    ['a file that is all between braces', '{base: {font-size: 12}}\n', set('link.font-size', 1), { reason: 'other-changes' }],
  ])('%s', (_label, text, edit, refusal) => {
    expect(change(text, edit)).toEqual(refusal);
  });
});

describe('text that tries to be more than a value', () => {
  const FILE = 'extends: default\nbase:\n  font-size: 12\nlink:\n  font-color: 333333 # blue\n';
  const HOSTILE = [
    'x\nbase:\n  font-size: 99', 'x: y', 'x # y', '# x', '- x', '[x', 'x]', '{x: y}', '*x', '&x y', '!!ruby/object x', '%x', '@x', '`x', '|', '>', '? x', "'", '"', String.raw`\n`,
    'x\r', 'x\u0085y: z', 'x\u2028y: z', '\u0000', '\uFEFFx', 'yes', 'No', 'null', '~', '', ' ', ' x ', '1_000', '0x1F', '1:30', '2024-01-01', '.inf', '<<', '=', ':x', '---', '...', '\t', '😀', '\u{E0001}', 'a'.repeat(200), '__proto__', 'constructor',
  ];

  it.each(HOSTILE)('writes %j as one value and nothing else', (value) => {
    for (const edit of [set('base.font-family', value), set('link.font-color', value), setPart('page.margin', 1, value)]) {
      const after = change(FILE, edit);
      if (typeof after !== 'string') throw new Error(`refused: ${JSON.stringify(after)}`);
      const { definitions } = readThemeSource(after);
      const key = 'key' in edit ? edit.key.replaceAll(/[.-]/g, '_') : '';
      const others = definitions.filter((definition) => definition.key !== key);
      expect(others.map(({ key: name, text }) => [name, text])).toEqual(
        [['extends', 'default'], ['base_font_size', '12'], ['link_font_color', '333333']].filter(([name]) => name !== key),
      );
      const changed = definitions.find((definition) => definition.key === key);
      expect(edit.kind === 'set-part' ? changed?.value : [changed?.value]).toContain(value);
      expect(after.split('\n').length - FILE.split('\n').length).toBeLessThanOrEqual(2);
      expect(after).toContain('# blue');
    }
  });

  it.each(HOSTILE)('never makes %j the name of a role', (name) => {
    const after = change(FILE, set(`role.${name}.font-size`, 9));
    if (typeof after === 'string') expect(readThemeSource(after).definitions.map(({ path }) => path).at(-1)).toEqual(['role', name, 'font-size']);
    else expect(['name', 'unknown-setting']).toContain(after.reason);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect('font-size' in {}).toBe(false);
  });
});

const removeName = (family: 'role' | 'admonition', name: string): ThemeEdit => ({ kind: 'remove-name', family, name });
const rename = (family: 'role' | 'admonition', name: string, to: string): ThemeEdit => ({ kind: 'rename-name', family, name, to });

describe('removing a role or a kind of admonition', () => {
  it.each<Case>([
    ['takes out its block and leaves the others', 'role:\n  warning:\n    font-color: FF0000 # red\n  brand:\n    font-size: 12\n', removeName('role', 'warning'), 'role:\n    # red\n  brand:\n    font-size: 12\n'],
    ['takes out the heading of the last one', 'extends: default\nrole:\n  warning:\n    font-color: FF0000\n    font-style: bold\nbase:\n  font-size: 12\n', removeName('role', 'warning'), 'extends: default\nbase:\n  font-size: 12\n'],
    ['finds it in every form', 'role:\n  warning:\n    font-color: FF0000\nrole_warning_font_size: 12\nbase:\n  font-size: 12\n', removeName('role', 'warning'), 'base:\n  font-size: 12\n'],
    ['takes out a setting in it that nobody knows', 'role:\n  warning:\n    font-color: FF0000\n    shine: 5\n  brand:\n    font-size: 12\n', removeName('role', 'warning'), 'role:\n  brand:\n    font-size: 12\n'],
    ['takes out both the icon and the label', 'admonition:\n  icon:\n    brand:\n      stroke-color: FF0000\n  label:\n    font-color: 333333\n    brand:\n      font-color: FF0000\n', removeName('admonition', 'brand'), 'admonition:\n  label:\n    font-color: 333333\n'],
    ['takes out one with nothing in it', 'role:\n  warning:\n  brand:\n    font-size: 12\n', removeName('role', 'warning'), 'role:\n  brand:\n    font-size: 12\n'],
    ['takes out a block that comes twice', 'role:\n  warning:\n    font-size: 10\nrole:\n  warning:\n    font-size: 12\nbase:\n  font-size: 12\n', removeName('role', 'warning'), 'base:\n  font-size: 12\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it('is refused while something calculates with it, unless a parent has the value as well', () => {
    const text = 'extends: ./p.yml\nrole:\n  warning:\n    font-color: FF0000\nlink:\n  font-color: $role-warning-font-color\n';
    expect(change(text, removeName('role', 'warning'), { 'p.yml': 'extends: default\n' })).toEqual({ reason: 'used', lines: [6] });
    expect(change(text, removeName('role', 'warning'), { 'p.yml': 'role:\n  warning:\n    font-color: 00FF00\n' })).toBe('extends: ./p.yml\nlink:\n  font-color: $role-warning-font-color\n');
  });
});

describe('giving a role or a kind of admonition another name', () => {
  it.each<Case>([
    ['changes the name and nothing else', 'role:\n  warning: # ours\n    font-color: FF0000\n', rename('role', 'warning', 'alert'), 'role:\n  alert: # ours\n    font-color: FF0000\n'],
    ['keeps the quotes', 'role:\n  "warning":\n    font-color: FF0000\n', rename('role', 'warning', 'alert'), 'role:\n  "alert":\n    font-color: FF0000\n'],
    ['quotes a name that would mean something else', 'role:\n  warning:\n    font-color: FF0000\n', rename('role', 'warning', 'no'), "role:\n  'no':\n    font-color: FF0000\n"],
    ['adds no quotes to a name that has some', 'role:\n  "big":\n    font-color: FF0000\n', rename('role', 'big', 'yes'), 'role:\n  "yes":\n    font-color: FF0000\n'],
    ['adds none to a name that needed them before', "role:\n  'no':\n    font-color: FF0000\n", rename('role', 'no', 'yes'), "role:\n  'yes':\n    font-color: FF0000\n"],
    ['changes capitals only', 'role:\n  Warning:\n    font-color: FF0000\n', rename('role', 'Warning', 'warning'), 'role:\n  warning:\n    font-color: FF0000\n'],
    ['corrects a name that the PDF ignores', 'role:\n  my_role:\n    font-color: FF0000\n', rename('role', 'my_role', 'my-role'), 'role:\n  my-role:\n    font-color: FF0000\n'],
    [
      'finds every form, and what calculates with it',
      'role:\n  warning:\n    font-color: FF0000\n    border-width: 1\nrole_warning_font_size: 12\nlink:\n  font-color: $role-warning-font-color\nkbd:\n  font-size: $role_warning_font_size * 2 + $role_warning_font_size\n',
      rename('role', 'warning', 'alert'),
      'role:\n  alert:\n    font-color: FF0000\n    border-width: 1\nrole_alert_font_size: 12\nlink:\n  font-color: $role-alert-font-color\nkbd:\n  font-size: $role_alert_font_size * 2 + $role_alert_font_size\n',
    ],
    ['changes the name of an icon and of its label', 'admonition:\n  icon:\n    brand:\n      stroke-color: FF0000\n  label:\n    brand:\n      font-color: FF0000\n', rename('admonition', 'brand', 'house'), 'admonition:\n  icon:\n    house:\n      stroke-color: FF0000\n  label:\n    house:\n      font-color: FF0000\n'],
    ['changes it between braces', 'role: { warning: { font-color: FF0000 }, brand: { font-size: 12 } }\n', rename('role', 'warning', 'alert'), 'role: { alert: { font-color: FF0000 }, brand: { font-size: 12 } }\n'],
    ['changes both blocks when one comes again', 'role:\n  warning:\n    font-size: 10\nrole:\n  warning:\n    font-size: 12\n', rename('role', 'warning', 'alert'), 'role:\n  alert:\n    font-size: 10\nrole:\n  alert:\n    font-size: 12\n'],
    ['does nothing for the same name', 'role:\n  warning:\n    font-size: 10\n', rename('role', 'warning', 'warning'), 'role:\n  warning:\n    font-size: 10\n'],
  ])('%s', (_label, before, edit, after) => {
    expect(change(before, edit)).toBe(after);
  });

  it.each([
    ['one that this theme has', 'brand', 'in-theme'],
    ['one with other capitals', 'BRAND', 'in-theme'],
    ['one of a parent', 'lead', 'in-parent'],
    ['one that the PDF cannot use', 'my_role', 'underscore'],
    ['one that is no name', 'a b', 'characters'],
  ])('refuses %s', (_label, to, problem) => {
    expect(change('extends: default\nrole:\n  warning:\n    font-size: 10\n  brand:\n    font-size: 12\n', rename('role', 'warning', to))).toEqual({ reason: 'name', problem });
  });

  it('refuses a usual kind of admonition as a name for another one', () => {
    expect(change('admonition:\n  label:\n    brand:\n      font-color: FF0000\n', rename('admonition', 'brand', 'tip'))).toEqual({ reason: 'name', problem: 'in-parent' });
  });

  it.each([
    ['a name that a calculation cannot refer to', 'role:\n  warning:\n    font-color: FF0000\nlink:\n  font-color: $role-warning-font-color\n', 'my-role', { reason: 'used', lines: [5] }],
    ['a name that a place in one line cannot have', 'role_warning_font_color: FF0000\n', 'my-role', { reason: 'other-changes' }],
    ['a place that others share', 'x: &x\n  font-color: FF0000\nrole:\n  warning: *x\n', 'alert', { reason: 'shared', line: expect.any(Number) }],
    ['a name written with a code for a letter', 'role:\n  "w\\u0061rning":\n    font-size: 10\n', 'alert', { reason: 'other-changes' }],
    ['one that is not there', 'role:\n  brand:\n    font-size: 10\n', 'alert', { reason: 'unknown-setting' }],
  ])('refuses %s', (_label, text, to, reason) => {
    expect(change(text, rename('role', 'warning', to))).toEqual(reason);
  });
});

describe('a file that begins with a byte order mark', () => {
  const MARK = '\uFEFF';

  it.each<Case>([
    ['adds a block below', 'extends: default\n', set('heading.h2-font-size', 20), 'extends: default\nheading:\n  h2-font-size: 20\n'],
    ['adds to the first block', 'base:\n  font-size: 12\n', set('base.font-color', '1A4E8A'), 'base:\n  font-size: 12\n  font-color: 1A4E8A\n'],
    ['adds the parent above', 'base:\n  font-size: 12\n', setParents('base'), 'extends: base\nbase:\n  font-size: 12\n'],
    ['takes the first setting out', 'base:\n  font-size: 12\n', reset('base.font-size'), ''],
    ['adds above what is calculated from it, and above its comment', '# ours\nlink:\n  font-size: $base_font_size\n', set('base.font-size', 14), 'base:\n  font-size: 14\n# ours\nlink:\n  font-size: $base_font_size\n'],
  ])('%s, and keeps the mark first', (_label, before, edit, after) => {
    expect(change(MARK + before, edit)).toBe(MARK + after);
  });
});

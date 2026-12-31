import { writeEmphasis } from '@/workers/shims/markdown-emphasis';

describe('writeEmphasis', () => {
  it.each([
    'no marks',
    String.raw`already \*args, \_kwargs`,
    '`f(*args, **kwargs)`',
    '<a href="https://x.test/*a*?_b_">site</a>',
    '- one\n- two',
    '* one\n  * nested',
  ])('leaves %s as it is', (text) => {
    expect(writeEmphasis(text)).toBe(text);
  });

  it.each([
    ['*it* and **bold** z', '<i>it</i> and <b>bold</b> z'],
    ['_it_ and __bold__ z', '<i>it</i> and <b>bold</b> z'],
    ['***both***', '<i><b>both</b></i>'],
    ['**a *b* c**', '<b>a <i>b</i> c</b>'],
    ['**a _b_ c**', '<b>a <i>b</i> c</b>'],
    ['x*y*z', 'x<i>y</i>z'],
    ['x***y***z', 'x<i><b>y</b></i>z'],
    ['*a _b*', String.raw`<i>a \_b</i>`],
    ['foo **b**bar', 'foo <b>b</b>bar'],
    ['("**quoted**")', '("<b>quoted</b>")'],
    ['*a, *b c*', String.raw`\*a, <i>b c</i>`],
    ['**bold* x', String.raw`\*<i>bold</i> x`],
    ['*bold** x', String.raw`<i>bold</i>\* x`],
    ['*a **b*', String.raw`\*a \*<i>b</i>`],
    ['**a** *b', String.raw`<b>a</b> \*b`],
    ['* *a* b\n* c', '* <i>a</i> b\n* c'],
    ['**one\ntwo** three', '<b>one\ntwo</b> three'],
    ['`*` *a*', '`*` <i>a</i>'],
    ['[a *b*](https://x.test/*c*) *d*', '[a <i>b</i>](https://x.test/*c*) <i>d</i>'],
    ['*a [b* c](x)', String.raw`\*a [b\* c](x)`],
    ['*a [b](x) c*', '<i>a [b](x) c</i>'],
  ])('writes the emphasis of %s as tags', (text, expected) => {
    expect(writeEmphasis(text)).toBe(expected);
  });

  it.each([
    ['f(*args, **kwargs)', String.raw`f(\*args, \*\*kwargs)`],
    ['f(int *p, int *q) int', String.raw`f(int \*p, int \*q) int`],
    ['f(*a,*b)', String.raw`f(\*a,\*b)`],
    ['List<int *p, int *q>', String.raw`List<int \*p, int \*q>`],
    ['a * b * c', String.raw`a \* b \* c`],
    ['1..*', String.raw`1..\*`],
    ['int *p, x**2', String.raw`int \*p, x\*\*2`],
    ['-_user_id int', String.raw`-\_user\_id int`],
    ['f(_a,_b)', String.raw`f(\_a,\_b)`],
    ['a__b__c', String.raw`a\_\_b\_\_c`],
    ['😀*a', String.raw`😀\*a`],
  ])('keeps the marks of %s', (text, expected) => {
    expect(writeEmphasis(text)).toBe(expected);
  });

  it.each(['<br>', '<br/>', '\n', '\r\n'])('reads emphasis over a line that ends with %j', (end) => {
    expect(writeEmphasis(`a **b${end}c** d${end}**(e)**`)).toBe('a <b>b\nc</b> d\n<b>(e)</b>');
  });

  it.each(['\n\n', '\n \n', '\n* ', '<br>- '])('ends emphasis where %j begins something new', (end) => {
    expect(writeEmphasis(`*a${end}b*`)).toBe(String.raw`\*a` + end.replace('<br>', '\n') + String.raw`b\*`);
  });

  it.each([
    ['- 5 V', String.raw`\- 5 V`],
    ['* 2', String.raw`\* 2`],
    ['- _a: *b*', String.raw`\- \_a: <i>b</i>`],
  ])('keeps the mark before the single line %s', (text, expected) => {
    expect(writeEmphasis(text)).toBe(expected);
  });
});

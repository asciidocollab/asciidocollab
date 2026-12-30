import { writeEmphasis } from '@/workers/shims/markdown-emphasis';

describe('writeEmphasis', () => {
  it.each([
    'no marks',
    String.raw`already \*args, \_kwargs`,
    '`f(*args, **kwargs)`',
    '<a href="https://x.test/*a*?_b_">site</a>',
    '- one',
    '* one',
    '  * nested',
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
    ['foo **b**bar', 'foo <b>b</b>bar'],
    ['("**quoted**")', '("<b>quoted</b>")'],
    ['*a, *b c*', String.raw`\*a, <i>b c</i>`],
    ['**bold* x', String.raw`\*<i>bold</i> x`],
    ['*bold** x', String.raw`<i>bold</i>\* x`],
    ['*a **b*', String.raw`\*a \*<i>b</i>`],
    ['**a** *b', String.raw`<b>a</b> \*b`],
    ['* *a* b', '* <i>a</i> b'],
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

  it.each(['<br>', '<br/>', '\n', '\r\n', String.raw`\n`])('reads each line on its own when they are separated by %j', (end) => {
    expect(writeEmphasis(`f(*a, *b)${end}x* **(bold)** y*${end}* item`)).toBe(
      String.raw`f(\*a, \*b)` + end + String.raw`x\* <b>(bold)</b> y\*` + end + '* item',
    );
  });
});

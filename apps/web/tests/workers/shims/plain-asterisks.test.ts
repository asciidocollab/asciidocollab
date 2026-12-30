import { escapePlainAsterisks } from '@/workers/shims/plain-asterisks';

describe('escapePlainAsterisks', () => {
  it.each([
    'no asterisks',
    '*it* and **bold** z',
    '***both***',
    '**a *b* c**',
    'x*y*z',
    'foo **b**bar',
    '("**quoted**")',
    String.raw`already \*args, \*kwargs`,
  ])('leaves %s as it is', (text) => {
    expect(escapePlainAsterisks(text)).toBe(text);
  });

  it.each([
    ['f(*args, **kwargs)', String.raw`f(\*args, \*\*kwargs)`],
    ['f(int *p, int *q) int', String.raw`f(int \*p, int \*q) int`],
    ['f(*a,*b)', String.raw`f(\*a,\*b)`],
    ['a * b * c', String.raw`a \* b \* c`],
    ['1..*', String.raw`1..\*`],
    ['*a, *b c*', String.raw`\*a, *b c*`],
    ['**bold* x', String.raw`\**bold* x`],
    ['*bold** x', String.raw`*bold*\* x`],
    ['int *p, x**2', String.raw`int \*p, x\*\*2`],
    ['*a **b*', String.raw`\*a \**b*`],
    ['**a** *b', String.raw`**a** \*b`],
  ])('escapes what CommonMark reads as text in %s', (text, expected) => {
    expect(escapePlainAsterisks(text)).toBe(expected);
  });
});

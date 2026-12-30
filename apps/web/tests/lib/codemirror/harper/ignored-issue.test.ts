import {
  describeIssue,
  indexIgnoredIssues,
  isIgnored,
  type IgnoredIssue,
} from '@/lib/codemirror/harper/ignored-issue';

const RULES: ReadonlySet<string> = new Set(['SpellCheck', 'Spaces', 'LongSentences']);

/** Describes the first place `words` occur in `passage`. */
function describeWords(passage: string, words: string, rule = 'SpellCheck'): IgnoredIssue {
  const start = passage.indexOf(words);
  return describeIssue(passage, { rule, span: { start, end: start + words.length } });
}

describe('describeIssue', () => {
  it('keeps the flagged words and three words on each side', () => {
    expect(describeWords('We all know that this grammer is not very good.', 'grammer')).toEqual({
      rule: 'SpellCheck',
      text: 'grammer',
      before: 'know that this',
      after: 'is not very',
    });
  });

  it('keeps what there is at the edges of the passage', () => {
    expect(describeWords('Grammer rules', 'Grammer')).toMatchObject({ before: '', after: 'rules' });
    expect(describeWords('Good grammer', 'grammer')).toMatchObject({ before: 'Good', after: '' });
  });

  it('keeps a sign that touches the flagged words', () => {
    expect(describeWords('Our (grammer) here', 'grammer')).toMatchObject({ before: 'Our (', after: ') here' });
  });

  it('counts a run of white space as one space', () => {
    expect(describeWords('So  this\n grammer\tis  bad', 'grammer')).toEqual(
      describeWords('So this grammer is bad', 'grammer'),
    );
  });

  it('describes flagged white space as empty text', () => {
    expect(describeWords('one  two', '  ', 'Spaces')).toEqual({ rule: 'Spaces', text: '', before: 'one', after: 'two' });
  });

  it('keeps the end of long context nearest the issue, without splitting an emoji', () => {
    const long = `${'😀'.repeat(80)}`;
    const issue = describeWords(`a${long} grammer ${long}a`, 'grammer');
    expect(issue.before).toBe('😀'.repeat(50));
    expect(issue.after).toBe('😀'.repeat(50));
    const odd = describeWords(`${long}a grammer a${long}`, 'grammer');
    expect(odd.before).toBe(`${'😀'.repeat(49)}a`);
    expect(odd.after).toBe(`a${'😀'.repeat(49)}`);
  });

  it('shortens a very long passage but still tells an edit in its middle', () => {
    const sentence = 'word '.repeat(600).trim();
    const edited = `${sentence.slice(0, 1500)}W${sentence.slice(1501)}`;
    const one = describeIssue(sentence, { rule: 'LongSentences', span: { start: 0, end: sentence.length } });
    const other = describeIssue(edited, { rule: 'LongSentences', span: { start: 0, end: edited.length } });
    expect(one.text.length).toBeLessThanOrEqual(2000);
    expect(one.text).not.toBe(other.text);
  });

  it('keeps text of exactly the limit whole', () => {
    const word = 'x'.repeat(2000);
    expect(describeWords(word, word).text).toBe(word);
  });

  it('replaces characters that cannot be saved', () => {
    expect(describeWords('a\u0000b grammer \uD800', 'grammer')).toMatchObject({ before: 'a\uFFFDb', after: '\uFFFD' });
  });
});

describe('isIgnored', () => {
  const issue = describeWords('Fix this grammer now', 'grammer');

  it('matches the same rule, words and context', () => {
    expect(isIgnored(issue, [{ ...issue }], RULES)).toBe(true);
  });

  it.each(['text', 'before', 'after'] as const)('does not match when the %s differs', (field) => {
    expect(isIgnored(issue, [{ ...issue, [field]: 'other' }], RULES)).toBe(false);
  });

  it('does not match another rule the checker still has', () => {
    expect(isIgnored(issue, [{ ...issue, rule: 'Spaces' }], RULES)).toBe(false);
  });

  it('matches any rule once the ignored one is gone from the checker', () => {
    expect(isIgnored(issue, [{ ...issue, rule: 'RetiredRule' }], RULES)).toBe(true);
  });

  it('matches nothing without records', () => {
    expect(isIgnored(issue, [], RULES)).toBe(false);
  });
});

/** How often each issue's words stand in the passage. */
function placesIn(passage: string, ...ignored: IgnoredIssue[]): [string, number][] {
  return indexIgnoredIssues(ignored)(passage).map(({ issue, places }) => [issue.text, places]);
}

describe('indexIgnoredIssues', () => {
  it.each([
    ['The  grammer\n(here) is not bad', [['grammer', 1]]],
    ['The grammer (here) is good. The grammer (here) is bad.', [['grammer', 2]]],
    ['This grammer (here) is not bad', []],
    ['The grammer (there) is not bad', []],
  ])('finds and counts the saved words in "%s"', (passage, expected) => {
    expect(placesIn(passage, describeWords('The grammer (here) is', 'grammer'))).toEqual(expected);
  });

  it('finds several issues, also those with few characters', () => {
    const short = describeWords('an', 'an');
    const long = describeWords('This is an use', 'is an');
    expect(placesIn('This is an use', short, long)).toEqual(expect.arrayContaining([['an', 1], ['is an', 1]]));
  });

  it('counts a short issue at the end of a passage once, whatever else was ignored', () => {
    const short = describeWords('A wrod', 'wrod');
    const other = describeWords('Something importent here', 'importent');
    expect(placesIn('Oh A wrod', short, other)).toEqual([['wrod', 1]]);
  });

  it('finds long flagged text that was shortened, also with an emoji on the cut', () => {
    const words = 'word '.repeat(600).trim();
    const emoji = `${'a'.repeat(899)}😀${' word'.repeat(300)}`;
    expect(placesIn(`We saw it. ${words} Then we left.`, describeWords(`We saw it. ${words}`, words))).toHaveLength(1);
    expect(placesIn(emoji, describeWords(emoji, emoji))).toHaveLength(1);
  });

  it.each([
    ['She dont know.', []],
    ['She-he dont know.', []],
    ['He says he dont knowingly lie.', []],
    ['Now he dont know, but she dont know either.', [['dont', 1]]],
  ])('does not count the saved words within longer ones, as in "%s"', (passage, expected) => {
    expect(placesIn(passage, describeWords('he dont know', 'dont'))).toEqual(expected);
  });

  it('counts a sign with text right against it', () => {
    expect(placesIn('We agree ,and leave', describeWords('We agree ,', ','))).toEqual([[',', 1]]);
    expect(placesIn('Yes( we agree', describeWords('( we agree', '('))).toEqual([['(', 1]]);
  });

  it('finds words around an issue that were cut because they are long', () => {
    const passage = `x${'y'.repeat(150)} grammer ${'z'.repeat(150)}`;
    expect(placesIn(passage, describeWords(passage, 'grammer'))).toEqual([['grammer', 1]]);
    const pairs = `x${'😀'.repeat(80)}y grammer y${'😀'.repeat(80)}`;
    expect(placesIn(pairs, describeWords(pairs, 'grammer'))).toEqual([['grammer', 1]]);
  });

  it('finds nothing for an issue without any words', () => {
    expect(placesIn('Some text', { rule: 'Spaces', text: '', before: '', after: '' })).toEqual([]);
  });
});

describe('an ignored issue whose passage grew', () => {
  const record = describeWords('The grammer is bad', 'grammer');

  it.each([
    ['Read this. The grammer is bad', true],
    ['The grammer is bad. Read on.', true],
    ['Read this. The grammer is bad. Read on.', true],
    ['Bathe grammer is bad', false],
    ['The grammer is badly put', false],
    ['The grammer was bad', false],
  ])('matches in "%s": %s', (passage, expected) => {
    const issue = describeWords(passage, 'grammer');
    expect(isIgnored(issue, [record], RULES)).toBe(expected);
    expect(isIgnored(issue, [{ ...record, exactOnly: true }], RULES)).toBe(false);
  });

  it('may gain words after it when it began its passage, but not before it', () => {
    const first = describeWords('Grammer rules', 'Grammer');
    expect(isIgnored(describeWords('Grammer rules here', 'Grammer'), [first], RULES)).toBe(true);
    expect(isIgnored(describeWords('Some Grammer rules', 'Grammer'), [first], RULES)).toBe(false);
  });
});

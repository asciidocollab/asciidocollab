import { read } from './reading';

describe('the part of a page above its first section', () => {
  it.each([
    ['= T\n\ntext\n\n== One', true], ['text\n\n== One', false], ['= T\n\n== One\n\ntext', false], ['= T\n\ntext', false], ['= T\n\ntext\n\n[discrete]\n== One', false],
    ['= T\n\n.Title\n\n== One', false], ['= T\n\n:a: b\n\n// c\n\n== One', false], ['= T\n\n[comment]\nfoo\n\n== One', false], ['= T\n\n////\nx\n////\n\n== One', false],
    ['= T\n\ntoc::[]\n\n== One', true], ['= T\n\n{empty}\n\n== One', true], ['= T\n\n|===\n|===\n\n== One', true], ['= T\n\n<<<\n\n== One', true], ['= T\n\n[abstract]\ntext\n\n== One', true],
    ['= T\n\nimage::{nope}[]\n\n== One', true], ['= T\n:attribute-missing: drop-line\n\nimage::{nope}[]\n\n== One', false],
    ['= T\n:doctype: book\n\ntext\n\n= Part\n\n== One', true], ['= T\n:doctype: book\n\ntext\n\n== One', true], ['= T\n:doctype: book\n\ntext', true], ['= T\n:doctype: book\n\n[partintro]\ntext\n\n== One', true],
    [':doctype: book\n\ntext\n\n== One', true], [':doctype: book\n\n[abstract]\ntext\n\n== One', false],
    ['= cmd(1)\n:doctype: manpage\n\n== NAME\n\ncmd - does\n\n== One', false],
  ])('is there or not in %j', (text, expected) => {
    expect(read(text).hasPreamble).toBe(expected);
  });

  it('can be that of a cell with a title of its own', () => {
    expect(read('|===\na|= T\n\ntext\n\n== One\n|===').hasPreamble).toBe(true);
    expect(read('|===\na|text\n\n== One\n|===').hasPreamble).toBe(false);
  });
});

describe('a macro for the table of contents', () => {
  it.each([
    ['toc::[]', true], ['[#my]\ntoc::[]', false], ['----\ntoc::[]\n----', false], ['|===\na|\ntoc::[]\n|===', false], ['* a\n+\ntoc::[]', true], ['[comment]\n--\ntoc::[]\n--', false], ['ifdef::x[]\ntoc::[]\nendif::[]', false],
  ])('is noted or not in %j', (text, expected) => {
    expect(read(`= T\n:toc: macro\n\n${text}\n\n== One`).hasContents).toBe(expected);
  });

  it('is not needed in a cell with a title of its own, which has the table where it has a section', () => {
    expect(read('|===\na|= C\n:toc:\n\ntext\n\n== One\n|===').hasContents).toBe(true);
    expect(read('|===\na|= C\n:toc:\n\ntext\n|===').hasContents).toBe(false);
  });
});

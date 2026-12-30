import { withoutIconLines } from '@/workers/shims/mermaid-source';

describe('withoutIconLines', () => {
  it.each([
    ['a mind map', 'mindmap\n  root((Root))\n    A\n    ::icon(fa fa-book)\n    B', 'mindmap\n  root((Root))\n    A\n\n    B'],
    ['a kanban board', 'kanban\n  todo[Todo]\n    ::icon(mdi mdi-check)', 'kanban\n  todo[Todo]\n'],
    ['a mind map below its settings', '---\ntitle: T\n---\nmindmap\n  A\n  ::icon(fa fa-book)', '---\ntitle: T\n---\nmindmap\n  A\n'],
    ['a line with a comment', 'mindmap\n  A\n  ::icon(fa fa-book) %% later', 'mindmap\n  A\n'],
    ['Windows line endings', 'mindmap\r\n  A\r\n  ::icon(fa fa-book)\r\n  B', 'mindmap\r\n  A\r\n\r\n  B'],
  ])('empties the icon lines of %s, so that every other line keeps its number', (_name, source, expected) => {
    expect(withoutIconLines(source)).toBe(expected);
  });

  it.each([
    ['another kind of diagram', 'flowchart LR\n  A["\n  ::icon(fa fa-book)\n  "]'],
    ['a mind map label that names an icon', 'mindmap\n  A["::icon(fa fa-book)"]'],
    ['a mind map without icons', 'mindmap\n  A\n  B'],
  ])('leaves %s alone', (_name, source) => {
    expect(withoutIconLines(source)).toBe(source);
  });
});

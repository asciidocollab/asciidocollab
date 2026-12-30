import * as Y from 'yjs';
import { tokenOfLiveText } from '../src/text-token';

describe('the token of a live text', () => {
  it('counts one for each change, and looks neither at the text nor at what was changed', () => {
    const document = new Y.Doc();
    const text = document.getText('codemirror');
    text.insert(0, 'one');
    const [id, count] = tokenOfLiveText(document).split('.');
    const looked = jest.fn();
    for (const name of ['toString', 'toJSON', 'toDelta', 'length']) {
      Object.defineProperty(text, name, { get: looked });
    }
    const delta = jest.spyOn(Y.YTextEvent.prototype, 'delta', 'get');
    const changes = jest.spyOn(Y.YTextEvent.prototype, 'changes', 'get');
    try {
      for (let key = 1; key <= 20; key += 1) {
        text.insert(0, 'x');
        expect(tokenOfLiveText(document)).toBe(`${id}.${Number(count) + key}`);
      }
      for (const look of [looked, delta, changes]) expect(look).not.toHaveBeenCalled();
    } finally {
      delta.mockRestore();
      changes.mockRestore();
    }
  });

  it('stays the same when something else in the document changes', () => {
    const document = new Y.Doc();
    const token = tokenOfLiveText(document);
    document.getMap('file').set('sha256', 'x');
    expect(tokenOfLiveText(document)).toBe(token);
  });

  it('is another one for another document with the same text', () => {
    expect(tokenOfLiveText(new Y.Doc())).not.toBe(tokenOfLiveText(new Y.Doc()));
  });
});

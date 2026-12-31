import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { COLLAB_YTEXT_KEY, collabExtensions } from '@/components/editor/editor-collab-extensions';
import type { SymbolUsage } from '@/lib/api/projects';
import { collabUndoManager } from '@/lib/codemirror/collab-undo-manager';
import { documentReadingField, isReadThrough, projectIndexFacet, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import { applyRequestEffect, dismissRequestEffect } from '@/lib/codemirror/rename-suggestion/rename-suggestion-effects';
import { renameSuggestion, suggestionField } from '@/lib/codemirror/rename-suggestion/rename-suggestion-state';
import { projectOf } from '../helpers/project-of';

jest.mock('@/lib/avatar-svg', () => ({ buildAvatarSvg: () => '<svg></svg>' }));

const SETTLE_MS = 1000;
/** So much text that it is read in several steps. */
const MUCH = 'Text.\n\n'.repeat(5000);

describe('a rename suggestion for a title whose id is found later, or changed elsewhere', () => {
  let now = 0;
  let step = 0;
  const views: EditorView[] = [];

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] });
    now = 0;
    step = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => (now += step));
  });
  afterEach(() => {
    for (const view of views.splice(0)) view.destroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** From now on a piece of work has time for one step, or for all. */
  const haveTime = (hasTime: boolean): void => {
    step = hasTime ? 0 : 100;
  };

  /** Opens a chapter below another one. Each title of `linked` has a link in a third file, and each of `named` is one as well. */
  const open = (text: string, linked: readonly string[], named: readonly string[] = []) => {
    const indexOf = (first: string) => projectOf({ 'book.adoc': 'include::first.adoc[]\n\ninclude::open.adoc[]\n', 'first.adoc': first, 'open.adoc': text }, { open: 'open.adoc' });
    let index = indexOf('== Start\n');
    const findSymbolUsages = jest.fn(async (_project: string, name: string): Promise<SymbolUsage[]> =>
      [
        ...(named.includes(name) ? [{ fileNodeId: 'first', path: 'first.adoc', kind: 'definition', definitionKind: 'section' as const, range: { from: 0, to: 8 } }] : []),
        ...(linked.includes(name) ? [{ fileNodeId: 'other', path: 'other.adoc', kind: 'xref', range: { from: 5, to: 15 } }] : []),
      ]);
    const renameSymbol = jest.fn(async () => ({ rewrittenFiles: 1, updatedReferences: 1, warnings: [] }));
    const suggestions = renameSuggestion({ getProjectId: () => 'project', getFileNodeId: () => 'open', findSymbolUsages: async (project, name) => ({ usages: await findSymbolUsages(project, name), isComplete: true }), renameSymbol, settleMs: SETTLE_MS });
    const shared = new Y.Doc();
    const sharedText = shared.getText(COLLAB_YTEXT_KEY);
    sharedText.insert(0, text);
    const extensions = [projectIndexFacet.of(() => index), documentReadingField, collabExtensions(shared, new Awareness(shared), 'document'), suggestions];
    const view = new EditorView({ state: EditorState.create({ doc: text, extensions }), parent: document.body });
    views.push(view);
    const placeOf = (written: string): number => view.state.doc.toString().indexOf(written);
    return {
      view,
      findSymbolUsages,
      renameSymbol,
      /** Types at the end of the line with the cursor. */
      type: (insert: string): void => {
        const { to } = view.state.doc.lineAt(view.state.selection.main.head);
        view.dispatch({ changes: { from: to, insert }, selection: { anchor: to + insert.length } });
      },
      /** Puts the cursor behind some text. */
      goTo: (written: string): void => view.dispatch({ selection: { anchor: placeOf(written) + written.length } }),
      /** Writes something else in place of some text, and leaves the cursor there. */
      write: (written: string, insert: string): void => {
        const from = placeOf(written);
        view.dispatch({ changes: { from, to: from + written.length, insert }, selection: { anchor: from + insert.length } });
      },
      /** A colleague does so. */
      colleagueWrites: (written: string, insert: string): void => {
        const from = placeOf(written);
        shared.transact(() => {
          sharedText.delete(from, written.length);
          sharedText.insert(from, insert);
        }, 'colleague');
      },
      undo: () => view.state.facet(collabUndoManager)?.undo(),
      /** A colleague gives the chapter above another title. */
      retitleFirst: (first: string): void => {
        index = indexOf(first);
        view.dispatch({ effects: refreshDocumentReadingEffect.of(null) });
      },
      offer: () => {
        const shown = view.state.field(suggestionField);
        return shown && { ...shown.candidate, status: shown.status, revalidating: shown.revalidating };
      },
      /** Lets all work end, and the time pass after which an offer is made. */
      settle: () => jest.advanceTimersByTimeAsync(3 * SETTLE_MS),
    };
  };

  describe('while a long text is still being read', () => {
    const TEXT = `== Overview\n\n${MUCH}`;

    test('is made for the name the title turns out to have', async () => {
      const { view, type, offer, settle, findSymbolUsages } = open(TEXT, ['_overview']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' ne');
      haveTime(false);
      type('w');
      expect(isReadThrough(view.state)).toBe(false);
      await settle();
      expect(isReadThrough(view.state)).toBe(true);
      expect(offer()).toMatchObject({ oldName: '_overview', newName: '_overview_new', status: 'visible', revalidating: false });
      expect(findSymbolUsages.mock.calls.map(([, name]) => name)).toEqual(['_overview', '_overview_new']);
    });

    test('is made when the cursor is back in the title before what was changed above has reached it', async () => {
      const { view, write, goTo, offer, settle } = open(`:idprefix: _\n\n${MUCH}== Overview\n`, ['_overview']);
      await settle();
      goTo('== Over');
      haveTime(false);
      write(':idprefix: _', ':idprefix: p_');
      goTo('== Over');
      expect(isReadThrough(view.state)).toBe(false);
      await settle();
      expect(offer()).toMatchObject({ oldName: '_overview', newName: 'p_overview', status: 'visible' });
    });

    test('is made at once for an anchor, whose name is in the text', async () => {
      const { view, offer, settle } = open(`[[old]]\nText.\n\n${MUCH}`, ['old']);
      view.dispatch({ selection: { anchor: 4 } });
      haveTime(false);
      view.dispatch({ changes: { from: 2, to: 5, insert: 'new' }, selection: { anchor: 4 } });
      expect(isReadThrough(view.state)).toBe(false);
      await settle();
      expect(offer()).toMatchObject({ kind: 'anchor', oldName: 'old', newName: 'new', status: 'visible' });
    });

    test('follows the title when more is typed below an offer', async () => {
      const { view, type, offer, settle } = open(TEXT, ['_overview']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' new');
      await settle();
      expect(offer()).toMatchObject({ newName: '_overview_new' });
      haveTime(false);
      type('er');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_overview', newName: '_overview_newer', revalidating: false });
    });

    test.each([
      ['is carried out once the title is known to have that name', '!', [expect.objectContaining({ oldName: '_overview', newName: '_overview_new' })], '_overview_new'],
      ['is not carried out when the title has another name by then', 'er', [], '_overview_newer'],
    ])('and is accepted meanwhile, it %s', async (_what, typed, requests, newName) => {
      const { view, type, offer, settle, renameSymbol } = open(TEXT, ['_overview']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' new');
      await settle();
      haveTime(false);
      type(typed);
      view.dispatch({ effects: applyRequestEffect.of(null) });
      await Promise.resolve();
      expect(renameSymbol).not.toHaveBeenCalled();
      await settle();
      expect(renameSymbol.mock.calls.map(([, input]: unknown[]) => input)).toEqual(requests);
      expect(offer()).toMatchObject({ newName });
    });

    test('is not carried out when it was dismissed after it was accepted', async () => {
      const { view, type, offer, settle, renameSymbol } = open(TEXT, ['_overview']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' new');
      await settle();
      haveTime(false);
      type('!');
      view.dispatch({ effects: applyRequestEffect.of(null) });
      await Promise.resolve();
      view.dispatch({ effects: dismissRequestEffect.of(null) });
      await settle();
      expect(renameSymbol).not.toHaveBeenCalled();
      expect(offer()).toBeNull();
    });
  });

  describe('when a colleague gives a title above the same text', () => {
    const TEXT = '== Intro\n\nText.\n';

    test('is not made, as nobody typed here', async () => {
      const { view, retitleFirst, offer, settle, findSymbolUsages } = open(TEXT, ['_intro']);
      view.dispatch({ selection: { anchor: 5 } });
      retitleFirst('== Intro\n');
      view.dispatch({ selection: { anchor: 6 } });
      await settle();
      expect(findSymbolUsages).not.toHaveBeenCalled();
      expect(offer()).toBeNull();
    });

    test('is not made when only something else was typed here', async () => {
      const { goTo, write, retitleFirst, offer, settle, findSymbolUsages } = open(TEXT, ['_intro']);
      goTo('== In');
      write('Text.', 'More text.');
      retitleFirst('== Intro\n');
      goTo('== In');
      await settle();
      expect(findSymbolUsages).not.toHaveBeenCalled();
      expect(offer()).toBeNull();
    });

    test('starts from the name the title has since then', async () => {
      const { view, type, retitleFirst, offer, settle } = open(TEXT, ['_intro', '_intro_2']);
      view.dispatch({ selection: { anchor: 5 } });
      retitleFirst('== Intro\n');
      type(' to it');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_intro_2', newName: '_intro_to_it' });
    });

    test('leads to the name the title has by now when it was typed before', async () => {
      const { view, type, retitleFirst, offer, settle } = open(TEXT, ['_intro']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' new');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_intro', newName: '_intro_new' });
      retitleFirst('== Intro new\n');
      expect(offer()).toMatchObject({ newName: '_intro_new_2', revalidating: true });
      await settle();
      expect(offer()).toMatchObject({ oldName: '_intro', newName: '_intro_new_2', revalidating: false });
    });

    test('is not made again after it was dismissed', async () => {
      const { view, type, retitleFirst, offer, settle } = open(TEXT, ['_intro']);
      view.dispatch({ selection: { anchor: 5 } });
      type(' new');
      await settle();
      view.dispatch({ effects: dismissRequestEffect.of(null) });
      await settle();
      retitleFirst('== Intro new\n');
      await settle();
      expect(offer()).toBeNull();
    });

    test('is confirmed anew when its line has moved before', async () => {
      const { view, type, retitleFirst, offer, settle } = open(`Start.\n\n${TEXT}`, ['_intro']);
      view.dispatch({ selection: { anchor: 13 } });
      type(' new');
      await settle();
      view.dispatch({ changes: { from: 0, insert: 'More.\n\n' } });
      retitleFirst('== Intro new\n');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_intro', newName: '_intro_new_2', revalidating: false });
    });
  });

  describe('when the name comes from elsewhere in the open file', () => {
    const TEXT = ':idprefix: _\n:idseparator: _\n\nStart.\n\n== My intro\n\nText.\n';
    const PENDING = { oldName: '_my_intro', status: 'visible', revalidating: false };

    test.each([
      [':idprefix: _', ':idprefix: p_', 'p_my_intro'],
      [':idseparator: _', ':idseparator: -', '_my-intro'],
    ])('is made on return to the title after %j was changed here', async (written, insert, newName) => {
      const { goTo, write, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      write(written, insert);
      await settle();
      expect(offer()).toBeNull();
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName });
    });

    test('is made for a change that is undone here', async () => {
      const { goTo, write, undo, offer, settle } = open(TEXT, ['p_my_intro']);
      write(':idprefix: _', ':idprefix: p_');
      goTo('== My');
      undo();
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ oldName: 'p_my_intro', newName: '_my_intro' });
    });

    test.each([
      ['the prefix', ':idprefix: _', ':idprefix: p_'],
      ['a title above', 'Start.', '== My intro'],
      ['the title itself', '== My intro', '== My introduction'],
    ])('is not made when a colleague changed %s', async (_what, written, insert) => {
      const { goTo, write, colleagueWrites, offer, settle, findSymbolUsages } = open(TEXT, ['_my_intro']);
      goTo('== My');
      colleagueWrites(written, insert);
      goTo('== My');
      await settle();
      // Nor when something was written here that is no reason for it.
      colleagueWrites(insert, written);
      goTo('== My');
      write('Text.', 'More text.');
      colleagueWrites(written, insert);
      goTo('== My');
      await settle();
      expect(offer()).toBeNull();
      expect(findSymbolUsages).not.toHaveBeenCalled();
    });

    test.each([
      ['has the name of both when the links still wait for it', [], { oldName: '_my_intro', newName: 'p_my_intro_2' }],
      ['is not made when the links lead to the title of the colleague by now', ['_my_intro'], null],
    ])('and both did something in between, it %s', async (_what, named, expected) => {
      const { goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro'], named);
      goTo('== My');
      write(':idprefix: _', ':idprefix: p_');
      colleagueWrites('Start.', '== My intro');
      goTo('p_\n:idseparator: _\n\n== My intro\n\n== My');
      await settle();
      expect(offer()).toEqual(expected && expect.objectContaining(expected));
    });

    test('is made when both did something and the text was changed in more places than can be followed', async () => {
      const { view, goTo, write, colleagueWrites, offer, settle } = open(`${TEXT}\n${'intro '.repeat(1500)}\n`, ['_my_intro']);
      goTo('== My');
      const places = [...view.state.doc.toString().matchAll(/intro/g)];
      view.dispatch({ changes: places.map(({ index }) => ({ from: index, to: index + 5, insert: 'start' })), selection: { anchor: view.state.doc.length } });
      colleagueWrites('Text.', 'Words.');
      write('Words.', 'More words.');
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: '_my_start' });
    });

    test('starts from what a colleague has changed when something is typed after that', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro', 'p_my_intro']);
      goTo('== My');
      write('Text.', 'More text.');
      colleagueWrites(':idprefix: _', ':idprefix: p_');
      write('== My intro', '== My end');
      await settle();
      expect(offer()).toMatchObject({ oldName: 'p_my_intro', newName: 'p_my_end' });
    });

    test('is taken back when the title gets the name again that a colleague gave it', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      colleagueWrites(':idprefix: _', ':idprefix: p_');
      write('== My intro', '== My end');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_my_intro', newName: 'p_my_end' });
      write('== My end', '== My intro');
      await settle();
      expect(offer()).toBeNull();
    });

    test('is made on return when the cursor left before', async () => {
      const { goTo, write, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      write('== My intro', '== My end');
      goTo('Text.');
      await settle();
      expect(offer()).toBeNull();
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: '_my_end' });
    });

    test('is made for an anchor that both have changed', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open('Start {set:x:y} [[old]] text.\n', ['old']);
      goTo('[[ol');
      write('[[old', '[[older');
      colleagueWrites('Start', 'The start');
      await settle();
      expect(offer()).toMatchObject({ kind: 'anchor', oldName: 'old', newName: 'older' });
    });

    test('is not made for an anchor that only a colleague has changed', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open('Start [[old]] text.\n', ['old']);
      goTo('[[ol');
      write('text', 'words');
      colleagueWrites('[[old', '[[older');
      goTo('[[ol');
      await settle();
      expect(offer()).toBeNull();
    });

    test('is made for a title that another one with the same text gave a number for a while', async () => {
      const { goTo, write, offer, settle } = open(TEXT, ['_my_intro']);
      write('Start.', '== My intro');
      goTo('== My intro\n\n== My');
      write('== My intro', 'Start.');
      write(':idprefix: _', ':idprefix: p_');
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ oldName: '_my_intro', newName: 'p_my_intro' });
    });

    test('is made for the last name when more is typed while it is found out who gave it', async () => {
      const { goTo, write, colleagueWrites, offer, settle, findSymbolUsages } = open(`${TEXT}\n${MUCH}`, ['_my_intro']);
      goTo('== My');
      write('Text.', 'More.');
      colleagueWrites('Start.', 'The start.');
      write('== My intro', '== My end');
      goTo('== My');
      haveTime(false);
      await jest.advanceTimersByTimeAsync(SETTLE_MS);
      haveTime(true);
      write('== My end', '== The end');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: '_the_end' });
      expect(findSymbolUsages.mock.calls.map(([, name]) => name)).toEqual(['_my_intro', '_the_end']);
    });

    test('goes on when both do something after it was made', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      write('== My intro', '== My end');
      await settle();
      write('Text.', 'More text.');
      colleagueWrites(':idprefix: _', ':idprefix: p_');
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: 'p_my_end' });
      write(':idseparator: _', ':idseparator: -');
      colleagueWrites(':idprefix: p_', ':idprefix: q_');
      goTo('== My');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: 'q_my-end' });
    });

    test('stays away once dismissed when both do something, but only the colleague gives another name', async () => {
      const { view, goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      write('== My intro', '== My end');
      await settle();
      view.dispatch({ effects: dismissRequestEffect.of(null) });
      await settle();
      write('Text.', 'More text.');
      colleagueWrites(':idprefix: _', ':idprefix: p_');
      goTo('== My');
      await settle();
      expect(offer()).toBeNull();
    });

    test('starts from the name before when the line is a title only by what was written here', async () => {
      const { goTo, write, colleagueWrites, offer, settle } = open(TEXT, ['_my_intro']);
      goTo('== My');
      write('Text.', 'More text.');
      colleagueWrites('== My intro', 'My end');
      write('My end', '== My end');
      await settle();
      expect(offer()).toMatchObject({ ...PENDING, newName: '_my_end' });
    });

    test('is not made for the first name when the title has it again', async () => {
      const { goTo, write, colleagueWrites, offer, settle, findSymbolUsages } = open(TEXT, ['_my_intro']);
      goTo('== My');
      colleagueWrites(':idprefix: _', ':idprefix: p_');
      write(':idprefix: p_', ':idprefix: _');
      goTo('== My');
      await settle();
      expect(findSymbolUsages.mock.calls.map(([, name]) => name)).toEqual(['p_my_intro']);
      expect(offer()).toBeNull();
    });

    test('takes a number for a part of the title where no other title is the reason for it', async () => {
      const { goTo, write, settle, findSymbolUsages } = open('== Part 2\n\nText.\n', []);
      goTo('== Part 2');
      write('Part 2', 'Part 3');
      await settle();
      expect(findSymbolUsages.mock.calls.map(([, name]) => name)).toEqual(['_part_2']);
    });

    test('asks for the name without its number as well where a title in another file is the reason for it', async () => {
      const { goTo, write, retitleFirst, settle, findSymbolUsages } = open('== Intro\n\nText.\n', []);
      retitleFirst('== Intro\n');
      goTo('== In');
      write('== Intro', '== End');
      await settle();
      expect(findSymbolUsages.mock.calls.map(([, name]) => name)).toEqual(['_intro_2', '_intro']);
    });

    test('is not looked for any more when the editor closes', async () => {
      const { view, goTo, write, colleagueWrites, settle, findSymbolUsages } = open(`${TEXT}\n${MUCH}`, ['_my_intro']);
      goTo('== My');
      write('Text.', 'More.');
      colleagueWrites('Start.', 'The start.');
      write('== My intro', '== My end');
      goTo('== My');
      haveTime(false);
      await jest.advanceTimersByTimeAsync(SETTLE_MS);
      views.splice(0);
      view.destroy();
      await settle();
      expect(findSymbolUsages).not.toHaveBeenCalled();
    });
  });
});

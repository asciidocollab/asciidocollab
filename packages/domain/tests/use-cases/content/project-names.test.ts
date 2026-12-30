import { DocumentReadings } from '@asciidocollab/asciidoc-core';
import { FindReferencesUseCase } from '../../../src/use-cases/content/find-references';
import { ProjectIds } from '../../../src/use-cases/content/project-ids';
import { applyEdits } from '../../../src/use-cases/content/rewrite-file';
import { RenameSymbolUseCase, type RenameSymbolInput } from '../../../src/use-cases/content/rename-symbol';
import { rewriteReferencesForPathChanges } from '../../../src/use-cases/file-tree/reference-rewrite';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemoryProjectRepository } from '../../ports/project/in-memory-project.repository';
import { InMemoryFileNodeRepository } from '../../ports/file-tree/in-memory-file-node.repository';
import { InMemoryDocumentRepository } from '../../ports/file-tree/in-memory-document.repository';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';
import { InMemoryCollaborativeContentEditor } from '../../ports/storage/in-memory-collaborative-content-editor';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { Project } from '../../../src/entities/project';
import { ProjectMember } from '../../../src/entities/project-member';
import { FileNode } from '../../../src/entities/file-node';
import { Document } from '../../../src/entities/document';
import { ProjectName } from '../../../src/value-objects/project/project-name';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { FileNodeId } from '../../../src/value-objects/ids/file-node-id';
import { DocumentId } from '../../../src/value-objects/ids/document-id';
import { ContentId } from '../../../src/value-objects/ids/content-id';
import { YjsStateId } from '../../../src/value-objects/ids/yjs-state-id';
import { Role } from '../../../src/value-objects/identity/role';
import { FileNodeType } from '../../../src/value-objects/files/file-node-type';
import { FilePath } from '../../../src/value-objects/files/file-path';
import { MimeType } from '../../../src/value-objects/files/mime-type';

const actorId = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const projectId = ProjectId.create('880e8400-e29b-41d4-a716-446655440004');
const rootId = FileNodeId.create('990e8400-e29b-41d4-a716-446655440005');

/** An id of its own for each file, document and state. */
const idOf = (group: number, index: number): string => `${group}0000000-e29b-41d4-a716-${String(index).padStart(12, '0')}`;

/** A project with these files, the first of which is the main one unless there is none. */
async function projectWith(files: Record<string, string>, { hasMain = true, opened = [] as string[], logger = { warn: jest.fn() } } = {}) {
  const members = new InMemoryProjectMemberRepository();
  const nodes = new InMemoryFileNodeRepository();
  const documents = new InMemoryDocumentRepository();
  const store = new InMemoryProjectFileStore();
  const editor = new InMemoryCollaborativeContentEditor();
  const projects = new InMemoryProjectRepository();
  await members.addMember(new ProjectMember(projectId, actorId, Role.create('editor'), new Date()));
  await nodes.save(new FileNode(rootId, projectId, null, 'Root', FileNodeType.create('folder'), FilePath.create('/')));
  const names = Object.keys(files);
  for (const [index, name] of names.entries()) {
    const id = FileNodeId.create(idOf(1, index));
    await nodes.save(new FileNode(id, projectId, rootId, name, FileNodeType.create('file'), FilePath.create(`/${name}`)));
    await store.write(projectId, FilePath.create(`/${name}`), Buffer.from(files[name]));
    if (!opened.includes(name)) continue;
    const state = YjsStateId.create(idOf(2, index));
    await documents.save(new Document(DocumentId.create(idOf(3, index)), id, ContentId.create(idOf(4, index)), state, MimeType.create('text/asciidoc')));
    editor.texts.set(state.value, files[name]);
  }
  await projects.save(new Project(projectId, ProjectName.create('Book'), 'About it', [], rootId, undefined, undefined, hasMain ? FileNodeId.create(idOf(1, 0)) : null));

  const text = async (name: string) => {
    const live = editor.texts.get(idOf(2, names.indexOf(name)));
    const stored = await store.read(projectId, FilePath.create(`/${name}`));
    return live ?? stored?.toString('utf8') ?? '';
  };
  return {
    editor,
    logger,
    text,
    fileId: (name: string) => idOf(1, names.indexOf(name)),
    rename: (oldName: string, newName: string, more: Partial<RenameSymbolInput> = {}) =>
      new RenameSymbolUseCase(members, nodes, store, new InMemoryAuditLogRepository(), logger, documents, editor, editor, projects)
        .execute(actorId, projectId, { symbolKind: 'anchor', oldName, newName, ...more }),
    usages: async (name: string) => {
      const found = await new FindReferencesUseCase(members, nodes, store, documents, editor, logger, projects).execute(actorId, projectId, name, 'anchor');
      return found.success ? found.value.map(({ path, kind, range }) => `${path} ${kind} ${files[path].slice(range.from, range.to)}`) : [];
    },
    move: async (from: string, to: string) => {
      const id = FileNodeId.create(idOf(1, names.indexOf(from)));
      await nodes.save(new FileNode(id, projectId, rootId, to.split('/').at(-1) ?? to, FileNodeType.create('file'), FilePath.create(`/${to}`)));
      await store.write(projectId, FilePath.create(`/${to}`), Buffer.from(files[from]));
      const deps = { fileNodeRepo: nodes, fileStore: store, documentRepo: documents, collaborativeContentEditor: editor, collaborativeContentReader: editor, projectRepo: projects, logger };
      return rewriteReferencesForPathChanges(deps, projectId, new Map([[from, to]]));
    },
  };
}

/** What a rename makes of one file. */
async function renamed(content: string, oldName: string, newName: string): Promise<string> {
  const project = await projectWith({ 'book.adoc': content });
  expect(await project.rename(oldName, newName)).toHaveProperty('success', true);
  return project.text('book.adoc');
}

/** A chapter with a title of its own, and two conditions. */
const chapterWithConditions = (index: number): string => `= Chapter ${index}\n\nifdef::x[]\n<<a>>\nendif::[]\n\nifdef::y[]\n[[a${index}]]\nText\nendif::[]\n`;

describe('the names of a project', () => {
  describe('in every place that Asciidoctor reads', () => {
    it.each([
      ['a link in the value of an attribute', '[[a]]\nText {see}\n\n:see: <<a>>\n\n{see}\n', '[[b]]\nText {see}\n\n:see: <<b>>\n\n{see}\n'],
      ['a link in a value of several lines', ':see: Look at \\\n  <<a>>\n\n[[a]]\n{see}\n', ':see: Look at \\\n  <<b>>\n\n[[b]]\n{see}\n'],
      ['a link in a set entry within a line', '[[a]]\nText {set:see:<<a>>} {see}\n', '[[b]]\nText {set:see:<<b>>} {see}\n'],
      ['a link in a passthrough that reads markup', '[[a]]\nText pass:n[<<a>>] pass:m[xref:a[\\]]\n', '[[b]]\nText pass:n[<<b>>] pass:m[xref:b[\\]]\n'],
      ['a link in a formula that reads markup', '[[a]]\nText stem:n[<<a>>]\n', '[[b]]\nText stem:n[<<b>>]\n'],
      ['a link in a line that is dropped', ':attribute-missing: drop-line\n\n[[a]]\nText\n{none} <<a>>\n', ':attribute-missing: drop-line\n\n[[b]]\nText\n{none} <<b>>\n'],
      ['an anchor with a role', '[role=a1,id=a]\nText <<a>>\n', '[role=a1,id=b]\nText <<b>>\n'],
      ['an anchor in short form with a style', '[quote#a]\nText <<a>>\n', '[quote#b]\nText <<b>>\n'],
      ['a link in the branch of a condition that is not met', '[[a]]\nText\n\nifdef::no[]\n<<a>>\nendif::[]\n', '[[b]]\nText\n\nifdef::no[]\n<<b>>\nendif::[]\n'],
    ])('renames %s', async (_what, before, after) => {
      expect(await renamed(before, 'a', 'b')).toBe(after);
    });

    it.each([
      ['a listing', '[[a]]\nText\n\n----\n<<a>>\n----\n'],
      ['a passthrough that reads no macros', '[[a]]\nText pass:[<<a>>]\n'],
      ['a formula', '[[a]]\nText stem:[<<a>>]\n'],
    ])('leaves what looks like a link in %s', async (_what, before) => {
      expect(await renamed(before, 'a', 'b')).toBe(before.replace('[[a]]', '[[b]]'));
    });

    it.each([
      ['Über uns', '_über_uns'],
      ['日本語 の 本', '_日本語_の_本'],
      ["What's new -- today...", '_whats_newtoday'],
    ])('finds the title "%s" and the links to it', async (title, id) => {
      const project = await projectWith({ 'book.adoc': `== ${title}\n\nText <<${id}>>\n` });
      expect(await project.usages(id)).toEqual([`book.adoc definition == ${title}`, `book.adoc xref <<${id}>>`]);
    });

    it('finds titles however deep the level offset makes them', async () => {
      const project = await projectWith({
        'book.adoc': '= Book\n\n:leveloffset: 5\n\ninclude::deep.adoc[]\n',
        'deep.adoc': '== Six\n\n=== Seven\n\n==== Eight\n\n<<_six>> <<_seven>> <<_eight>>\n',
      });
      expect(await project.usages('_six')).toEqual(['deep.adoc definition == Six', 'deep.adoc xref <<_six>>']);
      expect(await project.usages('_seven')).toEqual(['deep.adoc definition === Seven', 'deep.adoc xref <<_seven>>']);
      expect(await project.usages('_eight')).toEqual(['deep.adoc definition ==== Eight', 'deep.adoc xref <<_eight>>']);
    });

    it('lets the links follow a title at level 8 that was retyped', async () => {
      const project = await projectWith({
        'book.adoc': '= Book\n\n:leveloffset: 5\n\ninclude::deep.adoc[]\n\nSee <<_old>>.\n',
        'deep.adoc': '== Six\n\n=== Seven\n\n==== New\n',
      });
      expect(await project.rename('_old', '_new', { definitionAlreadyRenamed: true, renamedDefinitionIsSection: true })).toMatchObject({ success: true, value: { updatedReferences: 1 } });
      expect(await project.text('book.adoc')).toContain('See <<_new>>.');
    });
  });

  describe('as each file is read in the book and alone', () => {
    it('makes ids with what the main file sets above the include', async () => {
      const project = await projectWith({
        'book.adoc': '= Book\n:idprefix: sec-\n:idseparator: -\n\ninclude::part.adoc[]\n\n<<sec-my-part>>\n',
        'part.adoc': '== My Part\n',
      });
      expect(await project.usages('sec-my-part')).toEqual(['book.adoc xref <<sec-my-part>>', 'part.adoc definition == My Part']);
    });

    it('makes ids without what the main file unsets above the include', async () => {
      const project = await projectWith({
        'book.adoc': '= Book\n:sectids!:\n\ninclude::part.adoc[]\n',
        'part.adoc': '== My Part\n',
      });
      expect(await project.usages('_my_part')).toEqual([]);
    });

    it.each([
      ['# Part\n[source]\n$ psql\n|===\n\n```\nText <<a>>\n[[a]]\n', '+1'],
      ['== Part\n[source]\n$ psql\n|===\n\n```\nText <<a>>\n[[a]]\n', '-1'],
    ])('renames an anchor of a file that is a document of its own as well, in %j', async (part, offset) => {
      const project = await projectWith({ 'book.adoc': `= Book\n\ninclude::part.adoc[leveloffset=${offset}]\n`, 'part.adoc': part });
      await project.rename('a', 'b');
      expect(await project.text('part.adoc')).toBe(part.replace('[[a]]', '[[b]]').replace('<<a>>', '<<b>>'));
    });

    it('reads files that no main file includes by themselves', async () => {
      const project = await projectWith({ 'one.adoc': '= One\n\n== Part\n', 'two.adoc': 'See <<_part>>.\n' }, { hasMain: false });
      expect(await project.usages('_part')).toEqual(['one.adoc definition == Part', 'two.adoc xref <<_part>>']);
    });

    it('ends when files include each other', async () => {
      const project = await projectWith({
        'book.adoc': '= Book\n\ninclude::a.adoc[]\n',
        'a.adoc': '[[a]]\nText\n\ninclude::b.adoc[]\n',
        'b.adoc': '<<a>>\n\ninclude::a.adoc[]\n\ninclude::gone.adoc[]\n',
      });
      expect(await project.usages('a')).toEqual(['a.adoc definition [[a]]', 'b.adoc xref <<a>>']);
    });

    it('reads a chapter with a title of its own once with the offset of the book and once without, whatever its conditions', async () => {
      const names = Array.from({ length: 10 }, (_, index) => `c${index}.adoc`);
      const project = await projectWith({ 'book.adoc': `= Book\n\n${names.map((name) => `include::${name}[leveloffset=+1]\n`).join('\n')}\n[[a]]\nText\n`, ...Object.fromEntries(names.map((name, index) => [name, chapterWithConditions(index)])) });
      const documents = new Set<DocumentReadings>();
      const { readInSteps } = DocumentReadings.prototype;
      const spy = jest.spyOn(DocumentReadings.prototype, 'readInSteps').mockImplementation(function read(this: DocumentReadings, ...given) {
        documents.add(this);
        return readInSteps.apply(this, given);
      });
      const usages = await project.usages('a');
      spy.mockRestore();
      expect(usages).toHaveLength(11);
      expect(documents.size).toBe(21);
    });

    it.each([
      ['a file by itself', false, `${'include::part.adoc[]\n\n'.repeat(20)}[[a]]\nTo <<a>>\n-------\n\nimage::a.png[]\n`],
      ['a chapter with a title of its own', true, `= Chapter\n\n${'include::part.adoc[]\n\n'.repeat(20)}[[a]]\nTo <<a>>\n-------\n\nimage::a.png[]\n`],
    ])('lets others have their turn while it reads %s', async (_what, hasMain, content) => {
      const files = { ...(hasMain && { 'book.adoc': '= Book\n\ninclude::a.adoc[leveloffset=+1]\n' }), 'a.adoc': content, 'part.adoc': 'Text <<a>>\n\n'.repeat(500), 'a.png': 'x' };
      const project = await projectWith(files, { hasMain });
      let now = 0;
      const clock = jest.spyOn(performance, 'now').mockImplementation(() => (now += 100));
      const timer = jest.spyOn(globalThis, 'setTimeout');
      const turnsIn = async (work: () => Promise<unknown>): Promise<number> => {
        const before = timer.mock.calls.length;
        await work();
        return timer.mock.calls.length - before;
      };
      const turns = [await turnsIn(() => project.usages('a')), await turnsIn(() => project.rename('a', 'longer')), await turnsIn(() => project.move('a.png', 'folder/a.png'))];
      clock.mockRestore();
      timer.mockRestore();
      expect(await project.text('a.adoc')).toContain('[[longer]]\nTo <<longer>>\n-------------\n');
      // Not only once for each file.
      expect(Math.min(...turns)).toBeGreaterThan(10);
    });

    it.each(['include::code.rb[]', ':dir: .\n\n[subs=attributes]\ninclude::{dir}/code.rb[]'])('reads an included file that is no AsciiDoc document, as in %j', async (include) => {
      const project = await projectWith({ 'book.adoc': `[subs=attributes]\n${include}\n[, yaml]\n<<a>>\n\n[[a]]\nText\n`, 'code.rb': 'puts 1\n\n' });
      expect(await project.usages('a')).toEqual(['book.adoc xref <<a>>', 'book.adoc definition [[a]]']);
    });

    it.each([
      ['follows an include that a block above only seems to comment out', '[source]\nText <<a>>\n////\ninclude::part.adoc[]\n////\n', '[source]\nText <<a>>\n////\ninclude::sub/part.adoc[]\n////\n'],
      ['leaves an include in a comment', 'Text <<a>>\n\n////\ninclude::part.adoc[]\n////\n', 'Text <<a>>\n\n////\ninclude::part.adoc[]\n////\n'],
    ])('%s when a file moves', async (_what, before, after) => {
      const project = await projectWith({ 'book.adoc': before, 'part.adoc': 'x' });
      await project.move('part.adoc', 'sub/part.adoc');
      expect(await project.text('book.adoc')).toBe(after);
    });

    it('takes an included file that holds no text for one nothing is known of', async () => {
      const project = await projectWith({ 'book.adoc': 'include::data.zip[]\n\nText <<a>>\n\n[[a]]\nText\n', 'data.zip': '\u0000', 'other.txt': 'x' });
      expect(await project.usages('a')).toEqual(['book.adoc xref <<a>>', 'book.adoc definition [[a]]']);
    });

    it('finds the names of a manual page in both of its forms', async () => {
      const project = await projectWith({ 'book.adoc': '= cmd(1)\nAuthor\n:doctype: manpage\n\n== Name\n\ncmd - does it\n\n== Synopsis\n\n<<_synopsis>>\n' });
      expect(await project.usages('_synopsis')).toEqual(['book.adoc definition == Synopsis', 'book.adoc xref <<_synopsis>>']);
    });
  });

  describe('of two titles with one text', () => {
    const RETYPED = '== Setup\n\nSee <<_install>>.\n\n== Install\n';
    const names = { definitionAlreadyRenamed: true, renamedDefinitionIsSection: true };

    it('lets the links follow the first one, where that is the title that was retyped', async () => {
      const project = await projectWith({ 'one.adoc': RETYPED, 'two.adoc': RETYPED }, { hasMain: false });
      await project.rename('_install', '_setup', { ...names, renamedDefinitionFileId: project.fileId('one.adoc') });
      expect(await project.text('one.adoc')).toBe(RETYPED.replace('<<_install>>', '<<_setup>>'));
      expect(await project.text('two.adoc')).toBe(RETYPED);
    });

    it('leaves the links where the second one was retyped', async () => {
      const content = '== Install\n\nSee <<_install>>.\n\n== Setup\n';
      const project = await projectWith({ 'one.adoc': content }, { hasMain: false });
      await project.rename('_install', '_setup', { ...names, renamedDefinitionFileId: project.fileId('one.adoc') });
      expect(await project.text('one.adoc')).toBe(content);
    });

    it('leaves the links of a file that is not named', async () => {
      const project = await projectWith({ 'one.adoc': RETYPED }, { hasMain: false });
      await project.rename('_install', '_setup', names);
      expect(await project.text('one.adoc')).toBe(RETYPED);
    });
  });

  describe('in a title with a line below it', () => {
    it('makes the line as long as the title is after a rename', async () => {
      expect(await renamed('Text <<a0>>\n\n[[a0 ]]\n======\n\nMore\n', 'a0', 'a-longer-name')).toContain('[[a-longer-name ]]\n==================\n');
      expect(await renamed('[[a]]\nSee\n\nTo <<a>>\n-------\n\nMore\n', 'a', 'longer')).toBe('[[longer]]\nSee\n\nTo <<longer>>\n-------------\n\nMore\n');
    });

    it('leaves the other titles as they are', async () => {
      expect(await renamed('[[a]]\nFirst\n-----\n\n== Second\n\nTo <<a>>\n-------\n\nMore\n', 'a', 'longer')).toBe('[[longer]]\nFirst\n-----\n\n== Second\n\nTo <<longer>>\n-------------\n\nMore\n');
    });

    it('leaves an edit that runs over the end of a title as it is', async () => {
      const content = 'To a\n----\n\nMore a\n------\n';
      const edits = [{ from: 3, to: 6, insert: 'b\n-', place: { from: 3, to: 6 } }, { from: 16, to: 17, insert: 'longer', place: { from: 16, to: 17 } }];
      const project = new ProjectIds([{ fileId: 'a', path: 'a.adoc', content }], null, new Map());
      expect(applyEdits(content, await project.withUnderlines('a', edits))).toBe('To b\n----\n\nMore longer\n-----------\n');
    });

    it('makes every line below a title longer in one go through the edits, in whatever order they come', async () => {
      const count = 1000;
      const content = `:a: x\n\n${'{a} and {a}\n-----------\n\n'.repeat(count)}{a}\n`;
      let asked = 0;
      const edits = [...content.matchAll(/(?<=\{)a(?=\})/g)].toReversed().map(({ index }) => ({
        get from() {
          asked++;
          return index;
        },
        to: index + 1,
        insert: 'longer',
        place: { from: index - 1, to: index + 2 },
      }));
      const project = new ProjectIds([{ fileId: 'a', path: 'a.adoc', content }], null, new Map());
      const changed = await project.withUnderlines('a', edits);
      expect(applyEdits(content, changed)).toBe(`:a: x\n\n${'{longer} and {longer}\n---------------------\n\n'.repeat(count)}{longer}\n`);
      expect(asked).toBeLessThan(50 * edits.length);
    });

    it('leaves a line that is still long enough', async () => {
      expect(await renamed('[[a]]\nSee\n\nTo <<a>>\n--------\n\nMore\n', 'a', 'b')).toBe('[[b]]\nSee\n\nTo <<b>>\n--------\n\nMore\n');
    });

    it('leaves a line that ends a listing below a line with a link', async () => {
      const before = '[[a]]\nSee\n\nTo\n<<a>>\n\n----\nmacro <<x>>\n----\n';
      expect(await renamed(before, 'a', 'much-longer')).toBe(before.replaceAll(/\ba\b(?=\]\]|>>)/g, 'much-longer'));
    });

    it('makes the line as long as the title is after a file has moved', async () => {
      const project = await projectWith({ 'book.adoc': 'To <<b.adoc#x,b>>\n-----------------\n\nMore\n', 'b.adoc': '[[x]]\nText\n' });
      await project.move('b.adoc', 'a-folder/another.adoc');
      expect(await project.text('book.adoc')).toBe('To <<a-folder/another.adoc#x,b>>\n--------------------------------\n\nMore\n');
    });
  });

  it('reads the files that have moved where the includes still look for them', async () => {
    const book = '[source]\n$ psql\ninclude::part.adoc[]\nSee <<part.adoc#x,x>>\n';
    const project = await projectWith({ 'book.adoc': book, 'part.adoc': 'more\n\n' });
    await project.move('part.adoc', 'other.adoc');
    expect(await project.text('book.adoc')).toBe(book.replaceAll('part.adoc', 'other.adoc'));
  });

  it('lets a link with an empty label follow a file that has moved', async () => {
    const project = await projectWith({ 'book.adoc': 'xref:b.adoc#x[]\n\n----\nxref:b.adoc#x[]\n----\n', 'b.adoc': '[[x]]\nText\n' });
    expect(await project.move('b.adoc', 'c.adoc')).toEqual({ rewrittenFiles: 1, warnings: [] });
    expect(await project.text('book.adoc')).toBe('xref:c.adoc#x[]\n\n----\nxref:b.adoc#x[]\n----\n');
  });

  describe('with documents that are open', () => {
    const FILES = { 'book.adoc': '[[a]]\nText\n', 'two.adoc': '<<a>>\n', 'three.adoc': '<<a>>\n' };

    it('asks for all texts at once', async () => {
      const project = await projectWith(FILES, { opened: ['book.adoc', 'two.adoc'] });
      expect(await project.usages('a')).toHaveLength(3);
      expect(project.editor.asked).toHaveLength(1);
      expect(project.editor.asked[0]).toHaveLength(2);
      await project.move('two.adoc', 'four.adoc');
      expect(project.editor.asked).toHaveLength(2);
    });

    it('reads what is stored when the texts can not be had', async () => {
      const project = await projectWith(FILES, { opened: ['book.adoc'] });
      project.editor.isUnreadable = true;
      expect(await project.usages('a')).toHaveLength(3);
      expect(project.logger.warn).toHaveBeenCalledTimes(1);
    });

    it('reads a text again in which someone typed before the rename got there', async () => {
      const project = await projectWith(FILES, { opened: ['two.adoc'] });
      project.editor.whileSending = (text, request) => (request === 1 ? `----\n${text}----\n\n<<a>>\n` : text);
      await project.rename('a', 'b');
      expect(await project.text('two.adoc')).toBe('----\n<<a>>\n----\n\n<<b>>\n');
    });
  });

  it('finds every name and place in a file with 200,000 of each', async () => {
    const lines = Array.from({ length: 200_000 }, (_, index) => `[[a${index}]]<<a>>`);
    const project = await projectWith({ 'book.adoc': lines.join('\n') });
    expect(await project.usages('a199999')).toEqual(['book.adoc definition [[a199999]]']);
    expect(await project.usages('a')).toHaveLength(200_000);
  });

  it('lets others run while it reads many files', async () => {
    let now = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => (now += 10));
    const pauses = jest.spyOn(globalThis, 'setTimeout');
    try {
      const project = await projectWith(Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`f${index}.adoc`, '<<a>>\n'])));
      expect(await project.usages('a')).toHaveLength(30);
      expect(pauses.mock.calls.length).toBeGreaterThanOrEqual(10);
    } finally {
      clock.mockRestore();
      pauses.mockRestore();
    }
  });
});

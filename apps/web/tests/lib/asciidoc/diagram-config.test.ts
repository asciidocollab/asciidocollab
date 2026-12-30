import { projectFileReader, readDiagramConfig } from '@/lib/asciidoc/diagram-config';

describe('readDiagramConfig', () => {
  it('reads from the root of the project, and nothing outside it', async () => {
    const readFile = jest.fn(async () => '{}');

    expect(await readDiagramConfig('config/mermaid.json', readFile)).toBe('{}');
    expect(readFile).toHaveBeenCalledWith('config/mermaid.json');
    expect(await readDiagramConfig('../mermaid.json', readFile)).toBeUndefined();
    expect(readFile).toHaveBeenCalledTimes(1);
  });
});

describe('projectFileReader', () => {
  it('gives the text of the editor, and has the file noticed when somebody changes it', async () => {
    const readStored = jest.fn(async () => 'stored');
    const read = projectFileReader(() => ({ 'a.json': 'typed', 'empty.json': '' }), readStored);

    expect(await read('a.json')).toBe('typed');
    expect(await read('empty.json')).toBe('');
    expect(readStored.mock.calls).toEqual([['a.json'], ['empty.json']]);
  });

  it('gives the text of the editor when the stored one cannot be loaded', async () => {
    const read = projectFileReader(() => ({ 'a.json': 'typed' }), jest.fn().mockRejectedValue(new Error('offline')));

    expect(await read('a.json')).toBe('typed');
  });

  it.each(['b.json', 'constructor'])('reads %s, which the editor does not have, from the server', async (path) => {
    expect(await projectFileReader(() => ({}), async () => 'stored')(path)).toBe('stored');
  });

  it('fails when a file the editor does not have cannot be loaded', async () => {
    await expect(projectFileReader(() => ({}), jest.fn().mockRejectedValue(new Error('offline')))('b.json')).rejects.toThrow('offline');
  });
});

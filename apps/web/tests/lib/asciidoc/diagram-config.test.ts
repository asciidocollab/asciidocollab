import { projectFileReader, readDiagramConfig, readForExport } from '@/lib/asciidoc/diagram-config';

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

describe('readForExport', () => {
  it('has nothing to say while every file is read or is not there', async () => {
    const { readFile, failure } = readForExport(async (path) => (path === 'a.json' ? '{}' : undefined));

    expect([await readFile?.('a.json'), await readFile?.('gone.json')]).toEqual(['{}', undefined]);
    expect(failure()).toBeUndefined();
  });

  it('names each file that could not be loaded once', async () => {
    const { readFile, failure } = readForExport(async () => { throw new Error('503'); });

    for (const path of ['a.json', 'b.json', 'a.json']) await expect(readFile?.(path)).rejects.toThrow('503');
    expect(failure()).toBe('a.json, b.json could not be loaded. Nothing was exported; try again.');
  });

  it('reads nothing without a reader', () => {
    expect(readForExport(undefined).readFile).toBeUndefined();
  });
});

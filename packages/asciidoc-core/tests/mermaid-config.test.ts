import { readMermaidConfig } from '../src';

describe('readMermaidConfig', () => {
  it('reads the settings of a file', () => {
    const config = { theme: 'base', themeVariables: { primaryColor: '#ffcc00', fontSize: 14 }, flowchart: { curve: 'step', wrap: true } };

    expect(readMermaidConfig(JSON.stringify(config))).toEqual(config);
    expect(readMermaidConfig(`\uFEFF${JSON.stringify(config)}`)).toEqual(config);
  });

  it.each(['', 'theme: dark', '[]', '"dark"', 'null', '3', '{"theme": }'])('refuses %j, which is no JSON object', (text) => {
    expect(readMermaidConfig(text)).toBeUndefined();
  });

  it('leaves out what only the application may decide', () => {
    const text = '{"securityLevel":"loose","secure":[],"linkSchemes":["javascript"],"output":{"cssVariables":true},"maxTextSize":9,"theme":"dark"}';

    expect(readMermaidConfig(text)).toEqual({ theme: 'dark' });
  });

  it('leaves out keys that would reach a prototype', () => {
    const config = readMermaidConfig('{"__proto__":{"polluted":1},"flowchart":{"constructor":{"prototype":1},"curve":"step"}}');

    expect(config).toEqual({ flowchart: { curve: 'step' } });
    expect(config).not.toHaveProperty('polluted');
  });

  it.each(['<b>', 'a>b', 'red;}*{color:red', 'url(https://x.test/a)', 'URL (data:x)', String.raw`u\72l(x)`, 'image-set("a.png" 1x)'])('leaves out the value %j, which is no plain setting', (value) => {
    expect(readMermaidConfig(JSON.stringify({ themeVariables: { lineColor: value, primaryColor: '#fff' } }))).toEqual({
      themeVariables: { primaryColor: '#fff' },
    });
  });
});

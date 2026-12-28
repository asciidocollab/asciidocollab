import { readThemeSource } from '@asciidocollab/shared/theme';
import { hexToHsv, hsvToHex, isHexColour, printColour } from '@/lib/colour/hsv';

/** A list as a theme file has it, in which `1.0` keeps the way it is written. */
const parsed = (inks: string): unknown => readThemeSource(`base:\n  font-color: ${inks}\n`).definitions[0]?.value;

describe('colours by hue, strength and brightness', () => {
  test.each([
    ['FF0000', 0, 1, 1],
    ['00FF00', 120, 1, 1],
    ['0000FF', 240, 1, 1],
    ['FFFF00', 60, 1, 1],
    ['FF00FF', 300, 1, 1],
    ['800000', 0, 1, 128 / 255],
    ['FF8080', 0, 127 / 255, 1],
    ['FFFFFF', 0, 0, 1],
    ['000000', 0, 0, 0],
  ])('takes %s apart', (colour, hue, strength, brightness) => {
    const parts = hexToHsv(colour);
    expect(parts.hue).toBeCloseTo(hue);
    expect(parts.strength).toBeCloseTo(strength);
    expect(parts.brightness).toBeCloseTo(brightness);
  });

  test.each(['1A4E8A', '4A90C2', 'C0FFEE', '010203', 'FE01A0', '333333', '000000'])('puts %s together again', (colour) => {
    expect(hsvToHex(hexToHsv(colour))).toBe(colour);
  });

  test('takes 360 degrees for red', () => {
    expect(hsvToHex({ hue: 360, strength: 1, brightness: 1 })).toBe('FF0000');
  });

  test('accepts six hexadecimal digits alone as a colour to paint', () => {
    expect(isHexColour('1a4E8a')).toBe(true);
    for (const text of ['1A4E8', '#1A4E8A', '1A4E8A;background:url(x)', 'bananas', '1A4E8A\n', '']) expect(isHexColour(text)).toBe(false);
  });

  test.each([
    [[0, 100, 100, 0], 'FF0000'],
    [[0, 0, 0, 100], '000000'],
    [['0%', '0%', '0%', '50%'], '808080'],
    [[0, 0, 0, 900], '000000'],
    [[0, 0.5, 1, 0], 'FF8000'],
    [parsed('[0, 1.0, 1.0, 0.0]'), 'FF0000'],
    [parsed('[0, 50.0, 100.0, 0]'), 'FF8000'],
    [['0%', '1%', '100%', '0%'], 'FFFC00'],
  ])('shows the print colour %j about as %s', (inks, colour) => {
    expect(printColour(inks)).toBe(colour);
  });

  test('takes nothing else for a print colour', () => {
    for (const value of [[1, 2, 3], ['a', 0, 0, 0], '1A4E8A', undefined]) expect(printColour(value)).toBeUndefined();
  });
});

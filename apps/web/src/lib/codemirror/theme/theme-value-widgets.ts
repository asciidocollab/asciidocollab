/**
 * @file What the YAML of a theme shows beside its values: a button that opens the control of a setting,
 * with the colour on it when the value is one, and the name of a font in that font.
 *
 * `194F8A` tells an author nothing about what it looks like, and checking means exporting. Nothing here
 * takes the place of text: the value stays there to be read, selected and typed in, and the button comes
 * after it.
 *
 * A colour is shown only for a value this module can actually resolve to one. A `$variable` reference or
 * a value that is not accepted gets a plain button, since a wrong colour is worse than none.
 */
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, closeHoverTooltips, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { judgeKey, judgeValue, type SettingFact, type ThemeDefinition } from '@asciidocollab/shared/theme';
import { storedName } from '@/lib/theme-editing/setting-names';
import { settingName } from '@/lib/theme-editing/setting-text';
import { screenColour } from '@/lib/theme-editing/theme-palette';
import { openThemeSource, settingsWithPlace, themeSourceField } from './theme-source-field';

/** A name without a character that could end a quoted text in a style. */
const PLAIN_NAME = /^[\p{L}\p{M}\p{N} '&+._-]+$/u;

/** An alias in a value, which takes that part of it from elsewhere. */
const ALIAS = /(?:^|[\s,[{])\*[^\s,]/;

/** The colour of a value that the PDF accepts. A wrong colour shown on a button is worse than none. */
function colourOf(fact: SettingFact, value: unknown): string | undefined {
  if (judgeValue(fact, value).state !== 'accepted') return undefined;
  return value === 'transparent' ? value : screenColour(value);
}

/** A value in the file with a control for its setting. */
export interface ThemeValuePlace {
  /** The dotted name of the setting, with the name of its role or admonition in it. */
  readonly settingKey: string;
  /** The full name of the setting, in words. */
  readonly name: string;
  /** Where the button goes: behind the value, or behind its first line. */
  readonly at: number;
  /** The colour to show on it. */
  readonly colour?: string;
  /** Where the name of a font is, and the font. */
  readonly font?: { readonly from: number; readonly to: number; readonly family: string };
}

/** The place behind a value on the line of its name, without the space and the comment there. */
function behindValue({ keyTo, valueFrom, valueTo, text }: ThemeDefinition, file: EditorState['doc']): number {
  const line = file.lineAt(keyTo);
  if (text.trim() === '' || valueFrom > line.to) return Math.min(line.to, keyTo + (/^\s*:/.exec(line.text.slice(keyTo - line.from))?.[0].length ?? 0));
  const end = valueFrom + text.trimEnd().length;
  return Math.min(end, valueTo, line.to);
}

/**
 * Find the values that have a control.
 *
 * @param state - The editor's state, with the settings of the file in it.
 * @param contributed - The settings of the project's enabled extensions.
 * @returns The places in the order of the file. A value that a later line replaces has none.
 */
export function themeValuePlaces(state: EditorState, contributed: readonly SettingFact[] = []): ThemeValuePlace[] {
  const places: ThemeValuePlace[] = [];
  const opened = openThemeSource(state);
  for (const definition of settingsWithPlace(opened, state.doc)) {
    if (definition.replacedBy !== undefined) continue;
    const found = judgeKey(definition.path.join('.'), contributed);
    if (found.state !== 'known') continue;
    const { fact } = found;
    const family = storedName(definition, found);
    const [{ kind }] = fact.forms;
    if (kind === 'map' || kind === 'unknown') continue;
    const written = definition.text.trim();
    // While the file cannot be read, nobody knows whether what is written elsewhere is still the same.
    const isKnown = opened.problem === undefined || !ALIAS.test(written);
    const colour = kind === 'colour' && isKnown ? colourOf(fact, definition.value) : undefined;
    const fontName = kind === 'font' && typeof definition.value === 'string' && !definition.value.startsWith('$') ? definition.value : '';
    places.push({
      settingKey: family === undefined ? fact.key : fact.key.replace('<name>', family),
      name: settingName({ fact, family }),
      at: behindValue(definition, state.doc),
      ...(colour === undefined ? {} : { colour }),
      ...(fontName === '' || written === '' ? {} : { font: { from: definition.valueFrom, to: definition.valueFrom + definition.text.trimEnd().length, family: fontName } }),
    });
  }
  return places.toSorted((a, b) => a.at - b.at);
}

/**
 * Called when a member wants to change a value with its control.
 *
 * @param settingKey - The dotted name of the setting.
 */
export type OpenThemeValue = (settingKey: string) => void;

const BUTTON_CLASS = 'cm-theme-value-button';
/** On the editor while the control of a value is open. */
const CONTROL_OPEN_CLASS = 'cm-theme-control-open';

/** The button behind a value. */
class ValueButton extends WidgetType {
  constructor(
    private readonly place: ThemeValuePlace,
    private readonly open: OpenThemeValue,
  ) {
    super();
  }

  eq({ place }: ValueButton): boolean {
    return place.settingKey === this.place.settingKey && place.colour === this.place.colour && place.name === this.place.name;
  }

  toDOM(view: EditorView): HTMLElement {
    const { settingKey, name, colour } = this.place;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    // Alt-Enter is the way by keyboard. A stop for each value would put hundreds between two parts of the page.
    button.tabIndex = -1;
    button.dataset.setting = settingKey;
    button.setAttribute('aria-label', `Change ${name}`);
    button.setAttribute('aria-haspopup', 'dialog');
    button.title = 'Change this value (Alt+Enter)';
    if (colour !== undefined) {
      const swatch = document.createElement('span');
      swatch.className = 'cm-theme-colour-swatch';
      swatch.style.backgroundColor = colour;
      button.append(swatch);
    }
    // The cursor stays where it is, for the member to come back to.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      // The explanation of the value would lie beside its control, or under it.
      view.dispatch({ effects: closeHoverTooltips });
      this.open(settingKey);
    });
    return button;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * The name of a font in that font. An unavailable one simply shows in the usual serif face, and a name that
 * could be more than a name in a style, which another member may have written, stays as the text it is.
 */
function fontMark(name: string): Decoration | undefined {
  if (!PLAIN_NAME.test(name)) return undefined;
  return Decoration.mark({ class: 'cm-theme-font', attributes: { style: `font-family: "${name}", serif` } });
}

/** Decorate the values on the visible lines. */
function decorate(view: EditorView, contributed: readonly SettingFact[], open: OpenThemeValue): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const isVisible = (at: number): boolean => view.visibleRanges.some(({ from, to }) => at >= from && at <= to);
  for (const place of themeValuePlaces(view.state, contributed)) {
    if (!isVisible(place.at)) continue;
    const font = place.font !== undefined && place.font.to <= place.at ? fontMark(place.font.family) : undefined;
    if (place.font !== undefined && font !== undefined) builder.add(place.font.from, place.font.to, font);
    builder.add(place.at, place.at, Decoration.widget({ widget: new ValueButton(place, open), side: 1 }));
  }
  return builder.finish();
}

const themeValueStyles = EditorView.baseTheme({
  [`.${BUTTON_CLASS}`]: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '1.35em',
    height: '1.35em',
    marginLeft: '0.5em',
    padding: '0 0.2em',
    border: '1px solid hsl(var(--border))',
    borderRadius: '4px',
    background: 'hsl(var(--background))',
    color: 'hsl(var(--muted-foreground))',
    font: 'inherit',
    fontSize: '0.8em',
    lineHeight: '1',
    verticalAlign: 'middle',
    cursor: 'pointer',
    userSelect: 'none',
  },
  // Not text of the button, so that what reads the lines finds the file and nothing else.
  [`.${BUTTON_CLASS}:empty::before`]: { content: '"▾"' },
  [`.${BUTTON_CLASS}:hover`]: { background: 'hsl(var(--accent))', color: 'hsl(var(--accent-foreground))' },
  '.cm-theme-colour-swatch': {
    display: 'inline-block',
    width: '1em',
    height: '1em',
    borderRadius: '2px',
    border: '1px solid rgba(128, 128, 128, 0.5)',
  },
  '.cm-theme-font': { fontSize: '1.05em' },
  [`&.${CONTROL_OPEN_CLASS} .cm-tooltip-hover`]: { display: 'none' },
});

const controlOpened = StateEffect.define<boolean>();

/**
 * Whether the control of a value is open. What hovering explains would lie over it, and comes a moment after
 * the pointer has stopped, so also after a press on the button. That is why it is hidden and not only closed.
 */
const controlOpenField = StateField.define<boolean>({
  create: () => false,
  update: (isOpen, { effects }) => effects.find((effect) => effect.is(controlOpened))?.value ?? isOpen,
  provide: (field) => EditorView.editorAttributes.from(field, (isOpen): Record<string, string> => (isOpen ? { class: CONTROL_OPEN_CLASS } : {})),
});

/**
 * Tell an editor that the control of a value has been opened or closed, which keeps explanations away from it.
 *
 * @param view - The editor that the value is in.
 * @param isOpen - Whether a control is open now.
 */
export function setThemeControlOpen(view: EditorView, isOpen: boolean): void {
  view.dispatch({ effects: [controlOpened.of(isOpen), closeHoverTooltips] });
}

/** Tells the buttons that there are other settings now, as when those of an extension have been loaded. */
export const themeSettingsChanged = StateEffect.define();

/** Open the control of the value on the line of the cursor, or of the next one before the cursor's place on it. */
function openAtCursor(state: EditorState, contributed: readonly SettingFact[], open: OpenThemeValue): boolean {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const onLine = themeValuePlaces(state, contributed).filter(({ at }) => at >= line.from && at <= line.to);
  const place = onLine.find(({ at }) => at >= head) ?? onLine.at(-1);
  if (place !== undefined) open(place.settingKey);
  return place !== undefined;
}

/**
 * The place of a value's button in an editor, for a panel to hang on.
 *
 * @param view - The editor.
 * @param settingKey - The dotted name of the setting.
 * @param contributed - The settings of the project's enabled extensions.
 * @returns What a panel needs. It follows the value while the text changes, and the focus goes back to the text.
 */
export function themeValueAnchor(view: EditorView, settingKey: string, contributed: readonly SettingFact[] = []): Pick<HTMLElement, 'getBoundingClientRect' | 'contains' | 'focus'> {
  const button = (): HTMLElement | undefined => [...view.dom.querySelectorAll<HTMLElement>(`.${BUTTON_CLASS}`)].find(({ dataset }) => dataset.setting === settingKey);
  return {
    getBoundingClientRect: () => {
      const place = button()?.getBoundingClientRect();
      if (place !== undefined) return place;
      const at = themeValuePlaces(view.state, contributed).find((value) => value.settingKey === settingKey)?.at;
      const coords = at === undefined ? null : view.coordsAtPos(at);
      return coords === null ? view.dom.getBoundingClientRect() : new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top);
    },
    contains: (node) => button()?.contains(node) ?? false,
    focus: () => view.focus(),
  };
}

/**
 * The buttons behind the values of a theme, and the fonts' names in their fonts.
 *
 * @param getSettings - Reads the settings currently in force, INCLUDING those contributed by the
 *   project's enabled extensions. Takes the same getter the linter, completion and hover take, so a
 *   key an extension contributes is validated, offered, explained and changed by one decision.
 * @param open - Called to open the control of a setting, by a press on its button or by `Alt-Enter` on its line.
 * @returns The extension.
 */
export function createThemeValueWidgets(getSettings: () => readonly SettingFact[], open: OpenThemeValue): Extension {
  return [
    themeSourceField,
    controlOpenField,
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.decorations = decorate(view, getSettings(), open);
        }

        update({ docChanged, viewportChanged, transactions, view }: ViewUpdate): void {
          const haveChanged = transactions.some(({ effects }) => effects.some((effect) => effect.is(themeSettingsChanged)));
          if (docChanged || viewportChanged || haveChanged) this.decorations = decorate(view, getSettings(), open);
        }
      },
      { decorations: (plugin) => plugin.decorations },
    ),
    keymap.of([{ key: 'Alt-Enter', run: ({ state }) => openAtCursor(state, getSettings(), open) }]),
    themeValueStyles,
  ];
}

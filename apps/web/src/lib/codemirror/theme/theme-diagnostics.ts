/**
 * @file Validation for Asciidoctor-PDF theme documents.
 *
 * Reports what the author can act on: a name nothing reads, a value the renderer does not accept, and
 * YAML that cannot be read. An error means that no PDF can be made, a warning that it is made without
 * the value, or with something else. What is accepted comes from the same facts as completion, hover and
 * the controls, so they cannot disagree.
 *
 * What is not known is not reported. A `$variable` is resolved by the renderer, and a name made of the
 * words of real settings may be one the theme calculates with. A wall of warnings on a theme that works
 * teaches authors to ignore them all.
 */
import { Text } from '@codemirror/state';
import type { Diagnostic } from '@codemirror/lint';
import type { EditorView } from '@codemirror/view';
import { canonicalThemeKey, findSetting, judgeKey, judgeName, judgeValue, SETTING_FAMILIES, type FoundSetting, type SettingFact, type ThemeDefinition } from '@asciidocollab/shared/theme';
import { openThemeSource, readOpenTheme, settingsWithPlace, type OpenThemeSource } from '@/lib/codemirror/theme/theme-source-field';
import { storedName } from '@/lib/theme-editing/setting-names';
import { nameProblemText, notAcceptedText } from '@/lib/theme-editing/setting-text';

/** A tab in the indentation, which YAML forbids outright and which silently breaks nesting. */
const LEADING_TAB = /^[ ]*\t/;
/** What a member meant as a colour and YAML reads as a comment, with more or fewer digits than the renderer looks for. */
const COLOUR_IN_COMMENT = /^\s*:\s+(#[\da-f]{3,8})(?![\w-])/i;
/** A use of another value of the theme. */
const REFERENCE = /\$([\da-z_-]+)/g;

/** Build one diagnostic against a document range. */
function at(from: number, to: number, severity: Diagnostic['severity'], message: string): Diagnostic {
  return { from, to, severity, message };
}

/** What is wrong with the name of a setting, or nothing. */
function checkKey(key: string, { keyFrom, keyTo }: ThemeDefinition, contributed: readonly SettingFact[], used: ReadonlySet<string>): Diagnostic | null {
  const judged = judgeKey(key, contributed);
  // Something in this theme calculates with it, so it has a use whatever it is called.
  if (judged.state === 'known' || judged.state === 'plausible' || used.has(canonicalThemeKey(key))) return null;
  const message = judged.state === 'other-name' ? `${key} has no effect. Use ${judged.use} instead.` : `${key} does not look like a theme setting, so it will have no effect.`;
  return at(keyFrom, keyTo, 'warning', message);
}

/** What is wrong with a setting without a value, or nothing, as for all but a few. */
function checkEmpty({ text, keyFrom, keyTo }: ThemeDefinition, fact: SettingFact): Diagnostic | null {
  const judgement = judgeValue(fact, null);
  return judgement.state === 'not-accepted' ? at(keyFrom, keyTo, 'warning', notAcceptedText(fact, text.trimEnd(), judgement)) : null;
}

/** What is wrong with a value, or nothing. */
function checkValue(definition: ThemeDefinition, { fact }: FoundSetting, file: Text): Diagnostic | null {
  const { value, text, valueFrom, keyTo } = definition;
  if (value === null) {
    const comment = COLOUR_IN_COMMENT.exec(file.sliceString(keyTo, file.lineAt(keyTo).to));
    if (comment === null || text !== '') return checkEmpty(definition, fact);
    const [before, colour] = comment;
    const to = keyTo + before.length;
    return at(to - colour.length, to, 'warning', notAcceptedText(fact, colour, { state: 'not-accepted', outcome: 'ignored' }));
  }
  const judgement = judgeValue(fact, value);
  if (judgement.state !== 'not-accepted') return null;
  const written = text.trimEnd();
  return at(valueFrom, valueFrom + written.length, judgement.outcome === 'fails' && judgement.onlyWith === undefined ? 'error' : 'warning', notAcceptedText(fact, written, judgement));
}

/** Why the file cannot be read, on the line where that shows. */
function checkSyntax({ problem }: OpenThemeSource, file: Text): Diagnostic[] {
  if (problem === undefined) return [];
  const { from, to } = file.line(Math.min(problem.line ?? 1, file.lines));
  return [at(from, to, 'error', problem.message)];
}

/** What is wrong with the name of a role or an admonition, or nothing. */
function checkName(definition: ThemeDefinition, found: FoundSetting): Diagnostic | null {
  const { keyFrom, keyTo } = definition;
  const { fact, family } = found;
  const kind = SETTING_FAMILIES.find(({ prefixes }) => prefixes.some((prefix) => fact.key.startsWith(prefix)))?.id;
  if (family === undefined || kind === undefined) return null;
  const stored = storedName(definition, found);
  if (kind === 'role' && stored !== undefined && stored !== family) {
    return at(keyFrom, keyTo, 'warning', `The PDF reads this as the role “${stored}” and ignores it. Write “${family}” on a line of its own under “role”.`);
  }
  const problem = judgeName(kind, family);
  if (problem !== 'underscore' && problem !== 'hyphen') return null;
  return at(keyFrom, keyTo, 'warning', `The PDF ignores the ${kind} “${family}”. ${nameProblemText(kind, problem)}`);
}

/**
 * Compute the diagnostics for a theme document. Pure over the text, so it is unit-testable without
 * an editor.
 *
 * @param text - The whole theme document.
 * @param contributed - Settings contributed by the project's enabled extensions. Without these, a
 *   key an enabled extension declares would be reported as having no effect — the opposite of the
 *   truth, and precisely the false warning that teaches an author to ignore the validation.
 * @param opened - The settings of the document, when they have been read already.
 * @returns The diagnostics, in document order.
 */
export function themeDiagnostics(
  text: string,
  contributed: readonly SettingFact[] = [],
  opened: OpenThemeSource = readOpenTheme(text),
): Diagnostic[] {
  const file = Text.of(text.split('\n'));
  const diagnostics: Diagnostic[] = [];

  // Structural problems first: a tab in the indentation makes every nested key below it wrong, so
  // saying that plainly is more useful than the cascade of "unknown setting" it would otherwise
  // produce.
  let offset = 0;
  for (const line of text.split('\n')) {
    if (LEADING_TAB.test(line)) {
      diagnostics.push(
        at(offset, offset + line.length, 'error', 'YAML indentation must use spaces, not tabs.'),
      );
    }
    offset += line.length + 1;
  }

  if (diagnostics.length === 0) diagnostics.push(...checkSyntax(opened, file));

  const used = new Set([...text.matchAll(REFERENCE)].map(([, name]) => canonicalThemeKey(name)));
  const namesReported = new Set<string>();
  for (const definition of settingsWithPlace(opened, file)) {
    const { replacedBy, keyFrom, keyTo, isOutdated } = definition;
    if (isOutdated) continue;
    if (replacedBy !== undefined) {
      // While the file cannot be read, the lines are those of its last reading.
      if (opened.problem === undefined) diagnostics.push(at(keyFrom, keyTo, 'warning', `This has no effect, because line ${replacedBy} replaces it.`));
      continue;
    }
    const key = definition.path.join('.');
    const keyProblem = definition.value === null ? null : checkKey(key, definition, contributed, used);
    if (keyProblem !== null) diagnostics.push(keyProblem);

    const found = findSetting(key, contributed);
    if (keyProblem !== null || found === undefined) continue;
    const valueProblem = checkValue(definition, found, file);
    if (valueProblem !== null) diagnostics.push(valueProblem);

    const nameProblem = checkName(definition, found);
    // Once for each name, however many settings it has.
    if (nameProblem === null || namesReported.has(nameProblem.message)) continue;
    namesReported.add(nameProblem.message);
    diagnostics.push(nameProblem);
  }

  return diagnostics.toSorted((a, b) => a.from - b.from);
}

/**
 * The CodeMirror lint source for theme documents.
 *
 * @param getSettings - The settings currently offerable, including any an enabled extension
 *   contributes. Read lazily on every lint pass, so enabling an extension stops the warnings on its
 *   keys without the editor being remounted.
 * @returns A lint source for theme documents.
 */
export function createThemeDiagnosticsSource(
  getSettings: () => readonly SettingFact[],
): (view: EditorView) => Diagnostic[] {
  return (view: EditorView): Diagnostic[] => themeDiagnostics(view.state.doc.toString(), getSettings(), openThemeSource(view.state));
}

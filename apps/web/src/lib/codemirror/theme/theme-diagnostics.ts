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
import type { Diagnostic } from '@codemirror/lint';
import type { EditorView } from '@codemirror/view';
import { canonicalThemeKey, findSetting, judgeKey, judgeName, judgeWrittenValue, SETTING_FAMILIES, type FoundSetting, type SettingFact } from '@asciidocollab/shared/theme';
import { themeAssignments, type ThemeAssignment } from '@/lib/codemirror/theme/theme-yaml';
import { nameProblemText, notAcceptedText } from '@/lib/theme-editing/setting-text';

/** A tab in the indentation, which YAML forbids outright and which silently breaks nesting. */
const LEADING_TAB = /^[ ]*\t/;
/** The start of a value that goes on below its line, or stands for one written elsewhere. */
const NOT_ON_THIS_LINE = /^(?:[&*|>!]|\[[^\]]*$|\{[^}]*$)/;
/** A use of another value of the theme. */
const REFERENCE = /\$([\da-z_-]+)/g;

/** Build one diagnostic against a document range. */
function at(from: number, to: number, severity: Diagnostic['severity'], message: string): Diagnostic {
  return { from, to, severity, message };
}

/** What is wrong with the name of a setting, or nothing. */
function checkKey(assignment: ThemeAssignment, contributed: readonly SettingFact[], used: ReadonlySet<string>): Diagnostic | null {
  const { key, keyFrom, keyTo } = assignment;
  const judged = judgeKey(key, contributed);
  // Something in this theme calculates with it, so it has a use whatever it is called.
  if (judged.state === 'known' || judged.state === 'plausible' || used.has(canonicalThemeKey(key))) return null;
  const message = judged.state === 'other-name' ? `${key} has no effect. Use ${judged.use} instead.` : `${key} does not look like a theme setting, so it will have no effect.`;
  return at(keyFrom, keyTo, 'warning', message);
}

/** What is wrong with a value, or nothing. */
function checkValue({ value, valueFrom, valueTo }: ThemeAssignment, { fact }: FoundSetting): Diagnostic | null {
  if (NOT_ON_THIS_LINE.test(value)) return null;
  const judgement = judgeWrittenValue(fact, value);
  if (judgement.state !== 'not-accepted') return null;
  return at(valueFrom, valueTo, judgement.outcome === 'fails' ? 'error' : 'warning', notAcceptedText(fact, value, judgement));
}

/** What is wrong with the name of a role or an admonition, or nothing. */
function checkName({ keyFrom, keyTo }: ThemeAssignment, { fact, family }: FoundSetting): Diagnostic | null {
  const kind = SETTING_FAMILIES.find(({ prefixes }) => prefixes.some((prefix) => fact.key.startsWith(prefix)))?.id;
  if (family === undefined || kind === undefined) return null;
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
 * @returns The diagnostics, in document order.
 */
export function themeDiagnostics(
  text: string,
  contributed: readonly SettingFact[] = [],
): Diagnostic[] {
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

  const used = new Set([...text.matchAll(REFERENCE)].map(([, name]) => canonicalThemeKey(name)));
  const namesReported = new Set<string>();
  for (const assignment of themeAssignments(text)) {
    const keyProblem = checkKey(assignment, contributed, used);
    if (keyProblem !== null) diagnostics.push(keyProblem);

    const found = findSetting(assignment.key, contributed);
    if (keyProblem !== null || found === undefined) continue;
    const valueProblem = checkValue(assignment, found);
    if (valueProblem !== null) diagnostics.push(valueProblem);

    const nameProblem = checkName(assignment, found);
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
  return (view: EditorView): Diagnostic[] => themeDiagnostics(view.state.doc.toString(), getSettings());
}

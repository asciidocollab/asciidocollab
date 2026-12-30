import { compare, operandOf, type Operand } from '../conditional-regions';
import type { AnswerSource, DocumentAttributes } from './document-attributes';
import type { Directive } from './line-grammar';

/**
 * What conditions are to find, whatever the document says: by the name of an attribute whether it is set, or to what, and
 * by the text of a comparison, as in `"{x}" == "1"`, whether it holds. An attribute that is only said to be set is empty.
 */
export type ConditionAnswers = ReadonlyMap<string, boolean | string>;

export const NO_ANSWERS: ConditionAnswers = new Map();

/** What a condition of a conditional directive says about the lines below it. */
export interface ConditionOutcome {
  /** Whether the lines below it are read. */
  readonly isMet: boolean;
  /** What conditions would have to find for the opposite outcome. */
  readonly opposite: ConditionAnswers;
  /** The least changes of attributes that are enough for it, in the order the names are written. */
  readonly ways: readonly ConditionAnswers[];
}

const OPERATORS = new Set(['==', '!=', '<=', '>=', '<', '>']);

/** A text without the spaces around it, which alone Asciidoctor leaves out next to an operator. */
const withoutSpaces = (text: string): string => text.replace(/^ +/, '').replace(/(?<! ) +$/, '');

/** The two sides and the operator of a comparison (`EvalExpressionRx`). */
function comparisonOf(text: string): readonly [string, string, string] | null {
  const expression = text.trim();
  for (let at = 1; at < expression.length - 1; at++) {
    for (const length of [2, 1]) {
      const operator = expression.slice(at, at + length);
      if (!OPERATORS.has(operator) || at + length >= expression.length) continue;
      return [withoutSpaces(expression.slice(0, at)), operator, withoutSpaces(expression.slice(at + length))];
    }
  }
  return null;
}

/** Decides a condition with the attributes at its line, and with what it finds in place of what is there. */
export type Condition = (attributes: DocumentAttributes, answers: AnswerSource) => ConditionOutcome;

/** Whether what an answer is given to is a comparison, and no name of an attribute. */
export const isComparison = (key: string): boolean => /[=<>]/.test(key);

/** A side of a comparison that is nothing but a reference to an attribute. */
const ONLY_REFERENCE = /^(["']?)\{([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)\}\1$/u;

/** What one side of a comparison is, with its references replaced. */
const valueOf = (side: string, attributes: DocumentAttributes): Operand => operandOf(side, (text) => attributes.substitute(text, 'drop'));

/** The condition of an `ifeval`. */
const byComparison = (comparison: string, [left, operator, right]: readonly [string, string, string]): Condition => (attributes, answers) => {
  const holds = (found: DocumentAttributes): boolean => compare(valueOf(left, found), operator, valueOf(right, found));
  const isMet = answers.get(comparison) === undefined ? holds(attributes) : answers.get(comparison) === true;
  const opposite = new Map([[comparison, !isMet]]);
  if (isMet || operator !== '==') return { isMet, opposite, ways: [opposite] };
  // An attribute that is compared alone gets the value it is compared with.
  const ways = [[left, right], [right, left]].flatMap(([side, other]) => {
    const name = ONLY_REFERENCE.exec(side)?.[2].toLowerCase();
    if (name === undefined) return [];
    const value = String(valueOf(other, attributes.copy()) ?? '') || true;
    return holds(attributes.copyWith(name, value)) ? [new Map([[name, value]])] : [];
  });
  return { isMet, opposite, ways: ways.length > 0 ? ways : [opposite] };
};

/** The condition of an `ifdef` or `ifndef`. */
const byNames = (target: string, isMetWhenSet: boolean): Condition => (attributes, answers) => {
  const delimiter = /[,+]/.exec(target)?.[0];
  const names = delimiter === undefined ? [target] : target.split(delimiter);
  const isSet = (name: string): boolean => (answers.get(name) ?? attributes.has(name)) !== false;
  const isMet = delimiter === '+' ? names.every(isSet) : names.some(isSet);
  // Whether any name or all of them decide, it is those that agree with the outcome that made it.
  const deciding = [...new Set(names.filter((name) => isSet(name) === isMet))].map((name) => new Map([[name, !isMet]]));
  const opposite = deciding.length === 1 ? deciding[0] : new Map(deciding.flatMap((one) => [...one]));
  const isOneEnough = (delimiter === '+') === isMet;
  return { isMet: isMet === isMetWhenSet, opposite, ways: isOneEnough ? deciding : [opposite] };
};

/**
 * Reads the condition of a directive (`PreprocessorReader.preprocessConditionalDirective`).
 *
 * @param directive - An `ifdef`, `ifndef` or `ifeval`.
 * @returns Null for one Asciidoctor opens no region with and only skips the line of: an `ifdef` without a name, and an
 *   `ifeval` with one or without a comparison.
 */
export function conditionOf({ name, target, text }: Directive): Condition | null {
  if (name !== 'ifeval') return target === '' ? null : byNames(target.toLowerCase(), name === 'ifdef');
  const comparison = target === '' ? comparisonOf(text) : null;
  return comparison && byComparison(text.trim(), comparison);
}

/**
 * @file Questions about nodes that hold in every document.
 *
 * `instanceof` compares with the classes of one window, and the HTML preview is a document with a window of
 * its own: none of its elements is an `Element` of the app's.
 */

/**
 * Whether a value is an element, of whatever document.
 *
 * @param value - The value to look at, such as the target of an event.
 * @returns Whether it is one.
 */
export function isElement(value: EventTarget | null): value is Element {
  return value !== null && 'nodeType' in value && value.nodeType === Node.ELEMENT_NODE;
}

/**
 * Whether a value is an element of HTML, and not one of a drawing or a formula.
 *
 * @param value - The value to look at.
 * @returns Whether it is one.
 */
export function isHtmlElement(value: EventTarget | null): value is HTMLElement {
  return isElement(value) && value.namespaceURI === 'http://www.w3.org/1999/xhtml';
}

/**
 * Whether a node is text, of whatever document.
 *
 * @param node - The node to look at.
 * @returns Whether it is text.
 */
export function isText(node: Node | null): node is Text {
  return node?.nodeType === Node.TEXT_NODE;
}

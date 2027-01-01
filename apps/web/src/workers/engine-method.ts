/** One of Asciidoctor's own methods, called at a node. */
export type EngineMethod = (this: object, ...parameters: unknown[]) => unknown;

/** A class of Asciidoctor. */
interface EngineClass {
  readonly name: string;
  readonly prototype: object;
}

/**
 * Puts a method around one that Asciidoctor has itself. It is for the limits that Asciidoctor has no setting for.
 *
 * @param engineClass - The class that has it.
 * @param name - The name of Asciidoctor's method.
 * @param around - Makes the new one from Asciidoctor's.
 * @throws {TypeError} When Asciidoctor has no such method any more.
 */
export function wrapEngineMethod({ name: owner, prototype }: EngineClass, name: string, around: (original: EngineMethod) => EngineMethod): void {
  const original: unknown = Reflect.get(prototype, name);
  if (typeof original !== 'function') throw new TypeError(`Asciidoctor has no ${name} in ${owner}`);
  Reflect.set(prototype, name, around(function callOriginal(this: object, ...parameters) {
    return Reflect.apply(original, this, parameters);
  }));
}

import { placesOfAttributes, placesOfTargets } from '@asciidocollab/asciidoc-core';
import { aboutId, type ProjectQuestion } from '../../../src/use-cases/content/project-question';
import { xrefAnchorId } from '../../../src/use-cases/content/rename-symbol-rewrite';

/** Asks for attributes and ids with some names, as a search and a rename do. */
export const aboutNames = (...names: readonly string[]): ProjectQuestion => ({
  uses: { isAsked: ({ kind, name }) => kind !== 'image' && kind !== 'include' && names.includes(name.toLowerCase()), placesIn: placesOfAttributes((name) => names.includes(name)) },
  ids: names.map((name) => aboutId(name, (target) => xrefAnchorId(target) === name)),
});

const [ATTRIBUTES, FILES] = [placesOfAttributes(() => true), placesOfTargets(() => true, ['image::', 'image:', 'include::'])];

/** Asks for all that a file can use, wherever that can stand. */
export const ABOUT_USES: ProjectQuestion = { uses: { isAsked: () => true, placesIn: (content) => [...ATTRIBUTES(content), ...FILES(content)], areImagesAsked: true } };

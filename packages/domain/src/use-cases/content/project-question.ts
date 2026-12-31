import { placesOfAttributes, placesOfId, placesOfTitles, PlacesLeft, type FoundUse, type IdQuestion, type PlacesIn, type ReadOptions, type UseQuestion } from '@asciidocollab/asciidoc-core';

/** What somebody wants to know of one id. */
interface AskedId extends Pick<IdQuestion, 'isAsked' | 'isAskedLink'> {
  /** Finds where it can be written. */
  readonly placesIn: PlacesIn;
  /** Finds the titles that can have it. */
  readonly titlesIn: PlacesIn;
}

/** What a request wants to know of a project. Only what can change the answer is read. */
export interface ProjectQuestion {
  /** Of attributes, images and includes. */
  readonly uses?: {
    /**
     * Whether a use is one of those that are looked for.
     *
     * @param use - One that was found.
     */
    readonly isAsked: (use: Pick<FoundUse, 'kind' | 'name'>) => boolean;
    /** Finds where they can be. */
    readonly placesIn: PlacesIn;
    /** Whether images are among them. */
    readonly areImagesAsked?: boolean;
  };
  /** Of ids and cross references, each about one id. */
  readonly ids?: readonly AskedId[];
  /** Takes out of each part of the main document what nobody needs. */
  readonly keepOfBook?: ReadOptions['keep'];
}

/** A question to the files of a project, with the places that have no answer so far. */
export interface OpenQuestion {
  /** Without a place where nobody asks for any. */
  readonly uses: UseQuestion;
  /** Null where all ids are to be found, as nothing says where the ones can be that are looked for. */
  readonly ids: readonly IdQuestion[] | null;
}

/**
 * Asks where an id is and what leads there.
 *
 * @param id - Its name.
 * @param isAskedLink - Whether a cross reference is looked for, by what it is written with.
 * @returns One of the questions about ids.
 */
export const aboutId = (id: string, isAskedLink: IdQuestion['isAskedLink']): AskedId => ({ isAsked: (one) => one === id, isAskedLink, placesIn: placesOfId(id), titlesIn: placesOfTitles(id) });

/** What is asked of uses where nobody wants to know any. */
const NO_USES: NonNullable<ProjectQuestion['uses']> = { isAsked: () => false, placesIn: () => [] };

/** Finds each place with the folder of the images. */
const FOLDERS = placesOfAttributes((name) => name === 'imagesdir');

/** What can make the lines below it something else in another setting. */
const MAY_CHANGE = /^(?:ifn?def|ifeval|include)::/m;

/** A folder of images that no other attribute is part of. */
const PLAIN_FOLDER = /^:imagesdir:[^{\\]*$/;

/** The files of a project that have a text, by their names. */
type Texts = ReadonlyMap<string, string | null>;

/** Finds the places in all files, with a turn for others after each. */
async function placesLeft(texts: Texts, placesIn: PlacesIn, nextTurn: () => Promise<void>): Promise<PlacesLeft> {
  const left = new PlacesLeft();
  for (const [file, content] of texts) {
    if (content !== null) left.add(file, placesIn(content));
    await nextTurn();
  }
  return left;
}

/** Whether images are looked for in the same folder in every setting: nothing sets it but the top of the main document. */
async function haveImagesOneFolder(texts: Texts, mainFileId: string | null, nextTurn: () => Promise<void>): Promise<boolean> {
  let isSet = false;
  for (const [file, content] of texts) {
    const places = content === null ? [] : FOLDERS(content);
    await nextTurn();
    if (content === null || places.length === 0) continue;
    if (isSet || places.length > 1 || file !== mainFileId) return false;
    const [place] = places;
    const above = content.slice(0, content.lastIndexOf('\n', place) + 1);
    if (MAY_CHANGE.test(above) || !PLAIN_FOLDER.test(content.slice(above.length).split('\n', 1)[0].trimEnd())) return false;
    isSet = true;
  }
  return true;
}

/**
 * Asks a question.
 *
 * @param question - What somebody wants to know.
 * @param texts - Those of all files, null for one without.
 * @param mainFileId - The main file, or null when none is set.
 * @param nextTurn - Lets others have their turn.
 * @returns The question with all places that can have an answer.
 */
export async function openQuestion({ uses = NO_USES, ids = [] }: ProjectQuestion, texts: Texts, mainFileId: string | null, nextTurn: () => Promise<void>): Promise<OpenQuestion> {
  // Where a file asks for the old way to write things, cross references mean something else in each setting.
  const isOldWay = [...texts.values()].some((content) => content?.includes('compat-mode'));
  const idQuestions: IdQuestion[] = [];
  for (const { isAsked, isAskedLink, placesIn, titlesIn } of isOldWay ? [] : ids) idQuestions.push({ isAsked, isAskedLink, left: await placesLeft(texts, placesIn, nextTurn), titles: await placesLeft(texts, titlesIn, nextTurn) });
  return {
    uses: { isAsked: uses.isAsked, left: await placesLeft(texts, uses.placesIn, nextTurn), haveImagesOneFolder: uses.areImagesAsked === true && await haveImagesOneFolder(texts, mainFileId, nextTurn) },
    ids: isOldWay ? null : idQuestions,
  };
}

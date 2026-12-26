'use client';

import { createContext, useContext, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { RibbonTab } from './ribbon-tools';

/** What a person last chose in the editor's toolbar. */
export interface RibbonChoice {
  /** The tab whose tools show. */
  tab: RibbonTab;
  /** The tab to go back to when the cursor leaves a table and the Table tab goes with it. */
  beforeTable: RibbonTab;
  /** Whether a reader, who has no tabs, has the settings row open. */
  settingsOpen: boolean;
}

const FIRST_CHOICE: RibbonChoice = { tab: 'write', beforeTable: 'write', settingsOpen: false };

type RibbonChoiceState = readonly [RibbonChoice, Dispatch<SetStateAction<RibbonChoice>>];

const RibbonChoiceContext = createContext<RibbonChoiceState | null>(null);

/**
 * Keeps the toolbar's choice while files are opened one after the other: each file has an editor of its own, and its
 * toolbar would otherwise start at Write again.
 *
 * @param props - The part of the page that shows the editors.
 * @returns That part, sharing one choice.
 */
export function RibbonChoiceProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState(FIRST_CHOICE);
  // `useState` returns a new array each time, which would draw the toolbar again whenever the page renders.
  const state = useMemo<RibbonChoiceState>(() => [choice, setChoice], [choice]);
  return <RibbonChoiceContext.Provider value={state}>{children}</RibbonChoiceContext.Provider>;
}

/**
 * Reads the toolbar's choice: the one kept across files, or one of its own outside a {@link RibbonChoiceProvider}.
 *
 * @returns The choice and what changes it.
 */
export function useRibbonChoice(): RibbonChoiceState {
  const own = useState(FIRST_CHOICE);
  return useContext(RibbonChoiceContext) ?? own;
}

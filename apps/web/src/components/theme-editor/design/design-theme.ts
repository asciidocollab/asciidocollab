import type { SettingFact, ThemeSource } from '@asciidocollab/shared/theme';
import type { Settings } from '@/lib/theme-editing/setting-origin';
import type { SettingControlProperties } from '../controls/setting-control';

/** What every part of the Design view knows about the open theme and can do with it. */
export interface DesignTheme {
  /** Every setting by dotted name. */
  readonly settings: Settings;
  /** The settings of the moment, for what is worked out only when it is opened. It never changes, so a part of a row that has it is not drawn again with every change. */
  readonly currentSettings: () => Settings;
  /** Every setting there is, with those of the enabled extensions. */
  readonly facts: readonly SettingFact[];
  /** What the file says, and where. */
  readonly source: ThemeSource;
  /** The fonts, values and colours of the theme. */
  readonly theme: SettingControlProperties['theme'];
  /** Changes the file. */
  readonly onEdit: SettingControlProperties['onEdit'];
  /** Why nothing can be changed, or null. */
  readonly disabledReason: string | null;
  /**
   * Goes to a line of the file in the YAML view.
   *
   * @param line - 1-based line.
   */
  readonly onShowInYaml: (line: number) => void;
  /**
   * Tells assistive technology what an action did somewhere else than where the focus is.
   *
   * @param message - One sentence.
   */
  readonly announce: (message: string) => void;
}

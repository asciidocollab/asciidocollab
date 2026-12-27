/** @file Barrel for the feature 038 review-comments UI module (US1–US5). */

export {
  ReviewViewStateProvider,
  useReviewViewState,
  useReviewViewStateOptional,
  type ReviewViewState,
  type SelectedThread,
} from './view-state';
export { ReactionBar, type ReactionBarProperties } from './reaction-bar';
export { ReviewThreadCard, ReviewAvatar, type ReviewThreadCardProperties } from './thread-card';
export {
  CommentComposer,
  type CommentComposerProperties,
  type NewCommentComposerProperties,
  type ReplyComposerProperties,
} from './composer';
export { CommentRail, type CommentRailProperties, type PassageAnswer } from './comment-rail';
export { IncludeResolvedButton, ReviewFilterSelect, type IncludeResolvedProperties, type ReviewFilterControlProperties } from './review-filter-controls';
export { SuggestionCard, type SuggestionCardProperties } from './suggestion-card';
export { PendingActionCard, type PendingActionCardProperties, type PendingActionNotice } from './pending-action-card';
export { DecideAllDialog, type DecideAllDialogProperties, type DecideAllQuestion } from './decide-all-dialog';
export { SuggestionBulkBar, type SuggestionBulkBarProperties } from './suggestion-bulk-bar';
export type { SuggestionTarget } from './suggestion-composer';
export { HostedSuggestionNotice, SuggestionDecisionsProvider, useSuggestionDecisions } from './suggestion-decisions';
export { ReviewTaskControls, type ReviewTaskControlsProperties, type TaskMember } from './task-controls';
export {
  TaskPanel,
  type TaskPanelProperties,
  type TaskPanelDocument,
} from './task-panel';
export {
  DetachedTray,
  type DetachedTrayProperties,
  type DetachedTrayEntry,
} from './detached-tray';
export {
  DeleteItemAction,
  type DeleteItemActionProperties,
  BulkDeleteDocumentAction,
  type BulkDeleteDocumentActionProperties,
  ProjectBulkDeleteButton,
  type ProjectBulkDeleteButtonProperties,
} from './delete-controls';

// The `editor` lane, the browser composition root: the editable surface, chrome, and commands.

export * from './document-session.ts';
export { createPptxEditor } from './pptx-editor.ts';
export { textClipboardParagraphs } from './clipboard-rich.ts';
export { drawingClipboardPayload, DRAWING_CLIPBOARD_TYPES } from './clipboard-drawing.ts';
export type { ClipboardDrawingReader } from './clipboard-host.ts';
export type {
  FontMeasurementState,
  PptxEditorInstance,
  PptxEditorOptions,
} from './pptx-editor-types.ts';
export { readCommentThreads } from './comment-state.ts';
export { commentInitials } from './comment-authors.ts';
export {
  REVIEW_AUTHOR_SLOTS,
  reviewAuthorSlotColor,
  type ReviewAuthorInfo,
} from './review-authors.ts';
export {
  collaborationPort,
  resolveEditorModules,
  type CollaborationApplyResult,
  type CollaborationDocumentPort,
  type CollaborationFailure,
  type CollaborationFailureCode,
  type CollaborationIdentity,
  type CollaborationLocalSelection,
  type CollaborationLocalTransaction,
  type CollaborationModuleContribution,
  type CollaborationParticipant,
  type CollaborationRemoteSelection,
  type CollaborationSelectionMove,
  type CollaborationStatus,
  type CollaborationStatusSnapshot,
  type CollectReviewItems,
  type EditorCollaborationSession,
  type EditorModule,
  type EditorModuleRegistry,
  type ReviewDisplayMode,
  type ReviewItem,
  type ReviewItemKind,
  type ReviewModelInput,
  type ReviewModuleContribution,
} from './modules.ts';
export { safeParticipantColor } from './collaboration-presence.ts';
export {
  OPEN_FAILURE_MESSAGE_KEYS,
  copyOpenFailureReport,
  type OpenFailureCopy,
  COPY_RESULT_GAP_MS,
  openFailureKey,
  documentOpenFailure,
  openFailureReport,
  type OpenFailureReportContext,
  loadingSheetSize,
  sameLoadingSheetSize,
  shownOpenFailure,
  showsLoading,
  type LoadingSheetSize,
} from './loading.ts';
export { clampSlide } from './progressive-open.ts';
export {
  editorHostDocument,
  onEditorHostChange,
  focusSurfaceOf,
  repaintSurfaceOf,
  surfaceInputOf,
  surfaceRootOf,
} from './surface-registry.ts';
export {
  resetDevWarnings,
  warnAsChildChild,
  warnChromeSlotRun,
  warnBuiltInGroupSetting,
  warnDialogNeedsRenderer,
  warnDialogPart,
  warnMenuPart,
  warnDuplicatePane,
  warnOutsideRoot,
  warnPartOutsideCompound,
  warnInvalidFontItem,
  warnUnknownIcon,
  warnInvalidRailOrientation,
  warnDuplicateSlot,
  warnOpenFailureActions,
  warnSectionRenameUnheard,
  warnSlideSorterUnmounted,
  warnRibbonChild,
  warnSlotOutsideBar,
  warnUnknownGroupAnchor,
  warnUnknownSlot,
  warnReplacedControlSetting,
  warnIgnoredSlotAttributes,
  warnUnsupportedOverride,
  warnModulesChanged,
  churnWarning,
  sameModules,
  type MenuPartNames,
  type OpenFailureActionNames,
  type ToolbarPartNames,
} from './dev-warnings.ts';
export { ICON_PATHS } from './icon-paths.ts';
export {
  SHAPE_GALLERY,
  CROP_SHAPE_GALLERY,
  shapePreview,
  type ShapeCategory,
  type ShapePreview,
} from './shape-gallery.ts';
export { notesText } from '../automation/commands/notes-commands.ts';
export { sameParagraphFormat } from '../automation/commands/paragraph-format.ts';
export { UNDERLINE_STYLES, sameFontFormat } from '../automation/commands/font-format.ts';
export {
  BULLET_GALLERY,
  NUMBER_GALLERY,
  galleryKeyOf,
  sameBulletFormat,
  galleryFormat,
  type ListGalleryItem,
} from './bullet-format.ts';
export {
  canRequestCommentDraft,
  hasPaneListener,
  isPaneSlot,
  listenPaneRequests,
  type PaneRequest,
  paneListenersVersion,
  registerCommentDraft,
  requestCommentDraft,
  requestPane,
  visibleSidePanelTabs,
  subscribePaneListeners,
  takePaneRequest,
} from './pane-requests.ts';
export type { FindStep, PptxFind, ReplaceAllResult } from './find-session.ts';
export { findNotesMatch, onFindShown } from './find-session.ts';
export {
  exportSlidePng,
  exportSlideSvg,
  exportSlidesPngZip,
  type SlideImageOptions,
} from './export-image.ts';
export type { PicturesWait, PictureStatus } from './metafile-pictures.ts';
export type { TextInputKind } from './text-input.ts';
export { compile, type CommandContext, type CommandEffect } from './commands.ts';
export { CommandRefusal, OpBatch, type OpBatchOptions } from '../automation/commands/op-batch.ts';
export type * from '../contracts/index.ts';
export { deferFonts } from '../layout/defer-fonts.ts';
export { EditorFontError } from './editor-font-error.ts';
export { reportFontError, withFontOrigin, type EditorFontsOption } from './host-fonts.ts';

export { deckFontRequest } from './deck-font-request.ts';

export { admitFontConfiguration } from './host-fonts.ts';

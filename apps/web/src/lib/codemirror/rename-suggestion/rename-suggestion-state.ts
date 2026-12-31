import { ViewPlugin, Decoration, EditorView, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { StateField, type EditorState, type Extension } from '@codemirror/state';
import { isValidNewName } from '@asciidocollab/asciidoc-core';
import { isRenameInterrupted, type RenameSymbolInput, type RenameSymbolKind, type RenameSymbolResult, type FoundSymbolUsages } from '@/lib/api/projects';
import type { AppliedRefactor, DocumentRange, RenameSuggestion, SymbolKind } from './types';
import { isReadAnew, isReadThrough, projectIndexFacet, readingOfInSteps } from '@/lib/codemirror/document-reading';
import { isChangeOfOthers } from '@/lib/codemirror/others-changes';
import { withPauses } from '@/lib/steps';
import { ChangesSince } from './changes-since';
import { definitionAtCursor, definesInRange, nameInLine, nameWithoutNumber } from './rename-detector';
import { evaluateUsages, isEditedDefinition, isRewritableOccurrence, type UsageImpact } from './usage-lookup';
import { applyRename } from './apply-rename';
import { renameFailureMessage } from './rename-failure';
import { RenameSuggestionWidget } from './rename-suggestion-widget';
import {
  setSuggestionEffect,
  applyRequestEffect,
  confirmRequestEffect,
  dismissRequestEffect,
  undoRequestEffect,
  contentChangedRefreshEffect,
} from './rename-suggestion-effects';

/**
 * The rename-suggestion state machine (033): detection → 1s settle → project-wide usage lookup →
 * inline suggestion → one-click apply/undo, with the leave/return timing.
 *
 * A `StateField` holds the shown suggestion and provides the block widget below the definition; its
 * pure `update` also handles the synchronous transitions: it clears on a revert to the original or a
 * move to a different definition, and — once an offer is open — updates it in place as the author
 * keeps typing (rather than flashing it closed and re-opening after the next settle). The
 * `ViewPlugin` owns the mutable orchestration — baseline capture, the 1s settle and 5s leave timers,
 * the async project-wide lookup, and apply/undo — and only ever dispatches from timer/microtask
 * callbacks (never during an editor update). The apply reuses the existing project-wide
 * `renameSymbol` (no parallel path).
 */

/** Injected configuration — API access + editing context. Timers are overridable for tests. */
export interface RenameSuggestionConfig {
  /** Returns the current project id (read lazily so the extension stays stable). */
  getProjectId: () => string | undefined;
  /** Returns the current open file's node id. */
  getFileNodeId: () => string | undefined;
  /** Returns whether the author may edit — detection is skipped for read-only/observer editors. Defaults to editable. */
  getCanEdit?: () => boolean;
  /**
   * Injected project-wide usage search (the reused `findSymbolUsages`).
   *
   * @param projectId - The project to search.
   * @param name - The symbol name to find.
   * @param kind - Optional kind filter (anchor or attribute).
   * @returns The matching usages across the project, and whether that is all of them.
   */
  findSymbolUsages: (projectId: string, name: string, kind?: RenameSymbolKind) => Promise<FoundSymbolUsages>;
  /**
   * Injected project-wide rename (the reused `renameSymbol`).
   *
   * @param projectId - The project to refactor.
   * @param input - The rename request.
   * @returns The rename outcome.
   */
  renameSymbol: (projectId: string, input: RenameSymbolInput) => Promise<RenameSymbolResult>;
  /** Delay before a settled rename shows its suggestion. Default 1000ms. */
  settleMs?: number;
  /** Delay before a suggestion hides after the cursor leaves the definition. Default 5000ms. */
  leaveMs?: number;
  /** Debounce before a content-changed signal re-queries a visible suggestion's counts. Default 300ms. */
  refreshMs?: number;
}

/** The reused endpoints only distinguish anchor vs attribute; a heading rewrites its derived id. */
function toApiKind(kind: SymbolKind): RenameSymbolKind {
  return kind === 'attribute' ? 'attribute' : 'anchor';
}

/**
 * Name validity per kind (Principle IX), delegated to the server's authoritative validator in
 * `@asciidocollab/asciidoc-core` so the widget can never offer or block a rename the backend would
 * decide oppositely. A heading's derived id maps to the anchor kind, matching the rewrite path.
 */
function isValidName(kind: SymbolKind, name: string): boolean {
  return isValidNewName(toApiKind(kind), name);
}

/** Build the block-widget decoration for the shown suggestion (below its definition line). */
function buildDecoration(value: RenameSuggestion | null, state: EditorState): DecorationSet {
  if (!value) return Decoration.none;
  // Clamp: an async settle can produce an offer whose captured definitionRange predates a deletion
  // that shrank the document (a collaborator or a fast local delete during the usage lookup), so
  // `from` may exceed the current length. lineAt() would throw a RangeError inside this compute and
  // break the editor update; clamping renders the widget at the document end until the next edit
  // re-maps or clears it.
  const from = Math.min(value.candidate.definitionRange.from, state.doc.length);
  const line = state.doc.lineAt(from);
  const widget = new RenameSuggestionWidget({
    oldName: value.candidate.oldName,
    newName: value.candidate.newName,
    kind: value.candidate.kind,
    usageCount: value.usageCount,
    fileCount: value.fileCount,
    mayHaveMore: value.mayHaveMore,
    collision: value.collision,
    revalidating: value.revalidating,
    status: value.status,
    failure: value.failure,
    failureLeft: value.failureLeft,
    question: value.question,
    left: value.left,
  });
  return Decoration.set([Decoration.widget({ widget, block: true, side: 1 }).range(line.to)]);
}

/** Holds the suggestion currently rendered, provides its decoration, and clears it synchronously. */
export const suggestionField = StateField.define<RenameSuggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSuggestionEffect)) return effect.value;
    }
    if (!value) return value;

    let next = value;
    if (tr.docChanged) {
      const from = tr.changes.mapPos(value.candidate.definitionRange.from);
      const to = tr.changes.mapPos(value.candidate.definitionRange.to);
      next = { ...value, candidate: { ...value.candidate, definitionRange: { from, to } } };
    }

    if (tr.docChanged || tr.selection || isReadAnew(tr.startState, tr.state)) {
      // Synchronous transitions for a LIVE offer as the author keeps editing the definition. Merely
      // leaving (cursor off any definition) keeps it — the plugin's 5s leave timer clears that case
      // via an effect. An applied suggestion keeps its Undo affordance and is exempt from these
      // checks, and so is one that tells what an undo left, until the author picks a third name.
      const definition = definitionAtCursor(tr.state);
      if (definition) {
        const shownLine = tr.state.doc.lineAt(next.candidate.definitionRange.from).number;
        const line = tr.state.doc.lineAt(definition.range.from).number;
        // Moving to a different definition drops the current offer (live or applied) at once, but not a
        // list of places to look at: going there is what the author is asked to do.
        if (line !== shownLine) return next.status === 'unconfirmed' || next.left || next.failureLeft ? next : null;
        const { oldName, newName } = next.candidate;
        if (next.status === 'undone' && definition.name !== oldName && definition.name !== newName) {
          // Not when the cursor only went to another definition on the line, or someone else is typing.
          const retyped = tr.docChanged && definitionAtCursor(tr.startState)?.name !== definition.name;
          if (retyped) return null;
        }
        if (next.status === 'visible') {
          // Reverting to the original name leaves nothing to rename → drop the offer.
          if (definition.name === next.candidate.oldName) return null;
          // The author typed on to a *different* new name. Keep the dialog open and update it in
          // place — showing the current name and its range immediately, so Apply can never rewrite
          // references to a name the definition no longer carries — rather than flashing it closed
          // and re-opening after the next settle. Mark it `revalidating` (Apply blocked) and clear
          // `collision`: the previous name's collision flag is not authoritative for the new name, and
          // leaving it true would render a false "already exists" for a name never checked. The
          // plugin's re-run (armed by this same keystroke) refreshes both. `usageCount`/`fileCount`
          // track the invariant old name, so they stay valid.
          if (definition.name !== next.candidate.newName) {
            next = {
              ...next,
              candidate: { ...next.candidate, newName: definition.name, definitionRange: definition.range },
              collision: false,
              revalidating: true,
              // They were about the previous name.
              failure: undefined,
              question: undefined,
              isInterrupted: undefined,
            };
          }
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.compute([field], (state) => buildDecoration(state.field(field), state)),
});

/** The baseline captured when the author begins editing a definition. */
interface RenameInWork {
  kind: SymbolKind;
  oldName: string;
  /** The name at the start, which others can have changed since, or its number. Links can still have it. */
  firstName: string;
}

/** The same with what is needed to tell a rename from a name that others changed. */
interface Session extends RenameInWork {
  lastName: string;
  /** The definition's line number — the session identity; survives name edits, changes per definition. */
  line: number;
  /** The latest name that stayed the same for long enough to look for its usages. */
  askedName: string | null;
  /** The latest name of which it is known who gave it. */
  knownName: string;
  /** What was changed since it had that name. */
  since: ChangesSince;
  /** The project at that moment. Another one has other texts around the open file. */
  index: unknown;
}

/** The part of a session that says from when on changes are looked at. */
const startingAt = (state: EditorState, knownName: string): Pick<Session, 'knownName' | 'since' | 'index'> => ({ knownName, since: new ChangesSince(state.doc), index: state.facet(projectIndexFacet)() });

const DEFAULT_SETTLE_MS = 1000;
const DEFAULT_LEAVE_MS = 5000;
const DEFAULT_REFRESH_MS = 300;

function makePlugin(config: RenameSuggestionConfig) {
  const settleMs = config.settleMs ?? DEFAULT_SETTLE_MS;
  const leaveMs = config.leaveMs ?? DEFAULT_LEAVE_MS;
  const refreshMs = config.refreshMs ?? DEFAULT_REFRESH_MS;

  return ViewPlugin.fromClass(
    class {
      private session: Session | null = null;
      private settleTimer: ReturnType<typeof setTimeout> | null = null;
      private leaveTimer: ReturnType<typeof setTimeout> | null = null;
      private refreshTimer: ReturnType<typeof setTimeout> | null = null;
      private seq = 0;
      private dismissedName: string | null = null;
      private undo: AppliedRefactor['undo'] | null = null;
      /** Set on destroy so a late async callback never dispatches on a torn-down view. */
      private destroyed = false;
      /** Ends the work that is still going on then. */
      private readonly closed = new AbortController();
      /** True while an apply or undo is in flight, so a double-click cannot fire two renames. */
      private requesting = false;
      /** The new name of the offer that was accepted before it was known whether the definition still has it. */
      private accepted: string | null = null;
      /** Where the definition that the request is about stands by now, as the text moves meanwhile. */
      private requestRange: DocumentRange = { from: 0, to: 0 };
      /** The same for the definition that the latest lookup is about. */
      private lookupRange: DocumentRange = { from: 0, to: 0 };

      constructor(private readonly view: EditorView) {}

      update(update: ViewUpdate) {
        for (const tr of update.transactions) {
          for (const effect of tr.effects) {
            // Widget button requests arrive as effects; handle them in a microtask so the resulting
            // dispatch never runs while an update is in progress.
            if (effect.is(applyRequestEffect)) void Promise.resolve().then(() => this.apply());
            else if (effect.is(confirmRequestEffect)) void Promise.resolve().then(() => this.apply(this.view.state.field(suggestionField)?.question));
            else if (effect.is(dismissRequestEffect)) void Promise.resolve().then(() => this.dismiss());
            else if (effect.is(undoRequestEffect)) void Promise.resolve().then(() => this.runUndo());
            else if (effect.is(contentChangedRefreshEffect)) this.scheduleRefresh();
          }
        }
        if (update.docChanged) {
          const map = ({ from, to }: DocumentRange) => ({ from: update.changes.mapPos(from), to: update.changes.mapPos(to) });
          this.requestRange = map(this.requestRange);
          this.lookupRange = map(this.lookupRange);
        }
        const isOwn = !update.state.facet(isChangeOfOthers)();
        for (const { changes, docChanged, newDoc } of update.transactions) if (docChanged) this.session?.since.add(changes, newDoc, isOwn);
        const isFound = isReadAnew(update.startState, update.state) && definitionAtCursor(update.state) !== null;
        if (update.docChanged || update.selectionSet || isFound) this.track(update.state);
        if (this.accepted !== null && isReadThrough(update.state)) {
          const { accepted } = this;
          this.accepted = null;
          void Promise.resolve().then(() => {
            if (this.view.state.field(suggestionField)?.candidate.newName === accepted) return this.apply();
          });
        }
      }

      destroy() {
        this.destroyed = true;
        this.closed.abort();
        this.clearSettle();
        this.clearLeave();
        this.clearRefresh();
      }

      /**
       * A collaborator changed some project file. Debounce, then re-query the project-wide usage and
       * collision for a VISIBLE (non-applied) offer so its counts, collision, and suppression reflect
       * peers' live edits before Apply. An applied offer keeps its Undo affordance untouched.
       */
      private scheduleRefresh() {
        const shown = this.view.state.field(suggestionField);
        if (shown?.status !== 'visible') return;
        this.clearRefresh();
        this.refreshTimer = setTimeout(() => {
          this.refreshTimer = null;
          const current = this.view.state.field(suggestionField);
          if (current?.status !== 'visible') return;
          void this.evaluate({ ...current.candidate, firstName: current.candidate.oldName }, current.candidate.newName, current.candidate.definitionRange);
        }, refreshMs);
      }

      /** Manage the baseline session, the 1s settle timer, and the 5s leave timer. No dispatch here. */
      private track(state: EditorState) {
        // Read-only / observer editors never rename; a remote edit must not surface an offer to them.
        // If edit rights were lost while a LIVE offer was open, hide it too — not just cancel a pending
        // one — so a downgraded author cannot click Apply on a stale widget. An applied suggestion
        // keeps its Undo affordance (like every other clear path here); the undo write is separately
        // guarded in runUndo(). The clear is deferred to a microtask because `track` runs inside the
        // editor update, which may not dispatch.
        if (config.getCanEdit && !config.getCanEdit()) {
          this.clearSettle();
          this.clearLeave();
          if (this.view.state.field(suggestionField)) void Promise.resolve().then(() => this.clearLiveOffer());
          return;
        }
        const definition = definitionAtCursor(state);

        if (!definition) {
          this.clearSettle();
          // An applied suggestion keeps its Undo affordance until dismissed — it must not be hidden
          // by the leave timer. Nor may an offer whose rename is under way or has failed, or the author
          // would never read why. Only a live offer disappears after leaving.
          const shown = this.view.state.field(suggestionField);
          const mayHide = shown?.status === 'visible' && shown.failure === undefined && shown.question === undefined && !this.requesting;
          if (mayHide && !this.leaveTimer) {
            this.leaveTimer = setTimeout(() => {
              this.leaveTimer = null;
              this.setSuggestion(null);
            }, leaveMs);
          }
          return;
        }

        this.clearLeave(); // back on a definition → cancel any pending disappearance

        const line = state.doc.lineAt(definition.range.from).number;
        if (!this.session || this.session.line !== line) {
          this.session = { kind: definition.kind, oldName: definition.name, firstName: nameWithoutNumber(state, definition), lastName: definition.name, askedName: null, line, ...startingAt(state, definition.name) };
          this.dismissedName = null;
          this.clearSettle();
          return;
        }

        const newName = definition.name;
        if (newName === this.session.lastName) {
          // cursor moved, name unchanged → keep
          if (newName === this.session.knownName) this.takeAsKnown(this.session, state, newName);
          // The cursor may have left before anybody asked for the usages.
          const isAsked = [this.session.askedName, this.session.oldName, this.dismissedName].includes(newName);
          if (!isAsked && !this.settleTimer) this.waitToSettle(this.session, newName, definition.range);
          return;
        }
        this.session.lastName = newName;
        if (!this.session.since.hasOwn) {
          if (!this.takeFromOthers(this.session, state, newName)) return;
        } else if (!this.session.since.hasOthers && this.session.index === state.facet(projectIndexFacet)()) this.takeAsKnown(this.session, state, newName);

        if (newName === this.session.oldName) {
          this.clearSettle(); // reverted → the field clears the suggestion synchronously, unless it is for the first name
          if (this.view.state.field(suggestionField)) void Promise.resolve().then(() => this.clearLiveOffer());
          return;
        }
        if (newName === this.dismissedName) {
          // The author typed back to a name they already dismissed → no settle is armed to re-evaluate.
          // The field kept the offer open in-place (revalidating), so clear it here, otherwise it would
          // hang in "checking…" with Apply disabled forever. clearLiveOffer preserves an applied Undo.
          this.clearSettle();
          if (this.view.state.field(suggestionField)) void Promise.resolve().then(() => this.clearLiveOffer());
          return;
        }

        this.waitToSettle(this.session, newName, definition.range);
      }

      /** Looks for the usages of a name once it has stayed the same for a while. */
      private waitToSettle(session: Session, newName: string, seen: DocumentRange): void {
        this.clearSettle();
        this.settleTimer = setTimeout(() => {
          this.settleTimer = null;
          // Re-read the definition from the CURRENT state so its range reflects any edits (e.g. a
          // collaborator inserting lines above) that happened while the settle was pending.
          const current = definitionAtCursor(this.view.state);
          const range = current && current.name === newName ? current.range : seen;
          void this.settled(session, newName, range);
        }, settleMs);
      }

      /** Notes that it is known who gave a name. While the text is still being read, the changes may give yet another one. */
      private takeAsKnown(session: Session, state: EditorState, name: string): void {
        session.knownName = name;
        if (isReadThrough(state)) Object.assign(session, startingAt(state, name));
      }

      /**
       * Takes a name that only others gave, by another title or an attribute, say. That is no rename, but one that is
       * under way has to lead to the name the definition has by now. Tells whether there is one.
       */
      private takeFromOthers(session: Session, state: EditorState, name: string): boolean {
        const isUnderWay = session.oldName !== session.knownName;
        if (this.dismissedName === session.knownName) this.dismissedName = name;
        this.takeAsKnown(session, state, name);
        if (isUnderWay) return true;
        session.oldName = name;
        this.scheduleRefresh(); // an offer from before this session takes the name as well
        return false;
      }

      /** Finds out who gave the name where both did something, and then looks for its usages. */
      private async settled(session: Session, newName: string, range: DocumentRange) {
        session.askedName = newName;
        if (session.knownName !== newName) {
          const name = await this.nameWithoutOwn(session, range.from);
          // Typed on, or gone to another definition.
          if (this.destroyed || this.session !== session || session.lastName !== newName) return;
          const { state } = this.view;
          if (name === newName) {
            if (!this.takeFromOthers(session, state, newName) || this.dismissedName === newName) return;
          } else {
            // What others gave it is where the rename starts from: links to the name before lead to what they made by now.
            if (session.oldName === session.knownName) session.oldName = name ?? session.oldName;
            this.takeAsKnown(session, state, newName);
          }
        }
        await this.evaluate(session, newName, range);
      }

      /** The name the definition would have had nothing been changed here, or null where it would be none or that is unclear. */
      private async nameWithoutOwn({ kind, since }: Session, position: number): Promise<string | null> {
        if (since.isUnclear) return null;
        const { textOfOthers: text } = since;
        const place = since.placeWithoutOwn(Math.min(position, this.view.state.doc.length));
        const reading = kind === 'anchor' ? null : await withPauses(readingOfInSteps(this.view.state, text.toString()), this.closed.signal);
        return nameInLine(text, reading, place, kind);
      }

      /** After the settle, look up project-wide usages + collision and show or suppress the suggestion. */
      private async evaluate(session: RenameInWork, newName: string, lookedUpRange: DocumentRange) {
        // A momentarily-invalid name (mid-typing, or paused on an invalid intermediate) is not an
        // applyable rename; drop a live offer rather than leave it stuck showing an unapplyable name.
        if (!isValidName(session.kind, newName)) {
          this.clearLiveOffer();
          return;
        }
        const projectId = config.getProjectId();
        const fileNodeId = config.getFileNodeId();
        if (!projectId || !fileNodeId) return;

        const apiKind = toApiKind(session.kind);
        const seq = ++this.seq;
        this.lookupRange = lookedUpRange;
        let oldName = session.oldName;
        let impact: UsageImpact | null = null;
        let mayHaveMore = false;
        try {
          for (const name of new Set([session.oldName, session.firstName])) {
            if (name === newName) continue;
            const { usages, isComplete } = await config.findSymbolUsages(projectId, name, apiKind);
            if (this.destroyed || seq !== this.seq) return; // torn down, or a newer settle superseded this one
            // Where another definition has the first name by now, the links with it lead there.
            if (name !== session.oldName && usages.some((usage) => usage.kind === 'definition' && !isEditedDefinition(usage, fileNodeId, lookedUpRange))) continue;
            oldName = name;
            mayHaveMore = !isComplete;
            impact = evaluateUsages(usages, { targetFamily: apiKind, definitionFileNodeId: fileNodeId, definitionRange: lookedUpRange, isHeading: session.kind === 'heading' });
            if (!impact.suppressed) break;
          }
        } catch {
          // A failed lookup (rate limit / network) can't confirm the offer; clear a live one so it
          // does not hang in 'checking…'. The next edit re-arms detection. Only clear if THIS evaluate
          // still owns the offer — a newer settle may have superseded it and shown a valid one.
          if (!this.destroyed && seq === this.seq) this.clearUnconfirmedOffer();
          return;
        }
        if (impact === null || impact.suppressed) {
          // Nothing references the old name → nothing to refactor. Skip the collision lookup: it only
          // gates a suggestion that will not be shown, so firing it every settle just burns the
          // detection rate-limit budget. Never clear an applied offer's Undo affordance here.
          if (this.view.state.field(suggestionField)?.status === 'visible') this.setSuggestion(null);
          return;
        }

        let withNewName: FoundSymbolUsages;
        try {
          withNewName = await config.findSymbolUsages(projectId, newName, apiKind);
        } catch {
          // Couldn't confirm collision → don't leave the offer stuck in 'checking…', but only if this
          // evaluate still owns it (a newer settle may already have shown a valid offer).
          if (!this.destroyed && seq === this.seq) this.clearUnconfirmedOffer();
          return;
        }
        if (this.destroyed || seq !== this.seq) return;

        const definitionRange = this.lookupRange;

        // Re-validate: the definition must STILL read newName — the author may have reverted or kept
        // editing it during the async lookups. If it changed, the field has already updated the open
        // offer in place to the current name (and armed a fresh settle), so just bail WITHOUT clearing
        // it — clearing here would flash-close the very offer the field is keeping alive.
        const current = definitionAtCursor(this.view.state);
        if (current && current.name !== newName) return;

        // The definition may have been deleted during the lookups. Its range then holds something else, and
        // applying the offer would point every reference to a name that nothing defines.
        if (!current && !definesInRange(this.view.state, definitionRange, session.kind, newName)) {
          this.clearLiveOffer();
          return;
        }

        // Never overwrite an applied offer's Undo affordance with a fresh 'visible' offer (the author
        // may have kept editing the just-renamed definition, starting a new session mid-flight).
        // The outcome for another definition makes way, though.
        const shown = this.view.state.field(suggestionField);
        const { doc } = this.view.state;
        const lineOf = ({ from }: DocumentRange) => doc.lineAt(Math.min(from, doc.length)).number;
        if (shown && shown.status !== 'visible' && lineOf(shown.candidate.definitionRange) === lineOf(definitionRange)) return;

        // Only a definition the rename would actually rewrite is a real collision. A derived section id
        // that merely coincides with the new name (an unrelated `== New Title` in another file) is a
        // distinct section the rename never touches, so it is not a collision; an explicit `[[id]]`
        // anchor with that id IS (see isRewritableOccurrence).
        const collision = withNewName.usages.some(
          (u) =>
            u.kind === 'definition' &&
            isRewritableOccurrence(u, apiKind) &&
            !isEditedDefinition(u, fileNodeId, lookedUpRange),
        );
        this.setSuggestion({
          candidate: { kind: session.kind, oldName, newName, definitionRange, definitionFileNodeId: fileNodeId },
          usageCount: impact.usageCount,
          fileCount: impact.fileCount,
          ...((mayHaveMore || !withNewName.isComplete) && { mayHaveMore: true }),
          status: 'visible',
          collision,
          revalidating: false, // this lookup confirms usage + collision for the current name
          // A refresh of the same offer does not answer why its rename failed or what was asked, so that stays.
          ...(shown?.candidate.newName === newName && { failure: shown.failure, question: shown.question, isInterrupted: shown.isInterrupted }),
        });
      }

      /** Starts an apply or undo of a suggestion. */
      private beginRequest(suggestion: RenameSuggestion) {
        this.requesting = true; // in-flight lock: a second click must not fire a duplicate request
        this.requestRange = suggestion.candidate.definitionRange;
      }

      /** The suggestion a request was made for, with its definition where it stands by now. */
      private moved(suggestion: RenameSuggestion): RenameSuggestion {
        return { ...suggestion, candidate: { ...suggestion.candidate, definitionRange: this.requestRange } };
      }

      /** Apply via the reused endpoint, then switch the widget to its undo affordance. */
      private async apply(confirmed?: string) {
        const suggestion = this.view.state.field(suggestionField);
        // Block while revalidating: the author typed on to a new name whose usage/collision the
        // pending lookup has not yet re-confirmed, so `collision` is not authoritative for it yet.
        if (this.requesting || !suggestion || suggestion.collision || suggestion.revalidating) return;
        if (suggestion.status !== 'visible' && suggestion.status !== 'unconfirmed') return;
        // Edit rights may have been lost after the offer appeared — never write on the author's behalf.
        if (config.getCanEdit && !config.getCanEdit()) return;
        const projectId = config.getProjectId();
        if (!projectId) return;
        const { kind, oldName, newName, definitionFileNodeId } = suggestion.candidate;
        if (kind !== 'anchor' && !isReadThrough(this.view.state)) {
          this.accepted = newName;
          return;
        }
        // Re-validate before writing: if the cursor is on a definition that no longer reads newName,
        // the author edited or reverted it after the offer appeared, so applying would rewrite
        // references to a name the definition no longer carries. Drop the stale offer instead.
        if (suggestion.status === 'unconfirmed') {
          // This box stays while the author is elsewhere, so the definition itself is asked. It can still be undone.
          if (!definesInRange(this.view.state, suggestion.candidate.definitionRange, kind, newName)) {
            this.setSuggestion({ ...suggestion, failure: `The definition does not read “${newName}” any more.` });
            return;
          }
        } else {
          const current = definitionAtCursor(this.view.state);
          if (current && current.name !== newName) {
            this.setSuggestion(null);
            return;
          }
        }
        this.beginRequest(suggestion);
        this.clearLeave(); // the answer needs the offer on screen, wherever the cursor has gone
        if (suggestion.failure !== undefined) this.setSuggestion({ ...suggestion, failure: undefined, failureLeft: undefined });
        try {
          const { result, undo } = await applyRename({
            projectId,
            symbolKind: toApiKind(kind),
            renamedDefinitionIsSection: kind === 'heading',
            definitionFileNodeId,
            retry: suggestion.status === 'unconfirmed' || suggestion.isInterrupted === true,
            confirmed,
            oldName,
            newName,
            renameSymbol: config.renameSymbol,
          });
          if (this.destroyed) return;
          if (result.question !== undefined) {
            this.showAnswer(newName, { question: result.question });
            return;
          }
          // A heading rename is not reversible by the tool: it never retyped the heading, so an undo
          // would only rewrite references back to an id no heading carries (a dangling reference). Drop
          // the undo affordance for headings (the widget hides its button for `kind === 'heading'`).
          this.undo = kind === 'heading' ? null : undo;
          const left = result.warnings.length > 0 ? result.warnings : undefined;
          const offer = { ...this.moved(suggestion), failure: undefined, failureLeft: undefined, question: undefined };
          if (result.rewrittenFiles > 0) this.settle({ ...offer, status: 'applied', left });
          else if (left) {
            // A change that was not confirmed may have been made, so this can be undone as well as retried.
            this.settle({ ...offer, status: 'unconfirmed', failure: 'The rename could not be completed.', failureLeft: left });
          } else this.settle({ ...offer, status: 'unused' });
        } catch (error) {
          // The rewrite failed (git at work / name taken / network): keep the offer, say why, and let
          // the author retry or dismiss it, unless they have typed on to another name meanwhile.
          // What an earlier try left is still to be checked.
          this.showAnswer(newName, { failure: renameFailureMessage(error), failureLeft: suggestion.failureLeft, question: undefined, isInterrupted: suggestion.isInterrupted || isRenameInterrupted(error) });
        } finally {
          this.requesting = false;
        }
      }

      /** Says in the offer for a name why it was not renamed, unless the author has typed on to another one. */
      private showAnswer(newName: string, answer: Pick<RenameSuggestion, 'failure' | 'failureLeft' | 'question' | 'isInterrupted'>) {
        const shown = this.view.state.field(suggestionField);
        if (shown && (shown.status === 'visible' || shown.status === 'unconfirmed') && shown.candidate.newName === newName) this.setSuggestion({ ...shown, ...answer });
      }

      /** Ends the offer and shows its outcome, which stays until the author dismisses it. */
      private settle(suggestion: RenameSuggestion) {
        this.dismissedName = suggestion.candidate.newName; // a re-detected mismatch must not re-suggest this settled rename
        const { doc } = this.view.state;
        const { number } = doc.lineAt(Math.min(suggestion.candidate.definitionRange.from, doc.length));
        // The author may be typing the name of another definition by now, which gets its own offer.
        if (this.session?.line === number) {
          this.session = null;
          this.clearSettle();
        }
        // A leave timer armed before Apply (cursor left the definition, then the button was clicked)
        // must not fire and hide the applied Undo affordance.
        this.clearLeave();
        this.setSuggestion({ ...suggestion, revalidating: false });
      }

      private async runUndo() {
        // Undo is a project-wide write; a downgrade after Apply must not let an observer reverse it.
        if (config.getCanEdit && !config.getCanEdit()) return;
        const undo = this.undo;
        const suggestion = this.view.state.field(suggestionField);
        if (!undo || !suggestion || this.requesting) return;
        const { kind, oldName, newName, definitionRange } = suggestion.candidate;
        this.beginRequest(suggestion);
        try {
          const { rewrittenFiles, warnings } = await undo(definesInRange(this.view.state, definitionRange, kind, oldName));
          if (warnings.length > 0) {
            // Keep this.undo, so the author can try again for the places that are left.
            const renamed = this.moved(suggestion);
            this.setSuggestion(
              rewrittenFiles > 0 || suggestion.status === 'undone'
                ? { ...renamed, status: 'undone', failure: undefined, failureLeft: undefined, left: warnings }
                : { ...renamed, failure: 'The undo could not be completed.', failureLeft: warnings },
            );
            return;
          }
        } catch (error) {
          // Keep this.undo, so the author can read why and try again.
          const shown = this.view.state.field(suggestionField);
          if (shown && shown.status !== 'visible') this.setSuggestion({ ...shown, failure: renameFailureMessage(error) });
          return;
        } finally {
          this.requesting = false;
        }
        this.undo = null;
        // An offer for another definition may have taken the place of this one meanwhile.
        const shown = this.view.state.field(suggestionField)?.candidate;
        if (shown?.kind === kind && shown.oldName === oldName && shown.newName === newName) this.setSuggestion(null);
      }

      private dismiss() {
        const suggestion = this.view.state.field(suggestionField);
        if (suggestion) this.dismissedName = suggestion.candidate.newName;
        this.clearLeave();
        this.setSuggestion(null);
      }

      /** Clear a shown LIVE (non-applied) offer; an applied Undo affordance is preserved. */
      private clearLiveOffer() {
        const shown = this.view.state.field(suggestionField);
        if (shown?.status === 'visible') this.setSuggestion(null);
      }

      /**
       * Clear a live offer that a failed lookup could not confirm. One that shows why its rename failed
       * stays: its name was confirmed before, and the author has yet to retry or dismiss it.
       */
      private clearUnconfirmedOffer() {
        const shown = this.view.state.field(suggestionField);
        if (shown?.failure !== undefined && !shown.revalidating) return;
        this.clearLiveOffer();
      }

      private setSuggestion(value: RenameSuggestion | null) {
        if (this.destroyed || this.view.state.field(suggestionField) === value) return;
        this.view.dispatch({ effects: setSuggestionEffect.of(value) });
      }

      private clearSettle() {
        if (this.settleTimer) {
          clearTimeout(this.settleTimer);
          this.settleTimer = null;
        }
      }

      private clearLeave() {
        if (this.leaveTimer) {
          clearTimeout(this.leaveTimer);
          this.leaveTimer = null;
        }
      }

      private clearRefresh() {
        if (this.refreshTimer) {
          clearTimeout(this.refreshTimer);
          this.refreshTimer = null;
        }
      }
    },
  );
}

/** The complete rename-suggestion extension (state field + orchestration plugin). */
export function renameSuggestion(config: RenameSuggestionConfig): Extension {
  return [suggestionField, makePlugin(config)];
}

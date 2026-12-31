'use client';
import {
  Children,
  useState,
  useRef,
  useEffect,
  useId,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { RefreshCw, X } from 'lucide-react';
import { isDoubleClick } from '../ui/confirm-button';
import { useI18n } from '../ui/i18n';
import { ApiErrorNotice } from '../ui/api-error-notice';
import { ApiError } from '../../src/lib/api-client';
import { Attachments } from './attachments';
import {
  CommentList,
  UnsentHint,
  reportBlank,
  type CommentEdit,
} from './comment-list';
import {
  cardFields,
  cardFieldStatus,
  type CardField,
} from './card-field-status';
import type { Pending } from '../../src/realtime/socket-client';
import type { Snapshot, Command } from '../../src/realtime/protocol';
import { byPosition } from '../../src/realtime/board-reducer';
import { restoreCardDraft } from '../../src/drafts/restore';
import {
  saveDraft,
  removeDraft,
  type CardDraft,
  type DraftLease,
  type DraftFields,
  draftErrorMessage,
} from '../../src/drafts/store';
type Card = Snapshot['cards'][number];
type People = { id: string; name: string }[];

/** What this card's own creation and edits still waiting for the server set. */
function unconfirmedWrites(pending: Pending[], cardId: string) {
  const writes: {
    id: string;
    baseRevision: number;
    fields: Partial<DraftFields>;
  }[] = [];
  for (const { state, mutation } of pending) {
    const { command } = mutation;
    if (
      state === 'pending' &&
      (command.type === 'card.create' || command.type === 'card.update') &&
      command.payload.id === cardId
    )
      writes.push({
        id: mutation.clientMutationId,
        baseRevision: mutation.baseRevision,
        // The server trims titles.
        fields: { ...command.payload, title: command.payload.title?.trim() },
      });
  }
  return writes;
}
export function CardDialog({
  initial,
  state,
  readOnly: boardReadOnly,
  mutate: sendChange,
  close,
  people,
  reconnect,
  connectionStatus,
  connectionError,
  draftError,
  ownerId,
  canModerate = false,
  draftLease,
  restoredDraft,
  attention,
  attachmentsEnabled,
  pending,
  moveCard: sendMove,
  moveMessage,
}: {
  initial: Card;
  state: Snapshot;
  readOnly: boolean;
  mutate: (command: Command, base?: number) => Promise<boolean>;
  close: () => void;
  people: People;
  reconnect: () => void;
  connectionStatus: string;
  connectionError: string;
  draftError: string;
  ownerId: string;
  canModerate?: boolean;
  draftLease: DraftLease | null;
  restoredDraft?: CardDraft | null;
  attention?: ReactNode;
  attachmentsEnabled: boolean;
  pending: Pending[];
  moveCard: (
    command: Extract<Command, { type: 'card.move' }>,
  ) => Promise<boolean>;
  moveMessage: string;
}) {
  const { t } = useI18n();

  const dialog = useRef<HTMLDialogElement>(null);
  const closeGuard = useRef<HTMLDivElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const busyFocus = useRef<Element | null>(null);
  const focusVersion = useRef(0);
  const editFormId = useId();
  const [restored] = useState(() => {
    const current: DraftFields = {
      title: initial.title,
      description: initial.description,
      assigneeId: initial.assigneeId,
      dueDate: initial.dueDate,
    };
    return restoredDraft
      ? restoreCardDraft(restoredDraft, current)
      : { original: current, fields: current };
  });
  const [original, setOriginal] = useState(restored.original);
  const [draftId] = useState(() => restoredDraft?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(restored.fields.title);
  const [description, setDescription] = useState(restored.fields.description);
  const [assigneeId, setAssigneeId] = useState(
    restored.fields.assigneeId ?? '',
  );
  const [dueDate, setDueDate] = useState(restored.fields.dueDate ?? '');
  const [comment, setComment] = useState(restoredDraft?.comment ?? '');
  const [commentEdit, setCommentEdit] = useState<CommentEdit | null>(
    restoredDraft?.commentEdit ?? null,
  );
  const [showUnsent, setShowUnsent] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // An own change that is still unconfirmed can hide a teammate's newer value,
  // which must not count as seen.
  const [base] = useState(() =>
    Math.min(
      restoredDraft?.baseRevision ?? state.board.revision,
      ...unconfirmedWrites(pending, initial.id).map(
        ({ baseRevision }) => baseRevision,
      ),
    ),
  );
  const [busy, setBusy] = useState(false);
  // Changes that could not even be sent; the reason is at the top.
  const [refusals, setRefusals] = useState(0);
  const [openedDraftError] = useState(draftError);
  const [submittingFields, setSubmittingFields] = useState(false);
  const [beforeId, setBeforeId] = useState('');
  const [positionOpen, setPositionOpen] = useState(false);
  const movePending = useRef(false);
  const [saveStatus, setSaveStatus] = useState(
    restoredDraft ? 'Draft saved on this device.' : '',
  );
  // The last outcome of a draft write, repeated during routine autosaves so
  // the live region does not announce every keystroke.
  const [settledStatus, setSettledStatus] = useState(saveStatus);
  const writes = useRef(Promise.resolve());
  const nextDraft = useRef<CardDraft | 'remove' | null>(null);
  const latestDraft = useRef<CardDraft | null>(null);
  const writing = useRef(false);
  const comments = state.comments.filter((item) => item.cardId === initial.id);
  // An edit whose comment has since been deleted still holds unsent text.
  const commentEditDirty =
    commentEdit !== null &&
    commentEdit.body !==
      comments.find((item) => item.id === commentEdit.id)?.body;
  const dirty =
    title !== original.title ||
    description !== original.description ||
    (assigneeId || null) !== original.assigneeId ||
    (dueDate || null) !== (original.dueDate || null) ||
    comment !== '' ||
    commentEditDirty;
  const currentCard =
    state.cards.find((card) => card.id === initial.id) ?? initial;
  // A teammate can archive the card meanwhile. The user's own archive closes
  // the dialog, so it changes nothing here first.
  const archived =
    currentCard.archived &&
    !pending.some(
      ({ state, mutation: { command } }) =>
        state === 'pending' &&
        command.type === 'card.archive' &&
        command.payload.id === initial.id,
    );
  const readOnly = boardReadOnly || archived;
  const [openedReadOnly] = useState(boardReadOnly);
  const closedToEdits = boardReadOnly && !openedReadOnly;
  // Until these are confirmed there is no revision a further edit could name
  // without conflicting with them.
  const held = unconfirmedWrites(pending, initial.id).length > 0;
  const awaited = useRef<ReturnType<typeof unconfirmedWrites>>([]);
  /**
   * The revision an edit of these fields starts from: the current one while the
   * card still holds what the form started with, so that the user's own earlier
   * changes cannot conflict, and otherwise the one the form was opened at.
   */
  const baseOf = (fields: readonly CardField[]) =>
    fields.every(
      (field) => (currentCard[field] || null) === (original[field] || null),
    )
      ? state.board.revision
      : base;
  const connecting =
    connectionStatus === 'Connecting' || connectionStatus === 'Syncing';
  const draftStatus = !dirty
    ? ''
    : (saveStatus === 'Saving draft on this device…' && settledStatus) ||
      saveStatus ||
      'Draft storage is unavailable. Keep this tab open or copy your edits.';
  const draftFailed = ![
    '',
    'Saving draft on this device…',
    'Draft saved on this device.',
  ].includes(draftStatus);
  const fieldStatusId = (field: CardField) => `${editFormId}-${field}-status`;
  function fieldStatus(field: CardField, value: string | null) {
    const status = cardFieldStatus({
      field,
      value,
      original: original[field],
      current: currentCard,
      pending,
      busy: submittingFields,
      saveStatus,
    });
    // The settled state is the normal case; only say it to screen readers and
    // use the visible line for drafts, pending saves and conflicts. Its space
    // is always kept, so the fields below stay still while someone types.
    return (
      <span
        id={fieldStatusId(field)}
        className="-mt-1 block min-h-4 text-xs font-normal text-muted"
      >
        <span
          className={
            status === 'Server-confirmed value.' ? 'sr-only' : undefined
          }
        >
          {t(status)}
        </span>
      </span>
    );
  }
  useEffect(() => {
    const writes = unconfirmedWrites(pending, initial.id);
    const confirmed: Partial<DraftFields> = {};
    for (const { id, fields } of awaited.current)
      if (!pending.some((item) => item.mutation.clientMutationId === id))
        for (const field of cardFields)
          // A newer value from a teammate has to be seen first.
          if (
            fields[field] !== undefined &&
            fields[field] === currentCard[field]
          )
            Object.assign(confirmed, { [field]: fields[field] });
    awaited.current = writes;
    if (Object.keys(confirmed).length === 0) return;
    // An own change confirmed while the dialog is open, such as one retried
    // from here, is what the form continues from.
    setOriginal((previous) => ({ ...previous, ...confirmed }));
    const follow =
      (field: CardField) =>
      (value: string): string =>
        field in confirmed && (value || null) === (original[field] || null)
          ? (confirmed[field] ?? '')
          : value;
    setTitle(follow('title'));
    setDescription(follow('description'));
    setAssigneeId(follow('assigneeId'));
    setDueDate(follow('dueDate'));
  }, [pending, currentCard, initial.id, original]);
  useEffect(() => {
    const draft: CardDraft = {
      kind: 'card',
      version: 1,
      id: draftId,
      ownerId,
      boardId: state.board.id,
      cardId: initial.id,
      baseRevision: base,
      original,
      fields: {
        title,
        description,
        assigneeId: assigneeId || null,
        dueDate: dueDate || null,
      },
      comment,
      ...(commentEditDirty && commentEdit ? { commentEdit } : {}),
      updatedAt: Date.now(),
    };
    latestDraft.current = draft;
    if (readOnly) return;
    if (!draftLease) return;
    setSaveStatus('Saving draft on this device…');
    nextDraft.current = dirty ? draft : 'remove';
    if (writing.current) return;
    writing.current = true;
    let stored = false;
    const next = writes.current
      .catch(() => {})
      .then(async () => {
        try {
          while (nextDraft.current) {
            const latest = nextDraft.current;
            nextDraft.current = null;
            if (latest === 'remove') await removeDraft(draftLease, draftId);
            else await saveDraft(draftLease, latest);
            stored = latest !== 'remove';
          }
        } finally {
          writing.current = false;
        }
      });
    writes.current = next;
    void next
      .then(() => {
        if (nextDraft.current) return;
        setSaveStatus('Draft saved on this device.');
        setSettledStatus(stored ? 'Draft saved on this device.' : '');
      })
      .catch((error) => {
        setSaveStatus(draftErrorMessage(error));
        setSettledStatus(draftErrorMessage(error));
      });
  }, [
    title,
    description,
    assigneeId,
    dueDate,
    comment,
    commentEdit,
    commentEditDirty,
    dirty,
    readOnly,
    draftLease,
    draftId,
    ownerId,
    state.board.id,
    initial.id,
    base,
    original,
  ]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty && saveStatus !== 'Draft saved on this device.')
        event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty, saveStatus]);
  useEffect(() => {
    const content = dialog.current?.querySelector<HTMLElement>(
      '.card-detail-content',
    );
    if (!content) return;
    function revealField(event: FocusEvent) {
      const version = (focusVersion.current += 1);
      const field = event.composedPath().find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement &&
          // A finished upload returns focus to the file input without scrolling.
          target.matches('input:not([type="file"]), select, textarea'),
      );
      if (!field) return;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (version !== focusVersion.current || !field.isConnected) return;
          const bounds = field.getBoundingClientRect();
          const viewport = content!.getBoundingClientRect();
          if (
            bounds.top < viewport.top + 12 ||
            bounds.bottom > viewport.bottom - 12
          )
            field.scrollIntoView({
              block: 'center',
              inline: 'nearest',
              behavior: 'instant',
            });
        }),
      );
    }
    // WebKit date editors can emit focus without React's delegated focusin.
    content.addEventListener('focus', revealField, true);
    return () => {
      focusVersion.current += 1;
      content.removeEventListener('focus', revealField, true);
    };
  }, []);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.showModal();
    dialog.current
      ?.querySelector<HTMLButtonElement>('[data-card-dialog-close]')
      ?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
      // A card that changed column has a new button.
      else
        (
          document.querySelector<HTMLElement>(
            `[data-card-open="${initial.id}"]`,
          ) ?? document.querySelector<HTMLElement>('[data-board-heading]')
        )?.focus();
    };
  }, [initial.id]);
  // Controls that were disabled or removed have dropped focus out of the modal.
  useEffect(() => {
    if (busy) return;
    const previous = busyFocus.current;
    busyFocus.current = null;
    if (document.activeElement !== document.body) return;
    if (previous instanceof HTMLElement && previous.isConnected)
      previous.focus();
    else
      dialog.current
        ?.querySelector<HTMLElement>('[data-card-dialog-close]')
        ?.focus();
  }, [busy, readOnly, confirmClose]);
  // Someone writing a comment may have scrolled past the place for notices.
  const notices =
    Children.count(attention) +
    Number(archived) +
    Number(closedToEdits) +
    refusals;
  const seenNotices = useRef(notices);
  useEffect(() => {
    // Focus returns to the control in use first, which may scroll down again.
    if (busy) return;
    const added = notices > seenNotices.current;
    seenNotices.current = notices;
    const content = dialog.current?.querySelector('.card-detail-content');
    if (!content || !added) return;
    // Not after all to the field that has just been given focus.
    focusVersion.current += 1;
    content.scrollTop = 0;
  }, [notices, busy]);
  useEffect(() => {
    if (confirmClose) closeGuard.current?.focus();
  }, [confirmClose]);
  // Sending the text settles the question too.
  useEffect(() => {
    if (!dirty && !busy) setConfirmClose(false);
  }, [dirty, busy]);
  /** Why the buttons beside it do not work yet; it takes no space of its own. */
  function heldStatus(className = '') {
    return (
      <p
        role="status"
        className={`min-w-0 flex-1 self-center text-xs text-muted ${className}`}
      >
        {held && !busy && t('Waiting for server confirmation.')}
      </p>
    );
  }
  async function countRefusal(change: Promise<boolean>) {
    const sent = await change;
    if (!sent) setRefusals((count) => count + 1);
    return sent;
  }
  const mutate = (...change: Parameters<typeof sendChange>) =>
    countRefusal(sendChange(...change));
  const moveCard = (...move: Parameters<typeof sendMove>) =>
    countRefusal(sendMove(...move));
  function startBusy() {
    busyFocus.current = document.activeElement;
    setBusy(true);
  }
  function requestClose() {
    if (busy) return;
    if (dirty) {
      if (!confirmClose) returnFocus.current = document.activeElement;
      setConfirmClose(true);
    } else close();
  }
  function continueEditing() {
    setConfirmClose(false);
    const content = dialog.current?.querySelector('.card-detail-content');
    const previous = returnFocus.current;
    if (
      previous instanceof HTMLElement &&
      previous !== dialog.current &&
      previous !== content &&
      dialog.current?.contains(previous)
    )
      previous.focus();
    else
      dialog.current
        ?.querySelector<HTMLElement>('[data-card-dialog-close]')
        ?.focus();
  }
  function containTabFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (
      event.key !== 'Tab' ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const controls = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, [tabindex]',
      ),
    ].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(':disabled') &&
        !element.closest('[inert]') &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== 'hidden',
    );
    const destination = event.shiftKey ? controls.at(-1) : controls[0];
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    // Native modal inertness protects the page, but Chromium can otherwise
    // leave the document after the last control. Wrap only at the boundary;
    // keep native keyboard navigation within date/select/file controls.
    if (destination && document.activeElement === boundary) {
      event.preventDefault();
      destination.focus();
    }
  }
  async function discardAndClose() {
    startBusy();
    await writes.current.catch(() => {});
    // The user gave the text up, so a failed delete must not keep the dialog
    // open. Changing accounts has already deleted the draft; otherwise it
    // expires or can be discarded from the board.
    if (draftLease) await removeDraft(draftLease, draftId).catch(() => {});
    close();
    setBusy(false);
  }
  async function keepAndClose() {
    startBusy();
    try {
      if (!draftLease) throw new Error('Storage unavailable');
      await writes.current.catch(() => {});
      // Another tab may have discarded the stored copy since the last write.
      if (dirty && latestDraft.current)
        await saveDraft(draftLease, {
          ...latestDraft.current,
          updatedAt: Date.now(),
        });
      close();
    } catch (error) {
      setSaveStatus(draftErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      onKeyDown={containTabFocus}
      onClose={() => {
        // Browsers let a page cancel only one close request per user
        // activation, so a second Escape closes the dialog natively.
        if (busy || dirty) dialog.current?.showModal();
        requestClose();
        closeGuard.current?.focus();
      }}
      onCancel={(event) => {
        // A dismissed file picker also bubbles a cancel event.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        requestClose();
      }}
      aria-labelledby="card-dialog-title"
      className="motion-dialog card-detail-dialog m-auto max-h-[calc(100dvh_-_1rem)] w-[calc(100%_-_1rem)] max-w-xl overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-float backdrop:bg-black/40 open:flex open:flex-col lg:max-w-4xl"
    >
      <div className="card-detail-content min-h-0 overflow-auto p-5 sm:p-7">
        <div className="flex items-center gap-1 border-b border-border pb-3">
          <h2 id="card-dialog-title" className="eyebrow mr-auto">
            {t('CARD DETAILS')}
          </h2>
          <span className="badge mr-1">{t(connectionStatus)}</span>
          {/* Reconnecting stays reachable while "Connected": a session that
              expired elsewhere only shows up on the next message. */}
          <button
            type="button"
            className="icon-button"
            aria-label={t('Reconnect board')}
            title={t('Reconnect board')}
            onClick={() => {
              if (!connecting) reconnect();
            }}
            // Disabling it would drop focus out of the dialog.
            aria-disabled={connecting}
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
          <button
            className="icon-button"
            data-card-dialog-close
            aria-label={t('Close card')}
            onClick={requestClose}
            disabled={busy}
          >
            <X size={20} />
          </button>
        </div>
        {/* The routine status fits the gap above the title, so the fields do
            not move when the first character is typed. */}
        <p
          role="status"
          aria-label={t('Draft status')}
          className={
            draftFailed
              ? 'notice attention my-4'
              : 'min-h-7 py-1.5 text-xs text-muted'
          }
        >
          {t(draftStatus)}
        </p>
        {(connectionError || connectionStatus === 'Access expired') && (
          <ApiErrorNotice
            error={
              connectionStatus === 'Access expired'
                ? new ApiError(connectionError, 401, 'UNAUTHENTICATED')
                : connectionError
            }
            className="mb-4"
          />
        )}
        {draftError && draftError !== draftStatus && (
          <p
            // Announced again for every change it stops, but not on opening.
            key={refusals}
            role={
              refusals > 0 || draftError !== openedDraftError
                ? 'alert'
                : undefined
            }
            className="notice attention mb-4"
          >
            {t(draftError)}
          </p>
        )}
        {archived && !busy && (
          <p role="status" className="notice attention mb-4">
            {t(
              'This card was archived. It can be restored from Archived cards.',
            )}
          </p>
        )}
        {closedToEdits && (
          <p role="status" className="notice attention mb-4">
            {t(
              state.board.archived
                ? 'This board is archived. Its history and files remain available read-only.'
                : 'You can view this board, but your role does not allow editing.',
            )}
          </p>
        )}
        {attention}
        {confirmClose && (
          <div
            ref={closeGuard}
            role="alert"
            tabIndex={-1}
            className="notice attention mb-4 space-y-3"
          >
            <p>{t('Keep your edits on this device before closing?')}</p>
            <div className="flex flex-wrap gap-3">
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void keepAndClose()}
              >
                {t('Keep draft and close')}
              </button>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void discardAndClose()}
              >
                {t('Discard and close')}
              </button>
              <button
                className="text-control"
                disabled={busy}
                onClick={continueEditing}
              >
                {t('Continue editing')}
              </button>
            </div>
          </div>
        )}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div className="min-w-0">
            <form
              id={editFormId}
              className="space-y-2.5"
              onSubmit={async (e) => {
                e.preventDefault();
                const payload: {
                  id: string;
                  title?: string;
                  description?: string;
                  assigneeId?: string | null;
                  dueDate?: string | null;
                } = { id: initial.id };
                if (title !== original.title) payload.title = title.trim();
                if (description !== original.description)
                  payload.description = description;
                if ((assigneeId || null) !== original.assigneeId)
                  payload.assigneeId = assigneeId || null;
                if ((dueDate || null) !== (original.dueDate || null))
                  payload.dueDate = dueDate || null;
                if (busy || held) return;
                const changed = cardFields.filter((field) => field in payload);
                if (changed.length === 0) {
                  if (!dirty) {
                    requestClose();
                    return;
                  }
                  setShowUnsent(true);
                  (commentEditDirty
                    ? dialog.current?.querySelector<HTMLElement>(
                        '[data-comment-editor]',
                      )
                    : commentField.current
                  )?.focus();
                  return;
                }
                startBusy();
                setSubmittingFields(true);
                try {
                  if (
                    await mutate(
                      { type: 'card.update', payload },
                      baseOf(changed),
                    )
                  ) {
                    // The socket queue is durable before clearing the form draft.
                    await writes.current;
                    if (comment === '' && !commentEditDirty) {
                      if (draftLease) await removeDraft(draftLease, draftId);
                      close();
                    } else {
                      if (draftLease)
                        await saveDraft(draftLease, {
                          kind: 'card',
                          version: 1,
                          id: draftId,
                          ownerId,
                          boardId: state.board.id,
                          cardId: initial.id,
                          baseRevision: base,
                          original: {
                            title,
                            description,
                            assigneeId: assigneeId || null,
                            dueDate: dueDate || null,
                          },
                          fields: {
                            title,
                            description,
                            assigneeId: assigneeId || null,
                            dueDate: dueDate || null,
                          },
                          comment,
                          ...(commentEditDirty && commentEdit
                            ? { commentEdit }
                            : {}),
                          updatedAt: Date.now(),
                        });
                      close();
                    }
                  }
                } catch (error) {
                  setSaveStatus(draftErrorMessage(error));
                } finally {
                  setSubmittingFields(false);
                  setBusy(false);
                }
              }}
            >
              <label className="field">
                <span className="sr-only">{t('Title')}</span>
                <input
                  className="rounded-none border-0 border-b border-border bg-transparent px-0 pt-0 pb-2 text-2xl font-semibold tracking-tight sm:text-2xl"
                  aria-label={t('Title')}
                  aria-describedby={fieldStatusId('title')}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  pattern=".*\S.*"
                  maxLength={160}
                  readOnly={readOnly}
                  disabled={busy}
                />
                {fieldStatus('title', title)}
              </label>
              <label className="field">
                {t('Description')}
                <textarea
                  aria-label={t('Description')}
                  aria-describedby={fieldStatusId('description')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={10000}
                  readOnly={readOnly}
                  disabled={busy}
                />
                {fieldStatus('description', description)}
              </label>
              <div className="grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
                <label className="field">
                  {t('Assignee')}
                  <select
                    aria-label={t('Assignee')}
                    aria-describedby={fieldStatusId('assigneeId')}
                    disabled={readOnly || busy}
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                  >
                    <option value="">{t('Unassigned')}</option>
                    {assigneeId && !people.some((p) => p.id === assigneeId) && (
                      <option value={assigneeId}>{t('Former member')}</option>
                    )}
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {fieldStatus('assigneeId', assigneeId || null)}
                </label>
                <label className="field">
                  {t('Due date')}
                  <input
                    type="date"
                    aria-label={t('Due date')}
                    aria-describedby={fieldStatusId('dueDate')}
                    // Date inputs otherwise take years of up to six digits.
                    max="9999-12-31"
                    readOnly={readOnly}
                    disabled={busy}
                    value={dueDate}
                    onChange={(e) => {
                      if (!e.target.validity.rangeOverflow)
                        setDueDate(e.target.value);
                    }}
                  />
                  {fieldStatus('dueDate', dueDate || null)}
                </label>
              </div>
              {!readOnly && (
                <div className="flex flex-wrap justify-between gap-3">
                  <button
                    type="submit"
                    className="button card-desktop-save"
                    disabled={busy || held}
                  >
                    {t('Save changes')}
                  </button>
                  {heldStatus('max-sm:hidden')}
                  <button
                    ref={archiveButton}
                    type="button"
                    className="text-control text-sm text-destructive"
                    disabled={busy || held}
                    onClick={async (event) => {
                      if (!confirmArchive) {
                        setConfirmArchive(true);
                        return;
                      }
                      if (isDoubleClick(event)) return;
                      if (
                        await mutate(
                          { type: 'card.archive', payload: { id: initial.id } },
                          baseOf(cardFields),
                        )
                      )
                        // Only queued so far: a rejected archive must not
                        // have cost the user their unsaved text.
                        await (dirty ? keepAndClose() : discardAndClose());
                    }}
                  >
                    {t(
                      confirmArchive ? 'Confirm archive card' : 'Archive card',
                    )}
                  </button>
                  {confirmArchive && (
                    <button
                      type="button"
                      className="text-control"
                      onClick={() => {
                        setConfirmArchive(false);
                        archiveButton.current?.focus();
                      }}
                    >
                      {t('Cancel')}
                    </button>
                  )}
                </div>
              )}
            </form>
            {!readOnly && (
              <section
                className="mt-6 space-y-3 border-t border-border pt-5"
                aria-label={t('Move without dragging')}
              >
                <label className="field sm:flex-row sm:items-center sm:gap-3 sm:[&>select]:flex-1">
                  {t('Move to')}
                  <select
                    value={
                      state.cards.find((c) => c.id === initial.id)?.columnId ??
                      initial.columnId
                    }
                    disabled={busy}
                    onChange={(e) => {
                      setBeforeId('');
                      void moveCard({
                        type: 'card.move',
                        payload: {
                          id: initial.id,
                          columnId: e.target.value,
                          beforeId: null,
                        },
                      });
                    }}
                  >
                    {[...state.columns].sort(byPosition).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="text-control text-sm text-primary underline underline-offset-4"
                  aria-expanded={positionOpen}
                  onClick={() => setPositionOpen((value) => !value)}
                >
                  {t('Choose position in column')}
                </button>
                {positionOpen && (
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (busy || movePending.current) return;
                      const columnId =
                        state.cards.find((card) => card.id === initial.id)
                          ?.columnId ?? initial.columnId;
                      movePending.current = true;
                      startBusy();
                      try {
                        await moveCard({
                          type: 'card.move',
                          payload: {
                            id: initial.id,
                            columnId,
                            beforeId: beforeId || null,
                          },
                        });
                      } finally {
                        movePending.current = false;
                        setBusy(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <label className="field">
                      {t('Position')}
                      <select
                        value={beforeId}
                        onChange={(event) => setBeforeId(event.target.value)}
                        disabled={busy}
                      >
                        <option value="">{t('End of column')}</option>
                        {state.cards
                          .filter(
                            (card) =>
                              !card.archived &&
                              card.id !== initial.id &&
                              card.columnId ===
                                (state.cards.find(
                                  (item) => item.id === initial.id,
                                )?.columnId ?? initial.columnId),
                          )
                          .sort(byPosition)
                          .map((card) => (
                            <option key={card.id} value={card.id}>
                              {t('Before {title}', { title: card.title })}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button
                      className="button secondary"
                      type="submit"
                      disabled={busy}
                      aria-busy={busy}
                    >
                      {t('Move card')}
                    </button>
                  </form>
                )}
                <p
                  role="status"
                  aria-label={t('Card movement')}
                  className="text-sm wrap-anywhere text-muted"
                >
                  {moveMessage}
                </p>
              </section>
            )}
          </div>
          <div className="min-w-0 lg:border-l lg:border-border lg:pl-8">
            <section className="mt-8 border-t border-border pt-6 lg:mt-0 lg:border-t-0 lg:pt-0">
              <h2
                className="font-semibold"
                tabIndex={-1}
                data-conversation-heading
              >
                {t('Conversation')}
              </h2>
              <CommentList
                comments={comments}
                people={people}
                userId={ownerId}
                canModerate={canModerate}
                readOnly={readOnly}
                busy={busy}
                pending={pending}
                revision={state.board.revision}
                edit={commentEdit}
                onEdit={setCommentEdit}
                showUnsent={showUnsent}
                submit={async (command, baseRevision) => {
                  if (busy) return false;
                  startBusy();
                  try {
                    const sent = await mutate(command, baseRevision);
                    if (sent) setShowUnsent(false);
                    return sent;
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              {readOnly && comment && (
                <label className="field">
                  {t('Unsent comment')}
                  <textarea
                    aria-label={t('Unsent comment')}
                    value={comment}
                    readOnly
                  />
                </label>
              )}
              {!readOnly && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (busy) return;
                    if (!comment.trim()) {
                      if (commentField.current)
                        reportBlank(
                          commentField.current,
                          t('Enter some text.'),
                        );
                      return;
                    }
                    // Ready for the next comment once this one is on its way.
                    commentField.current?.focus();
                    startBusy();
                    if (
                      await mutate({
                        type: 'comment.create',
                        payload: {
                          id: crypto.randomUUID(),
                          cardId: initial.id,
                          body: comment,
                        },
                      })
                    ) {
                      setComment('');
                      setShowUnsent(false);
                    }
                    setBusy(false);
                  }}
                >
                  <label className="field">
                    {t('Add a comment')}
                    <textarea
                      ref={commentField}
                      aria-label={t('Add a comment')}
                      name="body"
                      required
                      maxLength={2000}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button
                      type="submit"
                      className="button secondary"
                      disabled={busy}
                    >
                      {t('Post comment')}
                    </button>
                    {showUnsent && comment && <UnsentHint />}
                  </div>
                </form>
              )}
            </section>
            <Attachments
              cardId={initial.id}
              items={state.attachments}
              references={state.attachmentReferences}
              readOnly={readOnly}
              enabled={attachmentsEnabled}
            />
          </div>
        </div>
      </div>
      {!readOnly && (
        <div className="card-mobile-actions flex shrink-0 gap-3 border-t border-border bg-surface px-5 pt-3 sm:hidden">
          <button
            type="submit"
            form={editFormId}
            className="button"
            disabled={busy || held}
          >
            {t('Save changes')}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={requestClose}
            disabled={busy}
          >
            {t('Cancel')}
          </button>
          {heldStatus()}
        </div>
      )}
    </dialog>
  );
}

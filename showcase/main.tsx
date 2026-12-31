import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import { LanguageSelect, LocaleProvider, useI18n } from '../components/ui/i18n';
import { ThemeToggle } from '../components/ui/theme';
import { parseTheme, themeCookie } from '../components/ui/theme-cookie';
import { BrandMark } from '../components/ui/brand-mark';
import { SkipLink } from '../components/ui/skip-link';
import { CollaborationStory } from '../components/collaboration-story';
import { localeCookie, parseLocale, translate } from '../src/i18n/messages';
import { applyEvent } from '../src/realtime/board-reducer';
import { prepareMutation, ConflictError } from '../src/realtime/mutations';
import {
  commandSchema,
  type Command,
  type Snapshot,
} from '../src/realtime/protocol';
import { matchesCard, localToday } from '../src/realtime/card-filters';
import { fixture, people } from './fixture';
import { RecordedCollaboration } from './recordings';
import '../app/globals.css';

function CardModal({
  children,
  close,
  label,
}: {
  children: React.ReactNode;
  close: () => void;
  label: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.showModal();
    // Unmounting an open dialog skips the browser's own focus restoration.
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
      else document.querySelector<HTMLElement>('[data-board-heading]')?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      onClose={close}
      aria-label={label}
      className="motion-dialog m-auto max-h-11/12 w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-panel border border-border bg-surface p-6 text-foreground backdrop:bg-black/40"
    >
      {children}
    </dialog>
  );
}

const invalidDraft = 'Check the title and date before saving.';

function Showcase() {
  const { t, errorText, locale } = useI18n();
  const [state, setState] = useState(fixture);
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [archived, setArchived] = useState(false);
  const [draft, setDraft] = useState<{
    card: Snapshot['cards'][number];
    original: Snapshot['cards'][number];
    base: number;
  } | null>(null);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const dialogTop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The reason appears there, while the save button is often scrolled below.
    dialogTop.current?.scrollIntoView({ block: 'nearest' });
  }, [refusals]);
  const [activity, setActivity] = useState<string[]>([]);
  useEffect(() => {
    document.title = `CollabEdge — ${translate(locale, 'Interactive demo')}`;
  }, [locale]);

  function commit(command: Command, baseRevision = state.board.revision) {
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) {
      setError(invalidDraft);
      return false;
    }
    try {
      const mutation = {
        command: parsed.data,
        baseRevision,
        clientMutationId: crypto.randomUUID(),
      };
      const patch = prepareMutation(state, mutation, people[0].id);
      const next = applyEvent(state, {
        boardId: state.board.id,
        revision: state.board.revision + 1,
        eventId: crypto.randomUUID(),
        clientMutationId: mutation.clientMutationId,
        actorId: people[0].id,
        type: command.type,
        payload: patch,
        createdAt: new Date().toISOString(),
      });
      setState(next);
      setActivity((items) => [command.type, ...items].slice(0, 8));
      setError('');
      return true;
    } catch (caught) {
      setError('');
      if (caught instanceof ConflictError) setConflict(true);
      else setError(caught instanceof Error ? caught.message : '');
      return false;
    }
  }
  function closeDraft() {
    setDraft(null);
    setConflict(false);
    setError('');
  }
  function save(retry = false) {
    if (!draft) return;
    const { card, original } = draft;
    const payload: Extract<Command, { type: 'card.update' }>['payload'] = {
      id: card.id,
    };
    if (card.title !== original.title) payload.title = card.title;
    if (card.description !== original.description)
      payload.description = card.description;
    if (card.assigneeId !== original.assigneeId)
      payload.assigneeId = card.assigneeId;
    if (card.dueDate !== original.dueDate) payload.dueDate = card.dueDate;
    if (
      Object.keys(payload).length === 1 ||
      commit(
        { type: 'card.update', payload },
        retry ? state.board.revision : draft.base,
      )
    )
      closeDraft();
    else setRefusals((count) => count + 1);
  }
  function reset() {
    setState(fixture());
    closeDraft();
    setActivity([]);
    setSearch('');
    setAssignee('');
    setDue('');
    setArchived(false);
  }
  const visible = state.cards.filter(
    (card) =>
      card.archived === archived &&
      matchesCard(card, search, assignee, due, localToday()),
  );
  const savedTitle = state.cards.find(
    (card) => card.id === draft?.card.id,
  )?.title;
  const errorNotice = error && (
    <p className="notice error mb-4" role="alert">
      {error === invalidDraft ? t(error) : errorText(error)}
    </p>
  );
  return (
    <>
      <SkipLink />
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-6 py-4">
        <a className="brand" href="https://github.com/happyloa/collab-edge">
          <BrandMark />
        </a>
        <div className="flex items-center gap-3">
          <span className="badge">{t('Interactive demo')}</span>
          <LanguageSelect />
          <ThemeToggle />
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-7xl p-5 sm:p-8"
      >
        <div className="motion-reveal mb-10 grid items-center gap-9 border-b border-border py-7 pb-12 lg:grid-cols-[1.15fr_1fr] lg:gap-14 lg:py-12">
          <div className="min-w-0">
            <h1 className="max-w-xl text-5xl leading-tight font-semibold tracking-tight sm:text-6xl">
              {t('Try the shared workflow.')}
            </h1>
            <p className="mt-5 text-sm font-medium">
              {t('Interactive simulation · no account, no live connection')}
            </p>
            <p className="mt-3 max-w-2xl text-muted">
              {t(
                'A public playground. Changes stay in this tab and reset on reload. No account or server connection.',
              )}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a className="button" href="#playground">
                {t('Try the board')}
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
              <a className="button secondary" href="#recorded-collaboration">
                {t('Watch real two-browser test')}
                <ArrowUpRight size={16} />
              </a>
              <a
                className="button secondary"
                href="https://github.com/happyloa/collab-edge/blob/main/docs/architecture.md"
              >
                {t('Read the architecture')}
                <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
          <CollaborationStory />
        </div>
        <div
          id="playground"
          className="motion-reveal motion-delay-1 mb-6 scroll-mt-6 border-y border-border py-5"
        >
          <p className="eyebrow">{t('TRY A CONFLICT')}</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {t(
              'Open a card, edit its title, then simulate a teammate edit and save. Your attempted title stays available to review.',
            )}
          </p>
        </div>
        <div className="motion-reveal motion-delay-2 mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              className="text-xl font-semibold"
              data-board-heading
              tabIndex={-1}
            >
              {t('Website Launch')}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {t('Revision {revision}', { revision: state.board.revision })}
            </p>
          </div>
          <button className="button secondary" onClick={reset}>
            <RotateCcw size={16} />
            {t('Reset demo')}
          </button>
        </div>
        <div className="motion-reveal motion-delay-3 mb-6 flex flex-wrap items-center gap-2">
          <label className="min-w-48 flex-1 sm:max-w-xs">
            <span className="sr-only">{t('Search cards')}</span>
            <input
              type="search"
              placeholder={t('Search cards')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label>
            <span className="sr-only">{t('Filter by assignee')}</span>
            <select
              className="w-auto"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
            >
              <option value="">{t('All members')}</option>
              <option value="unassigned">{t('Unassigned')}</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">{t('Filter by due date')}</span>
            <select
              className="w-auto"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            >
              <option value="">{t('All dates')}</option>
              {[
                ['today', 'Due today'],
                ['overdue', 'Overdue'],
                ['upcoming', 'Upcoming'],
                ['none', 'No due date'],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          {(search || assignee || due) && (
            <button
              className="button ghost"
              onClick={() => {
                setSearch('');
                setAssignee('');
                setDue('');
              }}
            >
              {t('Clear filters')}
            </button>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm sm:ml-auto">
            <input
              className="w-auto"
              type="checkbox"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />
            {t('Archived cards')}
          </label>
        </div>
        {!draft && errorNotice}
        {!visible.length && (
          <p className="notice mb-4">{t('No matching cards')}</p>
        )}
        <div className="grid gap-5 md:grid-cols-3">
          {state.columns.map((column, index) => (
            <section
              key={column.id}
              aria-label={t(column.title)}
              className="motion-reveal border-t-2 border-foreground pt-3"
              style={{ animationDelay: `${index * 80}ms` }}
            >
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                {t(column.title)}
                <span className="ml-auto font-mono text-xs font-normal text-muted">
                  {visible.filter((card) => card.columnId === column.id).length}
                </span>
              </h3>
              <div className="space-y-3">
                {visible
                  .filter((card) => card.columnId === column.id)
                  .sort((a, b) => a.position - b.position)
                  .map((card) => (
                    <article
                      key={card.id}
                      className="surface interactive-surface motion-card p-4"
                    >
                      <button
                        className="mb-3 text-left font-medium hover:text-primary"
                        onClick={() => {
                          setDraft({
                            card: { ...card },
                            original: card,
                            base: state.board.revision,
                          });
                          setConflict(false);
                          setError('');
                        }}
                      >
                        {card.title}
                      </button>
                      <p className="mb-4 line-clamp-2 text-sm text-muted">
                        {card.description}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                        <span className="badge">
                          {people.find(
                            (person) => person.id === card.assigneeId,
                          )?.name ?? t('Unassigned')}
                        </span>
                        <span>{card.dueDate ?? t('No due date')}</span>
                      </div>
                      {archived && (
                        <button
                          className="button secondary mt-3 w-full"
                          onClick={() =>
                            commit({
                              type: 'card.restore',
                              payload: { id: card.id },
                            })
                          }
                        >
                          {t('Restore card')}
                        </button>
                      )}
                    </article>
                  ))}
              </div>
            </section>
          ))}
        </div>
        <aside className="surface motion-reveal mt-6 p-5">
          <h2 className="font-semibold">{t('Activity')}</h2>
          {activity.length ? (
            <ol className="mt-3 flex flex-wrap gap-2">
              {activity.map((item, index) => (
                <li key={`${index}-${item}`} className="tag">
                  {t(item)}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-muted">
              {t('Your changes will appear here.')}
            </p>
          )}
        </aside>
        <RecordedCollaboration />
        <footer className="mt-8 flex flex-wrap justify-between gap-3 text-sm text-muted">
          <p>{t('Browser-only demo · No Cloudflare API requests')}</p>
          <a
            className="underline"
            href="https://collab-edge.piafyoyo06.workers.dev"
          >
            {t('Private app (owner access)')}
          </a>
        </footer>
      </main>
      {draft && (
        <CardModal close={closeDraft} label={t('Edit card')}>
          <div
            ref={dialogTop}
            className="mb-5 flex scroll-mt-6 items-center justify-between border-b border-border pb-4"
          >
            <h2 className="text-xl font-semibold">{t('Edit card')}</h2>
            <button className="button secondary" onClick={closeDraft}>
              {t('Close card')}
            </button>
          </div>
          {conflict && (
            <div role="alert" className="notice error mb-4">
              <p>
                {t(
                  'A teammate changed the title. Your draft is preserved below.',
                )}
              </p>
              <button
                className="button secondary mt-3"
                onClick={() => save(true)}
              >
                {t('Retry my draft')}
              </button>
            </div>
          )}
          {errorNotice}
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <label className="field">
              {t('Title')}
              <input
                required
                maxLength={160}
                value={draft.card.title}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    card: { ...draft.card, title: e.target.value },
                  })
                }
              />
            </label>
            <label className="field">
              {t('Description')}
              <textarea
                maxLength={10000}
                value={draft.card.description}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    card: { ...draft.card, description: e.target.value },
                  })
                }
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">
                {t('Assignee')}
                <select
                  aria-label={t('Assignee')}
                  value={draft.card.assigneeId ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      card: {
                        ...draft.card,
                        assigneeId: e.target.value || null,
                      },
                    })
                  }
                >
                  <option value="">{t('Unassigned')}</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                {t('Due date')}
                <input
                  type="date"
                  value={draft.card.dueDate ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      card: {
                        ...draft.card,
                        dueDate: e.target.value || null,
                      },
                    })
                  }
                />
              </label>
            </div>
            <label className="field">
              {t('Move to')}
              <select
                disabled={draft.card.archived}
                value={
                  state.cards.find((card) => card.id === draft.card.id)
                    ?.columnId
                }
                onChange={(e) => {
                  commit({
                    type: 'card.move',
                    payload: {
                      id: draft.card.id,
                      columnId: e.target.value,
                      beforeId: null,
                    },
                  });
                }}
              >
                {state.columns.map((column) => (
                  <option key={column.id} value={column.id}>
                    {t(column.title)}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="button"
                disabled={draft.card.archived}
              >
                {t('Save changes')}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={draft.card.archived}
                onClick={() => {
                  if (
                    commit({
                      type: 'card.archive',
                      payload: { id: draft.card.id },
                    })
                  )
                    closeDraft();
                }}
              >
                {t('Archive card')}
              </button>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle p-4">
              <p className="text-sm font-semibold">
                {t('Simulate a conflict')}
              </p>
              <p className="mt-2 text-sm text-muted">
                {t(
                  'Edit your title first, then simulate a teammate edit before saving.',
                )}
              </p>
              <button
                type="button"
                className="button secondary mt-4"
                disabled={draft.card.archived}
                onClick={() =>
                  commit({
                    type: 'card.update',
                    payload: {
                      id: draft.card.id,
                      title: `Bob · ${state.board.revision + 1}`,
                    },
                  })
                }
              >
                {t('Simulate teammate edit')}
              </button>
              {/* The board that shows the new title is behind this dialog. */}
              <div role="status">
                {!conflict &&
                  savedTitle &&
                  savedTitle !== draft.original.title && (
                    <p className="mt-3 text-sm wrap-anywhere">
                      {t(
                        'Bob changed the title to “{title}”. Save a different title to see the conflict.',
                        { title: savedTitle },
                      )}
                    </p>
                  )}
              </div>
            </div>
          </form>
        </CardModal>
      )}
    </>
  );
}

function readCookie(name: string) {
  return document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${name}=`))
    ?.split('=')[1];
}
const locale = parseLocale(readCookie(localeCookie));
document.documentElement.lang = locale;
const theme = parseTheme(readCookie(themeCookie));
if (theme) document.documentElement.dataset.theme = theme;
createRoot(document.getElementById('root')!).render(
  <LocaleProvider initialLocale={locale}>
    <Showcase />
  </LocaleProvider>,
);

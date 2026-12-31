'use client';
import { useI18n, LanguageSelect } from '../ui/i18n';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ArrowUpRight, LogOut } from 'lucide-react';
import { api } from '../ui/providers';
import { ThemeToggle } from '../ui/theme';
import { BrandMark } from '../ui/brand-mark';
import { ApiError, asError } from '../../src/lib/api-client';
import { ApiErrorNotice } from '../ui/api-error-notice';
import { useHydrated } from '../ui/use-hydrated';
import { useRestoredFocus } from '../ui/use-restored-focus';
import { Usage } from './usage';
import { Restore } from './restore';
import { DeleteAccount } from './delete-account';
import { Members } from './members';
import type { Workspace, SessionState, WorkspaceDetail } from './types';

// After a change the controls stay disabled until these are read again, so a
// retry must fail while offline instead of waiting for the network. That mode
// alone would then skip the read when the connection returns.
const failOffline = {
  networkMode: 'always',
  refetchOnReconnect: true,
} as const;

export function Dashboard() {
  const { t } = useI18n();
  const ready = useHydrated();

  const client = useQueryClient();
  // Kept in the address, so a reload, the browser's Back button and the links on
  // a board all return to the same workspace.
  const selected = useSearchParams().get('workspace');
  const [error, setError] = useState<Error | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const logoutPending = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const notice = useRef<HTMLDivElement>(null);
  useRestoredFocus(busy || signingOut);
  useEffect(() => {
    // Most forms sit below the notice, on a phone by several screens.
    if (error) notice.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  const session = useQuery({
    queryKey: ['auth', 'session'],
    queryFn: ({ signal }) => api<SessionState>('/api/auth/session', { signal }),
    ...failOffline,
  });
  const list = useQuery({
    queryKey: ['workspaces'],
    queryFn: ({ signal }) => api<Workspace[]>('/api/workspaces', { signal }),
    ...failOffline,
  });
  const id =
    list.data?.find((workspace) => workspace.id === selected)?.id ??
    list.data?.[0]?.id;
  const detail = useQuery({
    queryKey: ['workspace', id],
    queryFn: ({ signal }) =>
      api<WorkspaceDetail>(`/api/workspaces/${encodeURIComponent(id ?? '')}`, {
        signal,
      }),
    ...failOffline,
    enabled: !!id,
    // Boards are renamed and archived on their own page, so refresh the cached
    // list on every visit and workspace switch.
    staleTime: 0,
  });
  function select(workspaceId?: string) {
    history.replaceState(
      null,
      '',
      workspaceId ? `/workspaces?workspace=${workspaceId}` : '/workspaces',
    );
  }
  async function refresh() {
    // Invalidating a list that is still loading for the first time only
    // awaits that request, which may predate this change.
    await client.cancelQueries({ queryKey: ['workspaces'] });
    // The list first: it drops a workspace that was just left, whose details
    // the server now refuses.
    await client.invalidateQueries({ queryKey: ['workspaces'] });
    await client.invalidateQueries({ queryKey: ['workspace'] });
  }
  async function run(fn: () => Promise<unknown>) {
    if (!ready || pending.current || logoutPending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      setError(null);
      await fn();
      await refresh();
    } catch (e) {
      setError(asError(e));
      // The change may be saved even though its answer was lost, and a refusal
      // may be due to a change that this page does not show yet.
      if (
        e instanceof ApiError &&
        (e.code === 'NETWORK_ERROR' ||
          e.status >= 500 ||
          [403, 404, 409].includes(e.status))
      )
        await refresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function action(data: object) {
    await api(`/api/workspaces/${encodeURIComponent(id ?? '')}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }
  async function signOut() {
    if (!ready || logoutPending.current || pending.current) return;
    logoutPending.current = true;
    setSigningOut(true);
    setError(null);
    try {
      await api('/api/auth/logout', { method: 'POST' });
      location.replace('/login');
    } catch (caught) {
      setError(asError(caught));
      logoutPending.current = false;
      setSigningOut(false);
    }
  }
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-6 py-5">
        <Link href="/" className="brand">
          <BrandMark />
        </Link>
        <div className="flex gap-3">
          {session.data?.user && (
            <span className="hidden self-center text-sm text-muted sm:inline">
              {session.data.user.email}
            </span>
          )}
          <LanguageSelect />
          <ThemeToggle />
          <button
            className="icon-button"
            aria-label={t('Sign out')}
            disabled={!ready || signingOut || busy}
            aria-busy={signingOut}
            onClick={() => void signOut()}
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-5 py-8 sm:px-6 lg:grid-cols-4 lg:gap-12 lg:py-12">
        <fieldset
          disabled={!ready || busy || signingOut}
          aria-busy={busy}
          className="contents"
        >
          <aside className="motion-reveal">
            <p className="eyebrow mb-5">{t('YOUR WORKSPACES')}</p>
            <div className="space-y-2">
              {list.data?.map((w) => (
                <button
                  key={w.id}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-lg p-3 text-left text-sm wrap-anywhere ${w.id === id ? 'bg-surface-subtle font-semibold text-foreground' : 'text-muted hover:bg-surface-subtle'}`}
                  aria-pressed={w.id === id}
                  onClick={() => {
                    setError(null);
                    select(w.id);
                  }}
                >
                  {w.name}
                </button>
              ))}
            </div>
            <form
              className="mt-8 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const name = String(new FormData(form).get('name'));
                void run(async () => {
                  const result = await api<{ id: string }>('/api/workspaces', {
                    method: 'POST',
                    body: JSON.stringify({ name }),
                  });
                  // Listed first, or the page would show another workspace
                  // until the list is read again.
                  client.setQueryData<Workspace[]>(
                    ['workspaces'],
                    (old) =>
                      old && [...old, { id: result.id, name, role: 'OWNER' }],
                  );
                  select(result.id);
                  form.reset();
                });
              }}
            >
              <div className="flex items-center gap-1">
                <label className="min-w-0 flex-1">
                  <span className="sr-only">{t('New workspace')}</span>
                  <input
                    name="name"
                    className="border-dashed bg-transparent"
                    required
                    pattern=".*\S.*"
                    maxLength={80}
                    placeholder={t('New workspace')}
                  />
                </label>
                <button
                  type="submit"
                  className="icon-button shrink-0"
                  aria-label={t('Create workspace')}
                  title={t('Create workspace')}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </form>
            <p className="mt-4 text-xs text-muted">
              {t('Up to 3 workspaces per account.')}
            </p>
          </aside>
          <main
            id="main-content"
            tabIndex={-1}
            className="motion-reveal motion-delay-1 lg:col-span-3"
          >
            {session.data?.user &&
              session.data.verifiedEmail &&
              session.data.canVerifyEmail &&
              session.data.emailVerified === false && (
                <div className="notice mb-6 wrap-anywhere">
                  <p>
                    {t(
                      'Your account uses {current}. Cloudflare Access verified {verified}. Use the verified email to enable password recovery.',
                      {
                        current: session.data.user.email,
                        verified: session.data.verifiedEmail,
                      },
                    )}
                  </p>
                  <button
                    className="button secondary mt-4"
                    onClick={() =>
                      void run(async () => {
                        await api('/api/auth/verify-email', { method: 'POST' });
                        await client.invalidateQueries({
                          queryKey: ['auth', 'session'],
                        });
                      })
                    }
                  >
                    {t('Use verified email')}
                  </button>
                </div>
              )}
            <div ref={notice} className="scroll-mt-6">
              <ApiErrorNotice
                error={error || list.error || detail.error || session.error}
                className="mb-6"
                // A failed action is repeated with its own button, which still
                // has the input. Only reading the page again happens here.
                onRetry={
                  error
                    ? undefined
                    : () => {
                        void client.invalidateQueries({
                          queryKey: ['auth', 'session'],
                        });
                        void client.invalidateQueries({
                          queryKey: ['workspaces'],
                        });
                        void client.invalidateQueries({
                          queryKey: ['workspace'],
                        });
                      }
                }
              />
            </div>
            {(list.isPending || (id && detail.isPending)) && (
              <div role="status" className="max-w-xs text-sm text-muted">
                <div className="loading-bar mb-3" aria-hidden="true" />
                {t('Loading your workspaces…')}
              </div>
            )}
            {list.data && !id && (
              <div className="surface p-10">
                <h1 className="text-3xl font-semibold">
                  {t('No workspaces yet')}
                </h1>
                <p className="mt-4 text-muted">
                  {t('Create one to add boards and invite people.')}
                </p>
              </div>
            )}
            {detail.data && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-4xl font-semibold wrap-anywhere">
                    {detail.data.workspace.name}
                  </h1>
                  <span className="badge" data-workspace-role>
                    {t(detail.data.role)}
                  </span>
                </div>
                <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t-2 border-foreground pt-4">
                  <h2 className="text-sm font-semibold">{t('Your boards')}</h2>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="w-auto"
                      checked={showArchived}
                      onChange={(e) => setShowArchived(e.target.checked)}
                    />
                    {t('Show archived boards')}
                  </label>
                </div>
                <ul className="mt-2">
                  {detail.data.boards
                    .filter((board) => board.archived === showArchived)
                    .map((board) => (
                      <li key={board.id} className="border-b border-border">
                        <Link
                          href={`/boards/${board.id}`}
                          className="group flex min-h-14 items-center gap-4 py-3"
                        >
                          <span className="min-w-0 flex-1 truncate text-lg font-medium group-hover:underline group-hover:underline-offset-4">
                            {board.name}
                          </span>
                          <span className="font-mono text-xs text-muted">
                            {t('Revision {revision}', {
                              revision: board.revision,
                            })}
                          </span>
                          <ArrowUpRight
                            size={18}
                            aria-hidden="true"
                            className="text-muted group-hover:text-foreground"
                          />
                        </Link>
                      </li>
                    ))}
                </ul>
                {!detail.data.boards.some(
                  (board) => board.archived === showArchived,
                ) && (
                  <p className="mt-5 text-sm text-muted">
                    {t(
                      showArchived
                        ? 'No archived boards in this workspace.'
                        : detail.data.role === 'VIEWER'
                          ? 'No boards in this workspace.'
                          : 'No boards yet.',
                    )}
                  </p>
                )}
                {detail.data.role !== 'VIEWER' && (
                  <form
                    key={`new-board:${detail.data.workspace.id}`}
                    className="mt-6 flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      void run(async () => {
                        await api('/api/boards', {
                          method: 'POST',
                          body: JSON.stringify({
                            workspaceId: id,
                            name: new FormData(form).get('name'),
                          }),
                        });
                        setShowArchived(false);
                        form.reset();
                      });
                    }}
                  >
                    <label className="min-w-[min(100%,14rem)] flex-1 sm:max-w-sm">
                      <span className="sr-only">{t('New board')}</span>
                      <input
                        name="name"
                        required
                        pattern=".*\S.*"
                        maxLength={80}
                        placeholder={t('New board')}
                      />
                    </label>
                    <button type="submit" className="button">
                      <Plus size={16} />
                      {t('Create board')}
                    </button>
                  </form>
                )}
                <details className="mt-12 border-t border-border pt-8" open>
                  <summary className="text-control cursor-pointer text-sm font-semibold text-foreground">
                    {t('Workspace management')}
                  </summary>
                  <Members
                    key={`members:${detail.data.workspace.id}`}
                    detail={detail.data}
                    currentUserId={session.data?.user?.id}
                    run={run}
                    action={action}
                    onLeave={() => select()}
                  />
                  {detail.data.role === 'OWNER' && (
                    <Usage
                      key={`usage:${detail.data.workspace.id}`}
                      workspaceId={detail.data.workspace.id}
                    />
                  )}
                  {detail.data.role === 'OWNER' && session.data?.user && (
                    <Restore
                      key={`${detail.data.workspace.id}:${session.data.user.id}`}
                      workspaceId={detail.data.workspace.id}
                      members={detail.data.members}
                    />
                  )}
                </details>
              </>
            )}
            {session.data?.canDeleteAccount && list.data && (
              <DeleteAccount
                key={session.data.user?.id}
                ownsWorkspace={list.data.some(
                  (workspace) => workspace.role === 'OWNER',
                )}
              />
            )}
          </main>
        </fieldset>
      </div>
    </div>
  );
}

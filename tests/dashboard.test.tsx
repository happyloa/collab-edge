import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// The app's browser entry loads this, which makes useSearchParams follow history.
import 'vinext/shims/app-router-navigation';
import { Providers } from '../components/ui/providers';
import { Dashboard } from '../components/workspace/dashboard';
import type { WorkspaceDetail } from '../components/workspace/types';

const scrollIntoView = vi.fn();
beforeEach(() => {
  history.replaceState(null, '', '/workspaces');
  // jsdom has no layout.
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function workspace(id: string, role: string): WorkspaceDetail {
  return {
    workspace: { id, name: `Team ${id}`, role },
    boards: [],
    members: [],
    role,
    canTransferOwnership: false,
    canLeave: role !== 'OWNER',
    transfer: null,
  };
}
/** Serves `spaces` like the API; `write` answers everything but a read. */
function serve(
  spaces: Map<string, WorkspaceDetail>,
  write: (url: string) => Response | Promise<Response>,
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: RequestInit) => {
      // Without a delay the page would skip the states between two answers.
      await new Promise((resolve) => setTimeout(resolve, 5));
      if ((options?.method ?? 'GET') !== 'GET') return write(url);
      if (url === '/api/auth/session') return Response.json({ user: null });
      if (url === '/api/workspaces')
        return Response.json(
          [...spaces.values()].map((detail) => detail.workspace),
        );
      const detail = spaces.get(url.split('/').at(-1)!);
      return detail
        ? Response.json(detail)
        : Response.json({ error: 'Workspace access denied' }, { status: 403 });
    }),
  );
  render(
    <Providers>
      <Dashboard />
    </Providers>,
  );
}
const heading = (name: string) =>
  screen.findByRole('heading', { level: 1, name });
function createBoard(name: string) {
  const field = screen.getByLabelText('New board');
  fireEvent.change(field, { target: { value: name } });
  fireEvent.submit(field.closest('form')!);
}

it('keeps the selected workspace in the address', async () => {
  const spaces = new Map(
    ['a', 'b'].map((id) => [id, workspace(id, 'OWNER')] as const),
  );
  history.replaceState(null, '', '/workspaces?workspace=b');
  serve(spaces, () => {
    spaces.set('c', workspace('c', 'OWNER'));
    return Response.json({ id: 'c' });
  });
  await heading('Team b');
  const field = screen.getByLabelText('New workspace');
  fireEvent.change(field, { target: { value: 'Team c' } });
  fireEvent.submit(field.closest('form')!);
  await heading('Team c');
  expect(location.search).toBe('?workspace=c');
  // Not even for a moment was the first workspace opened instead.
  expect(fetch).not.toHaveBeenCalledWith(
    '/api/workspaces/a',
    expect.anything(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Team a' }));
  await heading('Team a');
  expect(location.search).toBe('?workspace=a');
});

it('falls back quietly from an unknown workspace', async () => {
  history.replaceState(null, '', '/workspaces?workspace=%00gone');
  serve(new Map([['a', workspace('a', 'OWNER')]]), () => Response.error());
  await heading('Team a');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('leaves the first listed workspace without an access error', async () => {
  const spaces = new Map(
    ['a', 'b'].map((id) => [id, workspace(id, 'EDITOR')] as const),
  );
  history.replaceState(null, '', '/workspaces?workspace=a');
  serve(spaces, () => {
    spaces.delete('a');
    return Response.json({ ok: true });
  });
  await heading('Team a');
  const alerts: (string | null)[] = [];
  const observer = new MutationObserver(() => {
    const alert = screen.queryByRole('alert');
    if (alert) alerts.push(alert.textContent);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  fireEvent.click(screen.getByRole('button', { name: 'Leave workspace' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm leave workspace' }),
  );
  await heading('Team b');
  await vi.waitFor(() =>
    expect(screen.getByLabelText('New board')).toBeEnabled(),
  );
  observer.disconnect();
  expect(alerts).toEqual([]);
  expect(location.pathname + location.search).toBe('/workspaces');
});

it('offers no retry it cannot perform and drops the error with the workspace', async () => {
  serve(
    new Map(['a', 'b'].map((id) => [id, workspace(id, 'OWNER')] as const)),
    () => Response.json({ error: 'Board capacity reached' }, { status: 409 }),
  );
  await heading('Team a');
  createBoard('Launch');
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole('button', { name: 'Try again' }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText('New board')).toHaveValue('Launch');
  fireEvent.click(screen.getByRole('button', { name: 'Team b' }));
  await heading('Team b');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows a change that was saved although its answer was lost', async () => {
  const detail = workspace('a', 'OWNER');
  serve(new Map([['a', detail]]), () => {
    detail.boards = [
      { id: 'board', name: 'Launch', revision: 0, archived: false },
    ];
    throw new TypeError('Failed to fetch');
  });
  await heading('Team a');
  createBoard('Launch');
  expect(await screen.findByRole('link', { name: /Launch/ })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('Connection lost');
});

it('replaces a workspace that refuses a change because access was lost', async () => {
  const spaces = new Map([['a', workspace('a', 'EDITOR')]]);
  serve(spaces, () => {
    spaces.clear();
    return Response.json({ error: 'Workspace access denied' }, { status: 403 });
  });
  await heading('Team a');
  createBoard('Launch');
  await heading('No workspaces yet');
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Workspace access denied',
  );
});

it('can be used again when the connection drops during a change', async () => {
  serve(new Map([['a', workspace('a', 'OWNER')]]), () => Response.error());
  await heading('Team a');
  const served = fetch;
  vi.stubGlobal('fetch', (url: string) => {
    // The browser notices only while the list is being read again.
    if (url === '/api/workspaces') window.dispatchEvent(new Event('offline'));
    return Promise.reject(new TypeError('Failed to fetch'));
  });
  try {
    createBoard('Launch');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connection lost',
    );
    const field = screen.getByLabelText('New board');
    expect(field).toBeDisabled();
    // Each list is tried twice, one second apart.
    await vi.waitFor(() => expect(field).toBeEnabled(), { timeout: 4000 });
    expect(field).toHaveValue('Launch');
    vi.stubGlobal('fetch', served);
    vi.mocked(served).mockClear();
  } finally {
    window.dispatchEvent(new Event('online'));
  }
  await vi.waitFor(() =>
    expect(served).toHaveBeenCalledWith('/api/workspaces', expect.anything()),
  );
});

it('asks again before removing a member who was invited back', async () => {
  const detail = workspace('a', 'OWNER');
  const bob = {
    userId: 'bob',
    name: 'Bob',
    email: 'bob@example.com',
    role: 'EDITOR',
    canReceiveOwnership: true,
  };
  detail.members = [bob];
  serve(new Map([['a', detail]]), () => {
    if (detail.members.length === 0) {
      detail.members = [bob];
      return Response.json({ ok: true });
    }
    detail.members = [];
    throw new TypeError('Failed to fetch');
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove Bob' }));
  await vi.waitFor(() =>
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument(),
  );
  const email = screen.getByLabelText('Invite a registered teammate');
  await vi.waitFor(() => expect(email).toBeEnabled());
  fireEvent.change(email, { target: { value: 'bob@example.com' } });
  fireEvent.submit(email.closest('form')!);
  expect(await screen.findByText('bob@example.com')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();
});

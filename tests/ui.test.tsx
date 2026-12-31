import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Attachments } from '../components/board/attachments';
import { Members } from '../components/workspace/members';
import { ThemeToggle } from '../components/ui/theme';
import { PasswordInput } from '../components/ui/password-input';
import { ConnectionStatus } from '../components/ui/connection-status';
import { Providers } from '../components/ui/providers';
import { DemoEntry } from '../components/demo-entry';
import { ExportButton } from '../components/board/export-button';
import { Usage } from '../components/workspace/usage';
afterEach(cleanup);
it('announces the actual connection state without showing success while offline', () => {
  const { rerender } = render(<ConnectionStatus status="Connected" />);
  const status = screen.getByRole('status', { name: 'Connection status' });
  expect(status).toHaveTextContent('Connected');
  expect(status.querySelector('svg')).toHaveClass('text-success');
  rerender(<ConnectionStatus status="Offline" />);
  expect(status).toHaveTextContent('Offline');
  expect(status.querySelector('svg')).not.toHaveClass('text-success');
  rerender(<ConnectionStatus status="Access expired" />);
  expect(status).toHaveTextContent('Access expired');
  expect(status.querySelector('svg')).toHaveClass('text-destructive');
});
it('toggles password visibility without clearing the value or submitting', () => {
  render(
    <PasswordInput aria-label="Password" defaultValue="a private phrase" />,
  );
  const input = screen.getByLabelText('Password') as HTMLInputElement;
  expect(input.type).toBe('password');
  const show = screen.getByRole('button', { name: 'Show password' });
  expect(show).toHaveAttribute('type', 'button');
  fireEvent.click(show);
  expect(input.type).toBe('text');
  expect(input).toHaveValue('a private phrase');
  fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(input.type).toBe('password');
  expect(input).toHaveValue('a private phrase');
});
it('viewers can download attachments but cannot upload or remove', () => {
  render(
    <Attachments
      cardId="card"
      readOnly
      enabled
      items={[
        {
          id: 'file',
          cardId: 'card',
          boardId: 'board',
          filename: 'notes.txt',
          mime: 'text/plain',
          size: 20,
          actorId: 'alice',
          createdAt: '',
        },
      ]}
    />,
  );
  expect(screen.getByRole('link', { name: 'notes.txt' })).toHaveAttribute(
    'href',
    '/api/attachments/file',
  );
  expect(screen.queryByText('Remove')).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Upload a file/)).not.toBeInTheDocument();
});
it('rejects oversize uploads before sending their bytes', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  render(<Attachments cardId="card" readOnly={false} enabled items={[]} />);
  const file = new File(['small'], 'huge.txt', { type: 'text/plain' });
  Object.defineProperty(file, 'size', { value: 11 * 1024 * 1024 });
  fireEvent.change(screen.getByLabelText(/Upload a file/), {
    target: { files: [file] },
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Maximum file size is 10 MB',
  );
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRestore();
});
it('asks before removing a file and drops an earlier error once it is gone', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new Error('Delete failed'))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  render(
    <Attachments
      cardId="card"
      readOnly={false}
      enabled
      items={[
        {
          id: 'file',
          cardId: 'card',
          boardId: 'board',
          filename: 'notes.txt',
          mime: 'text/plain',
          size: 20,
          actorId: 'alice',
          createdAt: '',
        },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  // Cancel is gone, so focus belongs on the button beside it.
  expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  // The second half of a double-click has not read the question.
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove file' }), {
    detail: 2,
  });
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove file' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove file' }));
  expect(await screen.findByRole('button', { name: 'Remove' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Attachments' })).toHaveFocus();
  expect(fetch).toHaveBeenCalledTimes(2);
  fetch.mockRestore();
});
it('gives focus back after a file request that had disabled the control', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(null, { status: 503 }));
  render(
    <Attachments
      cardId="card"
      readOnly={false}
      enabled
      items={[
        {
          id: 'file',
          cardId: 'card',
          boardId: 'board',
          filename: 'notes.txt',
          mime: 'text/plain',
          size: 20,
          actorId: 'alice',
          createdAt: '',
        },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  const upload = screen.getByLabelText(/Upload a file/);
  for (const [control, act] of [
    [
      screen.getByRole('button', { name: 'Confirm remove file' }),
      (control: HTMLElement) => fireEvent.click(control),
    ],
    [
      upload,
      (control: HTMLElement) =>
        fireEvent.change(control, {
          target: { files: [new File(['text'], 'notes.txt')] },
        }),
    ],
  ] as const) {
    control.focus();
    act(control);
    expect(control).toBeDisabled();
    // Unlike browsers, jsdom leaves focus on a control that gets disabled.
    control.blur();
    await waitFor(() => expect(control).toBeEnabled());
    expect(control).toHaveFocus();
  }
  fetch.mockRestore();
});
it('gives focus back to a button that waits for its own request', async () => {
  const usage = {
    measuredAt: 0,
    members: { used: 1, limit: 10 },
    boards: { used: 0, limit: 5 },
    boardUsage: [],
    attachmentsEnabled: false,
  };
  let answer = Promise.withResolvers<void>();
  answer.resolve();
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) => {
      await answer.promise;
      return String(url).endsWith('/usage')
        ? Response.json(usage)
        : new Response(null, { status: 503 });
    });
  const content = (exporting: boolean) => (
    <Providers>
      <DemoEntry />
      <Usage workspaceId="workspace" />
      <ExportButton ready exporting={exporting} onExport={() => {}} />
    </Providers>
  );
  const { rerender } = render(content(false));
  fireEvent.click(screen.getByRole('button', { name: 'Capacity and limits' }));
  const refresh = await screen.findByRole('button', {
    name: 'Refresh capacity',
  });
  for (const control of [
    screen.getByRole('button', { name: 'Try as Alice' }),
    refresh,
  ]) {
    answer = Promise.withResolvers<void>();
    control.focus();
    fireEvent.click(control);
    await waitFor(() => expect(control).toBeDisabled());
    // Unlike browsers, jsdom leaves focus on a control that gets disabled.
    control.blur();
    answer.resolve();
    await waitFor(() => expect(control).toBeEnabled());
    expect(control).toHaveFocus();
  }
  const exportBoard = screen.getByRole('button', { name: 'Export board JSON' });
  exportBoard.focus();
  rerender(content(true));
  exportBoard.blur();
  rerender(content(false));
  expect(exportBoard).toHaveFocus();
  fetch.mockRestore();
});
it('neither removes a member nor leaves a workspace on a double-click', () => {
  const run = vi.fn();
  const bob = {
    userId: 'bob',
    name: 'Bob',
    email: 'bob@example.com',
    role: 'EDITOR',
    canReceiveOwnership: true,
  };
  const members = (role: string) => (
    <Members
      detail={{
        workspace: { id: 'workspace', name: 'Team', role },
        boards: [],
        members: [bob],
        role,
        canTransferOwnership: false,
        canLeave: role !== 'OWNER',
        transfer: null,
      }}
      run={run}
      action={vi.fn()}
      onLeave={vi.fn()}
    />
  );
  const { rerender } = render(members('OWNER'));
  const twice = (ask: string, confirm: string) => {
    fireEvent.click(screen.getByRole('button', { name: ask }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: confirm }), {
      detail: 2,
    });
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: confirm }), {
      detail: 1,
    });
    expect(run).toHaveBeenCalledOnce();
    run.mockClear();
  };
  twice('Remove', 'Confirm remove Bob');
  rerender(members('EDITOR'));
  twice('Leave workspace', 'Confirm leave workspace');
});
it('explains disabled attachments before an editor can select a file', () => {
  render(<Attachments cardId="card" readOnly={false} items={[]} />);
  expect(
    screen.getByText(
      'File uploads and downloads are disabled in this environment.',
    ),
  ).toBeVisible();
  expect(screen.queryByLabelText(/Upload a file/)).not.toBeInTheDocument();
});
it('provides a keyboard-accessible theme control', () => {
  render(<ThemeToggle />);
  const toggle = screen.getByRole('button', { name: 'Toggle color theme' });
  toggle.focus();
  expect(toggle).toHaveFocus();
  const style = vi.spyOn(window, 'getComputedStyle');
  style.mockReturnValue({ colorScheme: 'light' } as CSSStyleDeclaration);
  fireEvent.click(toggle);
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.cookie).toContain('collabedge_theme=dark');
  style.mockReturnValue({ colorScheme: 'dark' } as CSSStyleDeclaration);
  fireEvent.click(toggle);
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.cookie).toContain('collabedge_theme=light');
  style.mockRestore();
});
it('offers to leave a workspace only when the server allows it', () => {
  const detail = {
    workspace: { id: 'workspace', name: 'Acme', role: 'EDITOR' },
    boards: [],
    members: [],
    role: 'EDITOR',
    canTransferOwnership: false,
    canLeave: true,
    transfer: null,
  };
  const props = { run: vi.fn(), action: vi.fn(), onLeave: vi.fn() };
  const { rerender } = render(<Members {...props} detail={detail} />);
  expect(screen.getByRole('button', { name: 'Leave workspace' })).toBeVisible();
  rerender(<Members {...props} detail={{ ...detail, canLeave: false }} />);
  expect(screen.queryByRole('button', { name: 'Leave workspace' })).toBeNull();
});

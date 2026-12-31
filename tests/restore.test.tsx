import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Providers } from '../components/ui/providers';
import { Restore } from '../components/workspace/restore';
import { createBoardBackup } from '../src/backups/format';
import type { RestoreStatus } from '../src/backups/restore';
import { prepareRestore } from '../src/backups/transfer';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const workspaceId = '00000000-0000-4000-8000-000000000001';
const backup = await createBoardBackup(
  {
    board: {
      id: '00000000-0000-4000-8000-000000000002',
      workspaceId,
      name: 'Launch plan',
      revision: 0,
      nameRevision: 0,
      archived: false,
    },
    columns: [],
    cards: [],
    comments: [],
    attachments: [],
  },
  [],
);
const { root, header } = await prepareRestore(backup);
const uploading: RestoreStatus = {
  id: '00000000-0000-4000-8000-000000000003',
  workspaceId,
  boardId: '00000000-0000-4000-8000-000000000004',
  root,
  state: 'uploading',
  expected: 1,
  received: 0,
  stagedBytes: 10,
  expiresAt: Date.now() + 60_000,
  canResume: true,
  header,
};
const wrongFile = 'Select the original backup file to resume this restore.';
const unusable =
  'This restore has expired or belongs to another account. Cancel it before starting again.';

/** Opens the panel; `answer` receives every request as "METHOD path". */
async function open(answer: (request: string) => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, options?: RequestInit) =>
      Promise.resolve(answer(`${options?.method ?? 'GET'} ${url}`)),
    ),
  );
  render(
    <Providers>
      <Restore workspaceId={workspaceId} members={[]} />
    </Providers>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Restore a board backup' }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Board backup file')).toBeEnabled(),
  );
}
async function choose(content: unknown) {
  fireEvent.change(screen.getByLabelText('Board backup file'), {
    target: { files: [new File([JSON.stringify(content)], 'backup.json')] },
  });
  fireEvent.click(await screen.findByRole('checkbox'));
}

it('blames the file only when another file could resume the restore', async () => {
  await open(() =>
    Response.json({ job: { ...uploading, root: 'a'.repeat(64) } }),
  );
  await choose(backup);
  expect(screen.getByText(/^Resume before/)).toBeVisible();
  expect(screen.getByText(wrongFile)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Resume restore' })).toBeDisabled();
});

it.each([
  ['an expired or handed-over upload', 'uploading', unusable],
  [
    'an unfinished cleanup',
    'cancelled',
    'Cancel this restore and clean up its temporary data before starting again.',
  ],
] as const)('explains %s', async (_, state, reason) => {
  await open(() =>
    Response.json({ job: { ...uploading, state, canResume: false } }),
  );
  expect(screen.getByText(reason)).toBeVisible();
  expect(screen.queryByText(/^Resume before/)).not.toBeInTheDocument();
  await choose(backup);
  expect(screen.queryByText(wrongFile)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Resume restore' })).toBeDisabled();
});

it.each([
  [
    'a cleanup whose answer was lost',
    'cancelled',
    'Clean up temporary backup data',
  ],
  ['a cancel in another tab', 'uploading', 'Cancel pending restore'],
] as const)('starts afresh after %s', async (_, state, button) => {
  let job: RestoreStatus | null = { ...uploading, state };
  await open((request) =>
    request.endsWith('/restores')
      ? Response.json({ job })
      : Response.json({ error: 'Restore access denied' }, { status: 403 }),
  );
  // The server still has the restore, so this account really lost access.
  fireEvent.click(screen.getByRole('button', { name: button }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Restore access denied',
  );
  job = null;
  await waitFor(() =>
    expect(screen.getByRole('button', { name: button })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole('button', { name: button }));
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: button }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await choose(backup);
  expect(
    screen.getByRole('button', { name: 'Restore as new board' }),
  ).toBeEnabled();
});

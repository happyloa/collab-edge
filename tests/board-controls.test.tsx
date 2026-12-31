import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BoardSettings } from '../components/board/board-settings';
import { ExportButton } from '../components/board/export-button';
import { NoticeBar } from '../components/board/notice-bar';
import { LocaleProvider } from '../components/ui/i18n';
import type { Command } from '../src/realtime/protocol';
import type { Pending } from '../src/realtime/socket-client';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const board = {
  id: 'board',
  workspaceId: 'workspace',
  name: 'Project',
  revision: 4,
  nameRevision: 1,
  archived: false,
};
function waiting(command: Command, baseRevision = 1): Pending[] {
  return [
    {
      state: 'pending',
      mutation: { clientMutationId: 'own', baseRevision, command },
    },
  ];
}
const ownMove = waiting({
  type: 'column.move',
  payload: { id: 'backlog', beforeId: null },
});
it('archives a board that changed after its settings were opened', async () => {
  const mutate = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  const settings = (pending: Pending[]) => (
    <BoardSettings
      initial={board}
      current={{ ...board, revision: 6 }}
      pending={pending}
      mutate={mutate}
      close={close}
    />
  );
  const { rerender } = render(settings(ownMove));
  fireEvent.click(screen.getByRole('button', { name: 'Archive board' }));
  const confirm = screen.getByRole('button', { name: 'Confirm archive board' });
  // The user's own unconfirmed change would refuse it as well.
  fireEvent.click(confirm);
  expect(confirm).toHaveAttribute('title', 'Waiting for server confirmation.');
  rerender(settings([]));
  // The second half of a double-click has not read the question.
  fireEvent.click(confirm, { detail: 2 });
  expect(mutate).not.toHaveBeenCalled();
  await act(async () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm archive board' }),
    ),
  );
  // The server refuses a base older than any change, so none may be sent.
  expect(mutate.mock.calls).toEqual([
    [{ type: 'board.archive', payload: { id: 'board' } }],
  ]);
  expect(close).toHaveBeenCalled();
});

it('renames a board from the current revision unless someone else renamed it', async () => {
  const mutate = vi.fn().mockResolvedValue(false);
  const settings = (current: typeof board, pending: Pending[] = []) => (
    <BoardSettings
      initial={board}
      current={current}
      pending={pending}
      mutate={mutate}
      close={vi.fn()}
    />
  );
  const { rerender } = render(settings(board, ownMove));
  const field = screen.getByLabelText<HTMLInputElement>('Board name');
  // Sent trimmed, as the server stores it, to be recognised once confirmed.
  fireEvent.change(field, { target: { value: ' Launch ' } });
  const save = () => act(async () => fireEvent.submit(field.form!));
  await save();
  expect(mutate).not.toHaveBeenCalled();
  rerender(settings({ ...board, revision: 5 }));
  await save();
  rerender(settings({ ...board, name: 'Theirs', revision: 6 }));
  await save();
  const rename = {
    type: 'board.rename',
    payload: { id: 'board', title: 'Launch' },
  };
  expect(mutate.mock.calls).toEqual([
    [rename, 5],
    [rename, 4],
  ]);
});

it('bases a board rename on an own earlier one that is still unconfirmed', async () => {
  const mutate = vi.fn().mockResolvedValue(false);
  const own = (baseRevision: number) =>
    waiting(
      { type: 'board.rename', payload: { id: 'board', title: 'Mine' } },
      baseRevision,
    );
  const at = (revision: number, name: string) => ({ ...board, revision, name });
  const settings = (current: typeof board, pending: Pending[] = []) => (
    <BoardSettings
      // Opened at revision 4, which includes a name this one hides.
      initial={at(4, 'Mine')}
      current={current}
      pending={pending}
      mutate={mutate}
      close={vi.fn()}
    />
  );
  const { rerender } = render(settings(at(4, 'Mine'), own(3)));
  const field = screen.getByLabelText<HTMLInputElement>('Board name');
  const save = async () => {
    await act(async () => fireEvent.submit(field.form!));
    return mutate.mock.lastCall![1] as number;
  };
  // Refused: the name from before was never shown here.
  rerender(settings(at(4, 'Theirs')));
  expect(await save()).toBe(3);
  // Retried and confirmed: the user's own change is no conflict.
  rerender(settings(at(4, 'Mine'), own(4)));
  rerender(settings(at(5, 'Mine')));
  expect(await save()).toBe(5);
  rerender(settings(at(6, 'Theirs again')));
  expect(await save()).toBe(3);
});

it('explains on a press why the board cannot be exported yet', () => {
  const onExport = vi.fn();
  const content = (ready: boolean) => (
    <LocaleProvider initialLocale="zh-TW">
      <ExportButton ready={ready} exporting={false} onExport={onExport} />
    </LocaleProvider>
  );
  const { rerender } = render(content(false));
  const button = screen.getByRole('button', { name: '匯出看板 JSON' });
  const status = screen.getByRole('status');
  const reason = '請先連線並完成待確認的編輯，再匯出看板。';
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).toBeEnabled();
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(button);
  expect(status).toHaveTextContent(reason);
  fireEvent.pointerDown(document.body);
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(button);
  expect(status).toHaveTextContent(reason);
  expect(onExport).not.toHaveBeenCalled();
  rerender(content(true));
  expect(button).toHaveAttribute('aria-disabled', 'false');
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(button);
  expect(onExport).toHaveBeenCalledTimes(1);
  expect(status).toBeEmptyDOMElement();
});

it('leads to the first notice only while no notice is on screen', () => {
  let report!: (
    entries: { target: Element; isIntersecting: boolean }[],
  ) => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof report) {
        report = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  render(
    <>
      <input aria-label="New card" />
      <div data-board-notice tabIndex={-1}>
        First
      </div>
      <div data-board-notice tabIndex={-1}>
        Second
      </div>
      <NoticeBar message="Edit conflict" noticeIds="first,second" />
    </>,
  );
  const first = screen.getByText('First');
  const second = screen.getByText('Second');
  const scrolled = vi.fn();
  first.scrollIntoView = scrolled;
  const bar = () => screen.queryByRole('button', { name: 'View details' });
  const see = (...visible: Element[]) =>
    act(() =>
      report(
        [first, second].map((target) => ({
          target,
          isIntersecting: visible.includes(target),
        })),
      ),
    );
  see(second);
  expect(bar()).not.toBeInTheDocument();
  see();
  expect(screen.getByText('Edit conflict')).toBeVisible();
  // The notice is an alert already and must not be announced twice.
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(scrolled).not.toHaveBeenCalled();
  fireEvent.click(bar()!);
  expect(scrolled).toHaveBeenCalledTimes(1);
  expect(first).toHaveFocus();
  see(first);
  expect(bar()).not.toBeInTheDocument();

  // It takes the other edge when it would cover the field in use.
  const field = screen.getByLabelText('New card');
  field.focus();
  for (const [top, edge] of [
    [30, 'bottom'],
    [400, 'top'],
  ] as const) {
    field.getBoundingClientRect = () => new DOMRect(0, top, 200, 44);
    see(first);
    see();
    expect(bar()!.parentElement).toHaveAttribute('data-notice-bar', edge);
  }
  // Further down the page, it must not cover the header instead.
  first.getBoundingClientRect = () => new DOMRect(0, 900, 200, 90);
  see(first);
  see();
  expect(bar()!.parentElement).toHaveAttribute('data-notice-bar', 'bottom');
});

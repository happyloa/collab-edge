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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('archives a board that changed after its settings were opened', async () => {
  const mutate = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  render(
    <BoardSettings
      initial={{
        id: 'board',
        workspaceId: 'workspace',
        name: 'Project',
        revision: 4,
        nameRevision: 1,
        archived: false,
      }}
      mutate={mutate}
      close={close}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Archive board' }));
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

import {
  act,
  cleanup,
  renderHook,
  render,
  screen,
  fireEvent,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cardFieldStatus } from '../components/board/card-field-status';
import { useCardDragging } from '../components/board/use-card-dragging';
import { useCardMovement } from '../components/board/use-card-movement';
import { BoardColumn } from '../components/board/board-column';
import { LocaleProvider } from '../components/ui/i18n';
import { CardDialog } from '../components/board/card-dialog';
import type { Pending, useBoard } from '../src/realtime/socket-client';
import type { BoardEvent, Command, Snapshot } from '../src/realtime/protocol';

const showModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'showModal',
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (showModalDescriptor)
    Object.defineProperty(
      HTMLDialogElement.prototype,
      'showModal',
      showModalDescriptor,
    );
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});
const card: Snapshot['cards'][number] = {
  id: 'card',
  boardId: 'board',
  columnId: 'backlog',
  title: 'Launch',
  description: '',
  assigneeId: null,
  dueDate: null,
  archived: false,
  position: 0,
  updatedRevision: 1,
  titleRevision: 1,
  descriptionRevision: 1,
  assigneeRevision: 1,
  dueDateRevision: 1,
};
const state: Snapshot = {
  board: {
    id: 'board',
    workspaceId: 'workspace',
    name: 'Project',
    revision: 1,
    nameRevision: 1,
    archived: false,
  },
  columns: [
    {
      id: 'backlog',
      boardId: 'board',
      title: 'Backlog',
      position: 0,
      updatedRevision: 1,
      titleRevision: 1,
    },
  ],
  cards: [card],
  comments: [],
  attachments: [],
};
const command: Extract<Command, { type: 'card.move' }> = {
  type: 'card.move',
  payload: { id: card.id, columnId: 'backlog', beforeId: null },
};
it('reveals a native date editor that emits focus without focusin', () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  render(
    <CardDialog
      initial={card}
      state={state}
      readOnly={false}
      mutate={vi.fn().mockResolvedValue(true)}
      close={vi.fn()}
      people={[]}
      reconnect={vi.fn()}
      connectionStatus="Connected"
      connectionError=""
      draftError=""
      ownerId="alice"
      draftLease={null}
      attachmentsEnabled={false}
      pending={[]}
      moveCard={vi.fn().mockResolvedValue(true)}
      moveMessage=""
    />,
  );
  const input = screen.getByLabelText('Due date', { exact: true });
  const content = input.closest('.card-detail-content')!;
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 500),
  );
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(20, 600, 280, 44),
  );
  const scroll = vi.fn();
  Object.defineProperty(input, 'scrollIntoView', { value: scroll });
  fireEvent(input, new FocusEvent('focus', { bubbles: false, composed: true }));
  expect(scroll).toHaveBeenCalledWith({
    block: 'center',
    inline: 'nearest',
    behavior: 'instant',
  });
});
function fieldStatus(pending: Pending[], current = card) {
  return cardFieldStatus({
    field: 'title',
    value: 'Launch',
    original: 'Launch',
    current,
    pending,
    busy: false,
    saveStatus: 'Draft saved on this device.',
  });
}
function update(state: Pending['state']): Pending {
  return {
    state,
    mutation: {
      clientMutationId: 'receipt',
      baseRevision: 1,
      command: {
        type: 'card.update',
        payload: { id: card.id, title: 'Launch' },
      },
    },
  };
}
it('does not call an optimistic matching field server-confirmed while its write is pending', () => {
  expect(fieldStatus([update('pending')])).toBe(
    'Waiting for server confirmation.',
  );
  expect(fieldStatus([update('conflicted')])).toBe(
    'Conflicting submission. Review your attempted value.',
  );
  expect(fieldStatus([update('failed')])).toBe(
    'Submission needs review. Your attempted value is preserved.',
  );
  expect(fieldStatus([])).toBe('Server-confirmed value.');
  const anotherValue = update('pending');
  anotherValue.mutation.command = {
    type: 'card.update',
    payload: { id: card.id, title: 'Queued edit' },
  };
  expect(fieldStatus([anotherValue], { ...card, title: 'Queued edit' })).toBe(
    'A submitted value is awaiting confirmation. Your input is preserved.',
  );
});
it('keeps independent fields confirmed and distinguishes a local draft from a changed server value', () => {
  const unrelated = update('pending');
  unrelated.mutation.command = {
    type: 'card.update',
    payload: { id: card.id, description: 'Other field' },
  };
  expect(fieldStatus([unrelated])).toBe('Server-confirmed value.');
  expect(fieldStatus([], { ...card, title: 'Teammate edit' })).toBe(
    'The server value changed. Review before submitting.',
  );
  expect(
    cardFieldStatus({
      field: 'title',
      value: 'My draft',
      original: 'Launch',
      current: card,
      pending: [],
      busy: false,
      saveStatus: 'Draft saved on this device.',
    }),
  ).toBe('Draft saved. Not yet submitted.');
});
function movement(snapshot = state) {
  const live: Pick<
    ReturnType<typeof useBoard>,
    'mutate' | 'activity' | 'pending'
  > = {
    mutate: vi
      .fn<ReturnType<typeof useBoard>['mutate']>()
      .mockImplementation(async (...args) => {
        args[2]?.('receipt');
        return true;
      }),
    activity: [],
    pending: [],
  };
  const hook = renderHook(
    ({ live }) => useCardMovement(live, 'alice', snapshot),
    {
      initialProps: { live },
    },
  );
  return { live, ...hook };
}
const event: BoardEvent = {
  boardId: 'board',
  revision: 2,
  eventId: 'event',
  clientMutationId: 'receipt',
  actorId: 'alice',
  type: 'card.move',
  payload: {},
  createdAt: '2026-10-31T00:00:00Z',
};
it('announces a move only after its exact server receipt, including a no-op move', async () => {
  const { result, rerender, live } = movement();
  await act(() => result.current.move(command));
  expect(result.current.message).toBe(
    'Moving Launch to Backlog. Waiting for server confirmation.',
  );
  rerender({
    live: {
      ...live,
      activity: [{ ...event, clientMutationId: 'another-tab' }],
    },
  });
  expect(result.current.message).toContain('Waiting for server confirmation.');
  rerender({ live: { ...live, activity: [event] } });
  expect(result.current.message).toBe('Moved Launch to Backlog.');
  expect(result.current.cardId).toBe(card.id);
});
it('forgets an earlier move when a card is opened, but not one still on its way', async () => {
  const { result, rerender, live } = movement();
  await act(() => result.current.move(command));
  act(() => result.current.reset());
  expect(result.current.message).toBe('');
  rerender({ live: { ...live, activity: [event] } });
  expect(result.current.message).toBe('Moved Launch to Backlog.');
  act(() => result.current.reset());
  expect(result.current.message).toBe('');
});
it('names the destination on rejected and server-failed moves without announcing success', async () => {
  const { result, rerender, live } = movement();
  await act(() => result.current.move(command));
  rerender({
    live: {
      ...live,
      pending: [
        {
          state: 'failed',
          mutation: { clientMutationId: 'receipt', baseRevision: 1, command },
        },
      ],
    },
  });
  expect(result.current.message).toBe(
    'Move of Launch to Backlog needs review. Your attempted move is preserved.',
  );
  rerender({ live });
  expect(result.current.message).toBe('');
  live.mutate = vi
    .fn<ReturnType<typeof useBoard>['mutate']>()
    .mockResolvedValue(false);
  rerender({ live });
  await act(() => result.current.move(command));
  expect(result.current.message).toBe(
    'Could not submit the move of Launch to Backlog. Your input is preserved.',
  );
  expect(result.current.destination('backlog')).toBe(
    'Destination: end of Backlog.',
  );
  live.mutate = vi
    .fn<ReturnType<typeof useBoard>['mutate']>()
    .mockRejectedValue(new Error('Socket closed'));
  rerender({ live });
  await act(async () => expect(await result.current.move(command)).toBe(false));
  expect(result.current.message).toContain('Could not submit');
});
it('announces the position a dragged card will take, not the card it is over', () => {
  const cards = ['A', 'B', 'C'].map((id, position) => ({
    ...card,
    id,
    title: id,
    position,
  }));
  const { result } = movement({
    ...state,
    columns: [
      ...state.columns,
      { ...state.columns[0]!, id: 'review', title: 'Review', position: 1 },
    ],
    cards: [...cards, { ...card, id: 'D', title: 'D', columnId: 'review' }],
  });
  const { destination } = result.current;
  expect(destination('B', 'A')).toBe('Destination: Backlog, before C.');
  expect(destination('C', 'A')).toBe('Destination: end of Backlog.');
  expect(destination('B', 'C')).toBe('Destination: Backlog, before B.');
  expect(destination('A', 'A')).toBe('Destination: Backlog, before B.');
  expect(destination('C', 'C')).toBe('Destination: end of Backlog.');
  expect(destination('D', 'A')).toBe('Destination: Review, before D.');
  expect(destination('review', 'A')).toBe('Destination: end of Review.');
  expect(destination('missing', 'A')).toBe(
    'Move cancelled. No destination selected.',
  );
});
it('puts a card dropped above the first one of a column before it', () => {
  const cards = [
    { ...card, id: 'first' },
    { ...card, id: 'second', position: 1 },
    // Not on the page, so it has no place to drop on.
    { ...card, id: 'archived', archived: true, position: -1 },
  ];
  const { result } = renderHook(() => useCardDragging(cards, state.columns));
  const rects = new Map([
    ['backlog', new DOMRect(0, 0, 280, 400)],
    ['second', new DOMRect(10, 150, 260, 80)],
    ['first', new DOMRect(10, 60, 260, 80)],
  ]);
  const over = (y: number) =>
    result.current.collisionDetection({
      active: { id: 'second' },
      // Its handle is at the top right.
      collisionRect: new DOMRect(10, y - 25, 260, 80),
      droppableRects: rects,
      droppableContainers: [...rects.keys()].map((id) => ({ id })),
      pointerCoordinates: { x: 250, y },
    } as unknown as Parameters<typeof result.current.collisionDetection>[0])[0]
      ?.id;
  expect([2, 20, 55, 65].map(over)).toEqual(Array(4).fill('first'));
  expect(over(350)).toBe('backlog');
});
function boardColumn(props: Partial<Parameters<typeof BoardColumn>[0]> = {}) {
  return (
    <BoardColumn
      column={state.columns[0]!}
      index={0}
      columns={state.columns}
      revision={1}
      cards={[card]}
      hiddenCards={[]}
      readOnly={false}
      filtered={false}
      people={[]}
      commentCounts={new Map()}
      pending={[]}
      mutate={vi.fn().mockResolvedValue(true)}
      openCard={vi.fn()}
      {...props}
    />
  );
}
it('submits a column rename from the revision where typing began, then follows the current name', async () => {
  const mutate = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const named = (title: string, revision: number) =>
    boardColumn({
      column: { ...state.columns[0]!, title },
      revision,
      mutate,
    });
  const { rerender } = render(named('Backlog', 1));
  const field = screen.getByDisplayValue<HTMLInputElement>('Backlog');
  const save = async () => {
    await act(async () => fireEvent.submit(field.form!));
  };
  fireEvent.input(field, { target: { value: 'To d' } });
  rerender(named('Doing', 2));
  fireEvent.input(field, { target: { value: 'To do' } });
  // The first answer is a refusal, which must keep both text and revision.
  await save();
  await save();
  const rename = {
    type: 'column.rename',
    payload: { id: 'backlog', title: 'To do' },
  };
  expect(mutate.mock.calls).toEqual([
    [rename, 1],
    [rename, 1],
  ]);
  expect(field.value).toBe('Doing');
  rerender(named('Later', 5));
  expect(field.value).toBe('Later');
  fireEvent.input(field, { target: { value: 'To do' } });
  await save();
  expect(mutate).toHaveBeenLastCalledWith(rename, 5);
});
const waiting = (command: Command, baseRevision = 1): Pending => ({
  state: 'pending',
  mutation: { clientMutationId: 'own', baseRevision, command },
});
it.each(['column.create', 'column.rename'] as const)(
  'does not let a column rename conflict with an own %s before it',
  async (type) => {
    const mutate = vi.fn().mockResolvedValue(true);
    const named = (revision: number, pending: Pending[]) =>
      boardColumn({ revision, pending, mutate });
    const { title } = state.columns[0]!;
    const own = waiting({ type, payload: { id: 'backlog', title } });
    const { rerender } = render(named(1, [own]));
    const field = screen.getByDisplayValue<HTMLInputElement>('Backlog');
    const save = () => act(async () => fireEvent.submit(field.form!));
    fireEvent.input(field, { target: { value: ' Ideas ' } });
    await save();
    expect(mutate).not.toHaveBeenCalled();
    expect(field.value).toBe(' Ideas ');
    rerender(named(2, []));
    await save();
    // Trimmed as on the server, or its answer would look like another name.
    expect(mutate.mock.calls).toEqual([
      [
        { type: 'column.rename', payload: { id: 'backlog', title: 'Ideas' } },
        2,
      ],
    ]);
  },
);
it('bases a column rename on an own earlier one that is still unconfirmed', async () => {
  const mutate = vi.fn().mockResolvedValue(false);
  const named = (title: string, revision: number, pending: Pending[] = []) =>
    boardColumn({
      column: { ...state.columns[0]!, title },
      revision,
      pending,
      mutate,
    });
  const own = (baseRevision: number) => [
    waiting(
      { type: 'column.rename', payload: { id: 'backlog', title: 'Mine' } },
      baseRevision,
    ),
  ];
  // Revision 4 includes a name that this one hides.
  const { rerender } = render(named('Mine', 4, own(3)));
  const field = screen.getByDisplayValue<HTMLInputElement>('Mine');
  const save = async () => {
    await act(async () => fireEvent.submit(field.form!));
    return mutate.mock.lastCall![1] as number;
  };
  fireEvent.input(field, { target: { value: 'Mine, improved' } });
  rerender(named('Theirs', 4));
  expect(await save()).toBe(3);
  // Retried and confirmed: the user's own change is no conflict.
  rerender(named('Mine', 4, own(4)));
  rerender(named('Mine', 5));
  expect(await save()).toBe(5);
  rerender(named('Theirs again', 6));
  expect(await save()).toBe(3);
});
it('holds the removal of a column until own renames and moves are confirmed', () => {
  const mutate = vi.fn().mockResolvedValue(true);
  const column = (...commands: Command[]) =>
    boardColumn({ pending: commands.map((own) => waiting(own)), mutate });
  const title = 'Ideas';
  const { rerender } = render(column());
  const remove = screen.getByRole('button', { name: 'Remove empty column' });
  for (const own of [
    { type: 'column.create', payload: { id: 'backlog', title } },
    { type: 'column.rename', payload: { id: 'backlog', title } },
    // Moving any column renumbers this one.
    { type: 'column.move', payload: { id: 'review', beforeId: 'backlog' } },
  ] as const) {
    rerender(column(own));
    fireEvent.click(remove);
    expect(remove.title).toBe('Waiting for server confirmation.');
  }
  expect(mutate).not.toHaveBeenCalled();
  rerender(column({ type: 'column.rename', payload: { id: 'review', title } }));
  fireEvent.click(remove);
  expect(mutate.mock.calls).toEqual([
    [{ type: 'column.remove', payload: { id: 'backlog' } }],
  ]);
});
it('keeps what is typed while a card is added, and a refused title', async () => {
  const mutate = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  render(boardColumn({ mutate }));
  const field = screen.getByPlaceholderText<HTMLInputElement>('Add a card…');
  const add = async (title: string, next: string) => {
    fireEvent.input(field, { target: { value: title } });
    fireEvent.submit(field.form!);
    expect(field.value).toBe('');
    fireEvent.input(field, { target: { value: next } });
    await act(async () => {});
    return field.value;
  };
  expect(await add('Third', 'Fourth')).toBe('Fourth');
  expect(await add('Fourth', '')).toBe('Fourth');
  expect(await add('Fourth', 'Fifth')).toBe('Fourth Fifth');
});
it('says where a new card went when the filters hide it', async () => {
  const mutate = vi
    .fn<Parameters<typeof BoardColumn>[0]['mutate']>()
    .mockResolvedValue(true);
  const props = { filtered: true, cards: [], mutate };
  const { rerender } = render(boardColumn(props));
  const field = screen.getByPlaceholderText<HTMLInputElement>('Add a card…');
  const status = screen.getByRole('status');
  fireEvent.input(field, { target: { value: 'Plan' } });
  await act(async () => fireEvent.submit(field.form!));
  const id = mutate.mock.calls[0]![0].payload.id;
  const added = { ...card, id, title: 'Plan' };
  // Shown in the column, so there is nothing to explain.
  rerender(boardColumn({ ...props, cards: [added] }));
  expect(status.textContent).toBe('');
  rerender(boardColumn({ ...props, hiddenCards: [card, added] }));
  expect(status.textContent).toBe('Added Plan. Clear filters to see it.');
  fireEvent.input(field, { target: { value: 'N' } });
  expect(status.textContent).toBe('');
});
it('translates the drag handle role and rejects blank titles before submitting', () => {
  render(
    <LocaleProvider initialLocale="zh-TW">{boardColumn()}</LocaleProvider>,
  );
  expect(
    screen
      .getByRole('button', { name: '移動 Launch' })
      .getAttribute('aria-roledescription'),
  ).toBe('可排序');
  const input = screen.getByPlaceholderText<HTMLInputElement>('新增卡片…');
  fireEvent.change(input, { target: { value: '  ' } });
  expect(input.checkValidity()).toBe(false);
  fireEvent.change(input, { target: { value: ' Plan ' } });
  expect(input.checkValidity()).toBe(true);
});

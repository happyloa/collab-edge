import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  CommentList,
  type CommentEdit,
} from '../components/board/comment-list';
import type { Command, Snapshot } from '../src/realtime/protocol';
import type { Pending } from '../src/realtime/socket-client';

afterEach(cleanup);

const mine: Snapshot['comments'][number] = {
  id: 'mine',
  cardId: 'card',
  boardId: 'board',
  actorId: 'alice',
  body: 'My note',
  createdAt: '2026-11-01T00:00:00Z',
};
const theirs = { ...mine, id: 'theirs', actorId: 'bob', body: 'Bob note' };
const imported = {
  ...mine,
  id: 'imported',
  body: 'Old note',
  importedAuthorName: 'Carol',
};

function Harness({
  comments = [mine, theirs],
  canModerate = false,
  readOnly = false,
  initialEdit = null,
  pending,
  submit,
}: {
  comments?: Snapshot['comments'];
  canModerate?: boolean;
  readOnly?: boolean;
  initialEdit?: CommentEdit | null;
  pending?: Pending[];
  submit: (command: Command, base?: number) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState<CommentEdit | null>(initialEdit);
  return (
    <section>
      <h2 tabIndex={-1} data-conversation-heading>
        Conversation
      </h2>
      <CommentList
        comments={comments}
        people={[{ id: 'bob', name: 'Bob Lee' }]}
        userId="alice"
        canModerate={canModerate}
        readOnly={readOnly}
        busy={false}
        pending={pending}
        revision={7}
        edit={edit}
        onEdit={setEdit}
        submit={submit}
      />
    </section>
  );
}

it('offers editing only on the reader’s own comments and submits from the revision the edit began at', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(<Harness submit={submit} />);
  // Each comment names its author; someone no longer in the workspace is
  // labelled instead of left blank.
  expect(screen.getByText('Bob Lee')).toBeInTheDocument();
  expect(screen.getByText('Former member')).toBeInTheDocument();
  // Bob's comment has no controls for Alice.
  expect(screen.getAllByRole('button', { name: 'Edit comment' })).toHaveLength(
    1,
  );
  expect(
    screen.getAllByRole('button', { name: 'Delete comment' }),
  ).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: 'Edit comment' }));
  const editor = screen.getByRole('textbox', { name: 'Edit comment' });
  expect(editor).toHaveFocus();
  expect(editor).toHaveValue('My note');
  fireEvent.change(editor, { target: { value: '  My better note ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));

  await screen.findByRole('button', { name: 'Edit comment' });
  expect(submit).toHaveBeenCalledWith(
    { type: 'comment.update', payload: { id: 'mine', body: 'My better note' } },
    7,
  );
  // Focus returns in an effect that can run after the button reappears.
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Edit comment' })).toHaveFocus(),
  );
});

it('waits for an own edit to be confirmed before changing the comment again', () => {
  const submit = vi.fn().mockResolvedValue(true);
  const own: Pending = {
    state: 'pending',
    mutation: {
      clientMutationId: 'edit',
      baseRevision: 6,
      command: {
        type: 'comment.update',
        payload: { id: 'mine', body: 'My note' },
      },
    },
  };
  const { rerender } = render(<Harness submit={submit} pending={[own]} />);
  const edit = screen.getByRole('button', { name: 'Edit comment' });
  fireEvent.click(edit);
  fireEvent.click(screen.getByRole('button', { name: 'Delete comment' }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Confirm delete comment' }),
  ).not.toBeInTheDocument();
  expect(edit).toHaveAttribute('title', 'Waiting for server confirmation.');
  rerender(<Harness submit={submit} />);
  fireEvent.click(edit);
  expect(screen.getByRole('textbox', { name: 'Edit comment' })).toHaveFocus();
});

it('keeps the edit open when the change could not be queued and skips unchanged text', async () => {
  const submit = vi.fn().mockResolvedValue(false);
  render(<Harness submit={submit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit comment' }));
  const editor = screen.getByRole('textbox', { name: 'Edit comment' });
  fireEvent.change(editor, { target: { value: 'Unsaved words' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('textbox', { name: 'Edit comment' })).toHaveValue(
    'Unsaved words',
  );

  // Saving the original text closes the editor without a mutation.
  fireEvent.change(editor, { target: { value: 'My note' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));
  await screen.findByRole('button', { name: 'Edit comment' });
  expect(submit).toHaveBeenCalledTimes(1);
});

it('asks before deleting and lets a workspace owner delete others’ comments', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(<Harness submit={submit} canModerate />);
  const buttons = screen.getAllByRole('button', { name: 'Delete comment' });
  expect(buttons).toHaveLength(2);
  // Moderation never includes rewriting.
  expect(screen.getAllByRole('button', { name: 'Edit comment' })).toHaveLength(
    1,
  );

  fireEvent.click(buttons[1], { detail: 1 });
  // The second half of a double-click has not read the question.
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm delete comment' }),
    { detail: 2 },
  );
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(
    screen.queryByRole('button', { name: 'Confirm delete comment' }),
  ).not.toBeInTheDocument();
  // Cancel is gone, so focus belongs on the button beside it.
  expect(buttons[1]).toHaveFocus();

  fireEvent.click(screen.getAllByRole('button', { name: 'Delete comment' })[1]);
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm delete comment' }),
  );
  await vi.waitFor(() =>
    expect(submit).toHaveBeenCalledWith({
      type: 'comment.remove',
      payload: { id: 'theirs' },
    }),
  );
  await vi.waitFor(() =>
    expect(screen.getByRole('heading', { name: 'Conversation' })).toHaveFocus(),
  );
});

it('shows edited and imported comments without edit controls where they do not apply', () => {
  render(
    <Harness
      submit={vi.fn()}
      comments={[
        { ...mine, editedAt: '2026-11-02T00:00:00Z' },
        imported,
        {
          ...imported,
          id: 'unnamed',
          importedAuthorName: '9f258724-c4ed-4e86-9c29-c64e31d881d6',
        },
      ]}
    />,
  );
  expect(screen.getByText('Edited')).toBeInTheDocument();
  expect(
    screen.getByText('Imported author: Carol (unverified)'),
  ).toBeInTheDocument();
  // The restore stores an ID for an author the file does not name.
  expect(
    screen.getByText('Imported author: Former member (unverified)'),
  ).toBeInTheDocument();
  // The imported comment can be deleted by its importer but not rewritten.
  expect(screen.getAllByRole('button', { name: 'Edit comment' })).toHaveLength(
    1,
  );
  expect(
    screen.getAllByRole('button', { name: 'Delete comment' }),
  ).toHaveLength(3);
  cleanup();
  render(<Harness submit={vi.fn()} readOnly />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('keeps unsent text visible when the comment being edited is gone', () => {
  render(
    <Harness
      submit={vi.fn()}
      comments={[theirs]}
      initialEdit={{ id: 'mine', body: 'Half-written', baseRevision: 5 }}
    />,
  );
  expect(
    screen.getByRole('textbox', { name: 'Unsent comment edit' }),
  ).toHaveValue('Half-written');
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
  expect(
    screen.queryByRole('textbox', { name: 'Unsent comment edit' }),
  ).not.toBeInTheDocument();
});

it('moves focus to the unsent text when the comment being edited is deleted', () => {
  const { rerender } = render(<Harness submit={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit comment' }));
  expect(screen.getByRole('textbox', { name: 'Edit comment' })).toHaveFocus();
  rerender(<Harness submit={vi.fn()} comments={[theirs]} />);
  expect(
    screen.getByRole('textbox', { name: 'Unsent comment edit' }),
  ).toHaveFocus();
});

it('says why a comment of only spaces is not saved', () => {
  const submit = vi.fn();
  render(<Harness submit={submit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit comment' }));
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Edit comment',
  });
  fireEvent.change(editor, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save comment' }));
  expect(submit).not.toHaveBeenCalled();
  expect(editor.validationMessage).toBe('Enter some text.');
  fireEvent.input(editor, { target: { value: 'Words' } });
  expect(editor.validationMessage).toBe('');
});

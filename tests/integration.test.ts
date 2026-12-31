import { env } from 'cloudflare:workers';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { POST as uploadRoute } from '../app/api/cards/[cardId]/attachments/route';
import {
  GET as downloadRoute,
  DELETE as removeRoute,
} from '../app/api/attachments/[attachmentId]/route';
import { it, expect, beforeEach } from 'vitest';
import { POST as demoRoute } from '../app/api/auth/demo/route';
import { createSession } from '../src/auth/session';
import { digest } from '../src/auth/crypto';
import {
  serverMessage,
  HEARTBEAT,
  type ServerMessage,
  type Command,
} from '../src/realtime/protocol';
import { applyEvent, byPosition } from '../src/realtime/board-reducer';
import { LIMITS } from '../src/lib/limits';
import { USAGE_LIMIT_MESSAGE } from '../src/lib/errors';
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM quotas').run();
});
async function fixture(role = 'OWNER') {
  const userId = crypto.randomUUID(),
    workspaceId = crypto.randomUUID(),
    boardId = crypto.randomUUID(),
    columnId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO users(id,email,name,password,created_at) VALUES(?,?,?,?,?)',
    ).bind(userId, `${userId}@test.dev`, 'Alice', 'unused', Date.now()),
    env.DB.prepare('INSERT INTO workspaces VALUES(?,?,?)').bind(
      workspaceId,
      'Acme',
      userId,
    ),
    env.DB.prepare('INSERT INTO workspace_members VALUES(?,?,?)').bind(
      workspaceId,
      userId,
      role,
    ),
    env.DB.prepare(
      'INSERT INTO boards(id,workspace_id,name,revision) VALUES(?,?,?,0)',
    ).bind(boardId, workspaceId, 'Launch'),
    env.DB.prepare('INSERT INTO board_columns VALUES(?,?,?,?,0,0)').bind(
      columnId,
      boardId,
      'Backlog',
      0,
    ),
  ]);
  const cookie = (
    await createSession(userId, new Request('https://test.dev'))
  ).split(';')[0];
  const stub = env.BOARD_ROOMS.getByName(boardId);
  const response = await stub.fetch(
    new Request(`https://test.dev/realtime/${boardId}`, {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://test.dev',
        Cookie: cookie,
      },
    }),
  );
  expect(response.status).toBe(101);
  const ws = response.webSocket!;
  ws.accept();
  const messages: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener('message', (e) => {
    messages.push(serverMessage.parse(JSON.parse(String(e.data))));
    waiters.splice(0).forEach((w) => w());
  });
  async function next(type: ServerMessage['type']): Promise<ServerMessage> {
    for (let tries = 0; tries < 30; tries++) {
      const index = messages.findIndex((m) => m.type === type);
      if (index >= 0) return messages.splice(index, 1)[0];
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    throw new Error(`Missing ${type}: ${JSON.stringify(messages)}`);
  }
  function mutate(
    command: Command,
    baseRevision = 0,
    clientMutationId = crypto.randomUUID(),
  ) {
    ws.send(
      JSON.stringify({
        type: 'mutate',
        mutation: { command, baseRevision, clientMutationId },
      }),
    );
    return clientMutationId;
  }
  return { ws, next, mutate, stub, boardId, columnId, userId, workspaceId };
}
it('persists board lifecycle events and deduplicates archive delivery', async () => {
  const f = await fixture();
  try {
    f.mutate({
      type: 'board.rename',
      payload: { id: f.boardId, title: 'Renamed board' },
    });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    const command = {
      type: 'board.archive' as const,
      payload: { id: f.boardId },
    };
    const id = f.mutate(command, 1);
    expect(await f.next('ack')).toMatchObject({ revision: 2 });
    f.mutate(command, 1, id);
    expect(await f.next('ack')).toMatchObject({ revision: 2 });
    expect(
      await env.DB.prepare(
        'SELECT name,name_revision,archived,revision FROM boards WHERE id=?',
      )
        .bind(f.boardId)
        .first(),
    ).toMatchObject({
      name: 'Renamed board',
      name_revision: 1,
      archived: 1,
      revision: 2,
    });
    f.mutate(
      {
        type: 'column.create',
        payload: { id: crypto.randomUUID(), title: 'Rejected' },
      },
      2,
    );
    expect(await f.next('error')).toMatchObject({
      message: 'This board is archived',
    });
  } finally {
    f.ws.close();
  }
});

it('persists metadata and restores cards and boards without deleting history', async () => {
  const f = await fixture();
  const cardId = crypto.randomUUID();
  try {
    f.mutate({
      type: 'card.create',
      payload: { id: cardId, columnId: f.columnId, title: 'Track this' },
    });
    await f.next('ack');
    f.mutate(
      {
        type: 'card.update',
        payload: { id: cardId, assigneeId: crypto.randomUUID() },
      },
      1,
    );
    expect(await f.next('error')).toMatchObject({
      message: 'Assignee must be a current workspace member',
    });
    expect((await f.stub.snapshot(f.boardId, f.userId)).board.revision).toBe(1);
    f.mutate(
      {
        type: 'card.update',
        payload: { id: cardId, assigneeId: f.userId, dueDate: '2027-01-15' },
      },
      1,
    );
    await f.next('ack');
    f.mutate(
      { type: 'card.update', payload: { id: cardId, dueDate: '2027-01-16' } },
      1,
    );
    await f.next('conflict');
    f.mutate({ type: 'card.archive', payload: { id: cardId } }, 2);
    await f.next('ack');
    const restoreId = crypto.randomUUID();
    f.mutate({ type: 'card.restore', payload: { id: cardId } }, 3, restoreId);
    await f.next('ack');
    f.mutate({ type: 'card.restore', payload: { id: cardId } }, 3, restoreId);
    expect(await f.next('ack')).toMatchObject({ revision: 4 });
    f.mutate({ type: 'board.archive', payload: { id: f.boardId } }, 4);
    await f.next('ack');
    f.mutate({ type: 'board.restore', payload: { id: f.boardId } }, 4);
    await f.next('conflict');
    f.mutate({ type: 'board.restore', payload: { id: f.boardId } }, 5);
    await f.next('ack');
    const snapshot = await f.stub.snapshot(f.boardId, f.userId);
    expect(snapshot.board).toMatchObject({ revision: 6, archived: false });
    expect(snapshot.cards[0]).toMatchObject({
      archived: false,
      assigneeId: f.userId,
      dueDate: '2027-01-15',
      assigneeRevision: 2,
      dueDateRevision: 2,
    });
    expect(
      (
        await env.DB.prepare(
          'SELECT COUNT(*) AS count FROM board_events WHERE board_id=?',
        )
          .bind(f.boardId)
          .first<{ count: number }>()
      )?.count,
    ).toBe(6);
  } finally {
    f.ws.close();
  }
});
it('commits one revision atomically, deduplicates, replays, and falls back to snapshots', async () => {
  const f = await fixture();
  try {
    const cardId = crypto.randomUUID();
    const command = {
      type: 'card.create' as const,
      payload: { id: cardId, columnId: f.columnId, title: 'First card' },
    };
    const mutationId = f.mutate(command);
    const ack = await f.next('ack');
    expect(ack).toMatchObject({ revision: 1 });
    f.mutate(command, 0, mutationId);
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    const snapshot = await f.stub.snapshot(f.boardId, f.userId);
    expect(snapshot.cards).toHaveLength(1);
    expect(snapshot.board.revision).toBe(1);
    f.mutate(
      { type: 'card.update', payload: { id: cardId, title: 'Changed' } },
      1,
    );
    expect(await f.next('ack')).toMatchObject({ revision: 2 });
    f.mutate(
      { type: 'card.update', payload: { id: cardId, title: 'Stale' } },
      1,
    );
    expect(await f.next('conflict')).toMatchObject({ serverRevision: 2 });
    // Drain live events before asserting replay.
    await f.next('event');
    await f.next('event');
    await f.next('event');
    f.ws.send(JSON.stringify({ type: 'resync', lastSeenRevision: 1 }));
    expect(await f.next('event')).toMatchObject({ event: { revision: 2 } });
    f.ws.send(JSON.stringify({ type: 'resync', lastSeenRevision: 999 }));
    expect(await f.next('snapshot')).toMatchObject({
      snapshot: { board: { revision: 2 } },
    });
  } finally {
    f.ws.close();
  }
});
it('reorders a full column in one transactional D1 update', async () => {
  const f = await fixture();
  const ids = Array.from({ length: 120 }, () => crypto.randomUUID());
  try {
    await env.DB.prepare(
      `INSERT INTO cards(id,board_id,column_id,title,description,position,archived,updated_revision,title_revision,description_revision)
       SELECT value, ?, ?, 'Bulk card', '', CAST(key AS INTEGER), 0, 0, 0, 0
       FROM json_each(?)`,
    )
      .bind(f.boardId, f.columnId, JSON.stringify(ids))
      .run();
    f.mutate({
      type: 'card.move',
      payload: {
        id: ids[119],
        columnId: f.columnId,
        beforeId: ids[0],
      },
    });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    const rows = await env.DB.prepare(
      'SELECT id,position,updated_revision FROM cards WHERE board_id=? ORDER BY position',
    )
      .bind(f.boardId)
      .all<{ id: string; position: number; updated_revision: number }>();
    expect(rows.results.map((row) => row.id)).toEqual([
      ids[119],
      ...ids.slice(0, 119),
    ]);
    expect(rows.results.map((row) => row.position)).toEqual(
      Array.from({ length: 120 }, (_, index) => index),
    );
    expect(rows.results.every((row) => row.updated_revision === 1)).toBe(true);
    expect((await f.stub.snapshot(f.boardId, f.userId)).board.revision).toBe(1);
    await env.DB.prepare('UPDATE quotas SET used=2000 WHERE key=?')
      .bind(`mutations:${new Date().toISOString().slice(0, 10)}`)
      .run();
    f.mutate(
      {
        type: 'card.move',
        payload: { id: ids[119], columnId: f.columnId, beforeId: null },
      },
      1,
    );
    await f.next('error');
    const afterFailure = await env.DB.prepare(
      'SELECT id FROM cards WHERE board_id=? ORDER BY position',
    )
      .bind(f.boardId)
      .all<{ id: string }>();
    expect(afterFailure.results.map((row) => row.id)).toEqual([
      ids[119],
      ...ids.slice(0, 119),
    ]);
    expect((await f.stub.snapshot(f.boardId, f.userId)).board.revision).toBe(1);
  } finally {
    f.ws.close();
  }
});
it('stores moves without card contents and replays both move formats', async () => {
  const f = await fixture();
  const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
  try {
    await env.DB.prepare(
      `INSERT INTO cards(id,board_id,column_id,title,description,position,archived,updated_revision,title_revision,description_revision)
       SELECT value, ?, ?, 'Long card', ?, CAST(key AS INTEGER), 0, 0, 0, 0
       FROM json_each(?)`,
    )
      .bind(f.boardId, f.columnId, '說明'.repeat(2000), JSON.stringify(ids))
      .run();
    f.mutate({
      type: 'board.rename',
      payload: { id: f.boardId, title: 'Before the move' },
    });
    await f.next('event');
    const before = await f.stub.snapshot(f.boardId, f.userId);
    f.mutate(
      {
        type: 'card.move',
        payload: { id: ids[2], columnId: f.columnId, beforeId: ids[0] },
      },
      1,
    );
    await f.next('event');
    const after = await f.stub.snapshot(f.boardId, f.userId);
    expect([...after.cards].sort(byPosition).map((card) => card.id)).toEqual([
      ids[2],
      ids[0],
      ids[1],
    ]);
    const stored = await env.DB.prepare(
      'SELECT length(CAST(payload AS BLOB)) AS bytes FROM board_events WHERE board_id=? AND revision=2',
    )
      .bind(f.boardId)
      .first<{ bytes: number }>();
    expect(stored!.bytes).toBeLessThan(1000);
    const replayed = async () => {
      f.ws.send(JSON.stringify({ type: 'resync', lastSeenRevision: 1 }));
      const message = await f.next('event');
      if (message.type !== 'event') throw new Error('Expected an event');
      return applyEvent(before, message.event);
    };
    expect(await replayed()).toEqual(after);
    // Events stored before moves were slimmed down carry complete cards.
    await env.DB.prepare(
      'UPDATE board_events SET payload=? WHERE board_id=? AND revision=2',
    )
      .bind(
        JSON.stringify({ columns: [], cards: after.cards, comments: [] }),
        f.boardId,
      )
      .run();
    expect(await replayed()).toEqual(after);
  } finally {
    f.ws.close();
  }
});
it('rejects viewer mutations on the server', async () => {
  const f = await fixture('VIEWER');
  try {
    f.mutate({
      type: 'card.create',
      payload: {
        id: crypto.randomUUID(),
        columnId: f.columnId,
        title: 'Forbidden',
      },
    });
    expect(await f.next('error')).toMatchObject({
      message: 'Viewers cannot make changes',
    });
    expect((await f.stub.snapshot(f.boardId, f.userId)).board.revision).toBe(0);
  } finally {
    f.ws.close();
  }
});
it('keeps a demoted editor connected and tells the browser its new role', async () => {
  const f = await fixture('EDITOR');
  const rename = (title: string) =>
    f.mutate({ type: 'board.rename', payload: { id: f.boardId, title } });
  const setRole = (role: string) =>
    env.DB.prepare(
      'UPDATE workspace_members SET role=? WHERE workspace_id=? AND user_id=?',
    )
      .bind(role, f.workspaceId, f.userId)
      .run();
  try {
    expect(await f.next('ready')).toMatchObject({ role: 'EDITOR' });
    await setRole('VIEWER');
    const refused = rename('Refused');
    expect(await f.next('role')).toEqual({ type: 'role', role: 'VIEWER' });
    expect(await f.next('error')).toEqual({
      type: 'error',
      clientMutationId: refused,
      message: 'Viewers cannot make changes',
    });
    f.ws.send(JSON.stringify({ type: 'resync', lastSeenRevision: 0 }));
    expect(await f.next('snapshot')).toMatchObject({
      snapshot: { board: { name: 'Launch', revision: 0 } },
    });
    await setRole('EDITOR');
    rename('Allowed again');
    expect(await f.next('role')).toEqual({ type: 'role', role: 'EDITOR' });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    // Losing membership altogether still ends the connection.
    const closed = new Promise<number>((resolve) =>
      f.ws.addEventListener('close', (event) => resolve(event.code), {
        once: true,
      }),
    );
    await env.DB.prepare(
      'DELETE FROM workspace_members WHERE workspace_id=? AND user_id=?',
    )
      .bind(f.workspaceId, f.userId)
      .run();
    rename('Outsider');
    expect(await f.next('error')).toMatchObject({
      message: 'Workspace access denied',
    });
    expect(await closed).toBe(1008);
  } finally {
    f.ws.close();
  }
});
it('revokes event and presence recipients after workspace access is removed', async () => {
  const f = await fixture();
  const otherId = crypto.randomUUID();
  let other: WebSocket | undefined;
  try {
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users(id,email,name,password,created_at) VALUES(?,?,?,?,?)',
      ).bind(otherId, `${otherId}@test.dev`, 'Bob', 'unused', Date.now()),
      env.DB.prepare('INSERT INTO workspace_members VALUES(?,?,?)').bind(
        f.workspaceId,
        otherId,
        'EDITOR',
      ),
    ]);
    const cookie = (
      await createSession(otherId, new Request('https://test.dev'))
    ).split(';')[0];
    const response = await f.stub.fetch(
      new Request(`https://test.dev/realtime/${f.boardId}`, {
        headers: {
          Upgrade: 'websocket',
          Origin: 'https://test.dev',
          Cookie: cookie,
        },
      }),
    );
    expect(response.status).toBe(101);
    other = response.webSocket!;
    other.accept();
    const otherMessages: ServerMessage[] = [];
    other.addEventListener('message', (e) => {
      otherMessages.push(serverMessage.parse(JSON.parse(String(e.data))));
    });
    const closed = new Promise<void>((resolve) => {
      other?.addEventListener('close', () => resolve(), { once: true });
    });
    await env.DB.prepare(
      'DELETE FROM workspace_members WHERE workspace_id=? AND user_id=?',
    )
      .bind(f.workspaceId, otherId)
      .run();
    f.mutate({
      type: 'board.rename',
      payload: { id: f.boardId, title: 'Still private' },
    });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    await closed;
    expect(
      otherMessages.some(
        (message) => message.type === 'event' && message.event.revision === 1,
      ),
    ).toBe(false);
    f.ws.send(JSON.stringify({ type: 'presence', status: 'active' }));
    for (let i = 0; i < 4; i++) {
      const message = await f.next('presence');
      if (message.type !== 'presence') continue;
      if (message.users.every((user) => user.userId === f.userId)) return;
    }
    throw new Error('Revoked user remained in presence');
  } finally {
    other?.close();
    f.ws.close();
  }
});
it('keeps a user active when only one of their board tabs is idle', async () => {
  const f = await fixture();
  let second: WebSocket | undefined;
  function nextMessage(socket: WebSocket, type: ServerMessage['type']) {
    return new Promise<ServerMessage>((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.removeEventListener('message', receive);
        reject(new Error(`Missing ${type}`));
      }, 5000);
      function receive(event: MessageEvent) {
        const message = serverMessage.parse(JSON.parse(String(event.data)));
        if (message.type !== type) return;
        clearTimeout(timeout);
        socket.removeEventListener('message', receive);
        resolve(message);
      }
      socket.addEventListener('message', receive);
    });
  }
  try {
    const cookie = (
      await createSession(f.userId, new Request('https://test.dev'))
    ).split(';')[0];
    const response = await f.stub.fetch(
      new Request(`https://test.dev/realtime/${f.boardId}`, {
        headers: {
          Upgrade: 'websocket',
          Origin: 'https://test.dev',
          Cookie: cookie,
        },
      }),
    );
    expect(response.status).toBe(101);
    second = response.webSocket!;
    second.accept();
    const pong = nextMessage(second, 'pong');
    second.send(JSON.stringify({ type: 'ping' }));
    await pong;

    const stillActive = nextMessage(second, 'presence');
    second.send(JSON.stringify({ type: 'presence', status: 'idle' }));
    expect(await stillActive).toMatchObject({
      users: [{ userId: f.userId, status: 'active' }],
    });

    const nowIdle = nextMessage(second, 'presence');
    f.ws.send(JSON.stringify({ type: 'presence', status: 'idle' }));
    expect(await nowIdle).toMatchObject({
      users: [{ userId: f.userId, status: 'idle' }],
    });
  } finally {
    second?.close();
    f.ws.close();
  }
});
it('rolls back entity, revision and event if persistence fails', async () => {
  const f = await fixture();
  try {
    await env.DB.prepare('INSERT INTO quotas VALUES(?,2000)')
      .bind(`mutations:${new Date().toISOString().slice(0, 10)}`)
      .run();
    f.mutate({
      type: 'card.create',
      payload: {
        id: crypto.randomUUID(),
        columnId: f.columnId,
        title: 'Rolled back',
      },
    });
    expect(await f.next('error')).toMatchObject({
      message: USAGE_LIMIT_MESSAGE,
    });
    const snapshot = await f.stub.snapshot(f.boardId, f.userId);
    expect(snapshot.cards).toHaveLength(0);
    expect(snapshot.board.revision).toBe(0);
    const count = await env.DB.prepare(
      'SELECT count(*) AS n FROM board_events WHERE board_id=?',
    )
      .bind(f.boardId)
      .first<{ n: number }>();
    expect(count?.n).toBe(0);
  } finally {
    f.ws.close();
  }
});
it('enforces a persistent limiter rather than per-isolate counters', async () => {
  const limiter = env.AUTH_LIMITER.getByName(crypto.randomUUID());
  expect(await limiter.consume({ limit: 2, windowMs: 60000 })).toBe(true);
  expect(await limiter.consume({ limit: 2, windowMs: 60000 })).toBe(true);
  expect(await limiter.consume({ limit: 2, windowMs: 60000 })).toBe(false);
});
it('tells a throttled demo visitor when to try again', async () => {
  const ip = crypto.randomUUID();
  const limiter = env.AUTH_LIMITER.getByName(`demo:${await digest(ip)}`);
  for (let attempt = 0; attempt < 10; attempt++)
    await limiter.consume({ limit: 10, windowMs: 60000 });
  const response = await demoRoute(
    new Request('https://test.dev/api/auth/demo', {
      method: 'POST',
      headers: {
        Origin: 'https://test.dev',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': ip,
      },
      body: JSON.stringify({ person: 'Alice' }),
    }),
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('60');
  expect(await response.json()).toEqual({
    error: 'Too many requests. Please wait a minute.',
    code: 'RATE_LIMITED',
  });
});
async function setDailyUse(limiterName: string, count: number) {
  const limiter = env.AUTH_LIMITER.getByName(limiterName);
  await limiter.consume({ limit: 1, windowMs: 86400000 });
  await runInDurableObject(limiter, (_, state) => {
    state.storage.sql.exec('UPDATE rate SET count=?', count);
  });
}
it('reports an exhausted daily demo allowance as a usage limit, not a throttle', async () => {
  await setDailyUse('demo-global', 100);
  try {
    const response = await demoRoute(
      new Request('https://test.dev/api/auth/demo', {
        method: 'POST',
        headers: {
          Origin: 'https://test.dev',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': crypto.randomUUID(),
        },
        body: JSON.stringify({ person: 'Alice' }),
      }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBeNull();
    expect(await response.json()).toEqual({
      error: 'Daily demo session quota reached',
      code: 'USAGE_LIMIT',
    });
  } finally {
    await setDailyUse('demo-global', 0);
  }
});
it('resumes hibernated sockets without losing ordering or deduplication', async () => {
  const f = await fixture();
  try {
    const command = {
      type: 'card.create' as const,
      payload: {
        id: crypto.randomUUID(),
        columnId: f.columnId,
        title: 'Survives hibernation',
      },
    };
    const mutationId = f.mutate(command);
    await f.next('ack');
    await evictDurableObject(f.stub);
    f.mutate(command, 0, mutationId);
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    expect((await f.stub.snapshot(f.boardId, f.userId)).cards).toHaveLength(1);
  } finally {
    f.ws.close();
  }
});
it('keeps R2 private and enforces upload permissions before object creation', async () => {
  const f = await fixture();
  try {
    const cardId = crypto.randomUUID();
    f.mutate({
      type: 'card.create',
      payload: { id: cardId, columnId: f.columnId, title: 'File card' },
    });
    await f.next('ack');
    const bytes = new TextEncoder().encode('Private project notes').buffer;
    const uploaded = await f.stub.upload(
      f.boardId,
      f.userId,
      cardId,
      { filename: 'notes.txt', mime: 'text/plain', size: bytes.byteLength },
      bytes,
    );
    if (!uploaded.ok) throw new Error(uploaded.message);
    const file = uploaded.value;
    expect((await f.stub.snapshot(f.boardId, f.userId)).attachments[0].id).toBe(
      file.id,
    );
    expect(await env.ATTACHMENTS.get(`${f.boardId}/${file.id}`)).not.toBeNull();
    await env.DB.prepare(
      "UPDATE workspace_members SET role='VIEWER' WHERE workspace_id=? AND user_id=?",
    )
      .bind(f.workspaceId, f.userId)
      .run();
    const cookie = (
      await createSession(f.userId, new Request('https://test.dev'))
    ).split(';')[0];
    const response = await uploadRoute(
      new Request(`https://test.dev/api/cards/${cardId}/attachments`, {
        method: 'POST',
        headers: {
          Origin: 'https://test.dev',
          Cookie: cookie,
          'Content-Type': 'text/plain',
          'Content-Length': String(bytes.byteLength),
          'X-Filename': 'forbidden.txt',
        },
        body: bytes,
      }),
    );
    expect(response.status).toBe(403);
    expect(
      (await f.stub.snapshot(f.boardId, f.userId)).attachments,
    ).toHaveLength(1);
  } finally {
    f.ws.close();
  }
});

it('reports why the room refused an attachment instead of a generic failure', async () => {
  const f = await fixture();
  const cardId = crypto.randomUUID();
  const cookie = (
    await createSession(f.userId, new Request('https://test.dev'))
  ).split(';')[0];
  const upload = (contentType: string, filename = 'file') => {
    const bytes = new TextEncoder().encode('Plain text, not an image');
    return uploadRoute(
      new Request(`https://test.dev/api/cards/${cardId}/attachments`, {
        method: 'POST',
        headers: {
          Origin: 'https://test.dev',
          Cookie: cookie,
          'Content-Type': contentType,
          'Content-Length': String(bytes.byteLength),
          'X-Filename': filename,
        },
        body: bytes,
      }),
    );
  };
  const setQuota = (used: number) =>
    env.DB.prepare(
      "INSERT INTO quotas(key,used) VALUES('upload-bytes',?) ON CONFLICT(key) DO UPDATE SET used=excluded.used",
    )
      .bind(used)
      .run();
  try {
    f.mutate({
      type: 'card.create',
      payload: { id: cardId, columnId: f.columnId, title: 'File card' },
    });
    await f.next('ack');
    const mismatch = await upload('image/png');
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toEqual({
      error: 'File contents do not match the declared type',
      code: 'INVALID_REQUEST',
    });
    const malformed = await upload('text/plain', '%E0%A4%A');
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    await setQuota(LIMITS.totalAttachmentBytes);
    const exhausted = await upload('text/plain');
    expect(exhausted.status).toBe(429);
    expect(await exhausted.json()).toEqual({
      error: 'Upload budget reached',
      code: 'USAGE_LIMIT',
    });
    await setQuota(0);
    const created = await upload('text/plain');
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    await setDailyUse('r2-operations', 1000);
    const refused = await downloadRoute(
      new Request(`https://test.dev/api/attachments/${id}`, {
        headers: { Cookie: cookie },
      }),
    );
    await setDailyUse('r2-operations', 0);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      error: 'Daily attachment operation limit reached',
      code: 'USAGE_LIMIT',
    });
    f.mutate({ type: 'board.archive', payload: { id: f.boardId } }, 2);
    await f.next('ack');
    const removed = await removeRoute(
      new Request(`https://test.dev/api/attachments/${id}`, {
        method: 'DELETE',
        headers: { Origin: 'https://test.dev', Cookie: cookie },
      }),
    );
    expect(removed.status).toBe(410);
    expect(await removed.json()).toMatchObject({
      error: 'This board is archived',
    });
    expect((await upload('text/plain')).status).toBe(410);
  } finally {
    f.ws.close();
  }
});

it('keeps internal failure details out of upgrade responses', async () => {
  const boardId = crypto.randomUUID();
  const upgrade = (path: string, origin = 'https://test.dev') =>
    env.BOARD_ROOMS.getByName(boardId).fetch(
      new Request(`https://test.dev/realtime/${path}`, {
        headers: { Upgrade: 'websocket', Origin: origin },
      }),
    );
  const invalid = await upgrade('not-a-board-id');
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: 'Connection failed' });
  const foreign = await upgrade(boardId, 'https://attacker.example');
  expect(foreign.status).toBe(403);
  expect(await foreign.json()).toEqual({ error: 'Invalid origin' });
});

it('enforces comment limits and IDs from only the relevant discussion', async () => {
  const f = await fixture();
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  try {
    f.mutate({
      type: 'card.create',
      payload: { id: first, columnId: f.columnId, title: 'First' },
    });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
    f.mutate(
      {
        type: 'card.create',
        payload: { id: second, columnId: f.columnId, title: 'Second' },
      },
      1,
    );
    expect(await f.next('ack')).toMatchObject({ revision: 2 });
    // Fill the first card directly so the socket rate limit stays out of the way.
    await env.DB.batch(
      Array.from({ length: 50 }, (_, index) =>
        env.DB.prepare(
          'INSERT INTO card_comments(id,card_id,board_id,actor_id,body,created_at) VALUES(?,?,?,?,?,?)',
        ).bind(
          crypto.randomUUID(),
          first,
          f.boardId,
          f.userId,
          `Comment ${index + 1}`,
          '2026-11-12T00:00:00.000Z',
        ),
      ),
    );
    f.mutate(
      {
        type: 'comment.create',
        payload: {
          id: crypto.randomUUID(),
          cardId: first,
          body: 'One too many',
        },
      },
      2,
    );
    expect(await f.next('error')).toMatchObject({
      message: 'Comment limit reached',
    });
    // A full card must not block discussion on its neighbours.
    f.mutate(
      {
        type: 'comment.create',
        payload: {
          id: crypto.randomUUID(),
          cardId: second,
          body: 'Still open',
        },
      },
      2,
    );
    expect(await f.next('ack')).toMatchObject({ revision: 3 });
    // An ID used by another card of this board is still recognised.
    const existing = await env.DB.prepare(
      'SELECT id FROM card_comments WHERE card_id=? LIMIT 1',
    )
      .bind(first)
      .first<{ id: string }>();
    f.mutate(
      {
        type: 'comment.create',
        payload: { id: existing!.id, cardId: second, body: 'Reused ID' },
      },
      3,
    );
    expect(await f.next('error')).toMatchObject({
      message: 'Comment ID already exists',
    });
    expect(
      await env.DB.prepare(
        'SELECT count(*) AS total FROM card_comments WHERE board_id=?',
      )
        .bind(f.boardId)
        .first(),
    ).toEqual({ total: 51 });
    expect(
      await env.DB.prepare('SELECT revision FROM boards WHERE id=?')
        .bind(f.boardId)
        .first(),
    ).toEqual({ revision: 3 });
  } finally {
    f.ws.close();
  }
});

it('answers heartbeats without spending the message budget', async () => {
  const f = await fixture();
  try {
    // More heartbeats than one connection may send as ordinary messages.
    const heartbeats = LIMITS.messagesPerMinute + 10;
    for (let index = 0; index < heartbeats; index++)
      f.ws.send(HEARTBEAT.request);
    for (let index = 0; index < heartbeats; index++)
      expect(await f.next('pong')).toEqual({ type: 'pong' });
    f.mutate({
      type: 'board.rename',
      payload: { id: f.boardId, title: 'Still within budget' },
    });
    expect(await f.next('ack')).toMatchObject({ revision: 1 });
  } finally {
    f.ws.close();
  }
});

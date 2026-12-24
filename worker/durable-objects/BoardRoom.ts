import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';
import { drizzle } from 'drizzle-orm/d1';
import { and, eq, gt, asc } from 'drizzle-orm';
import { boards, events } from '../../src/db/schema';
import {
  currentUser,
  boardAccess,
  tokenFrom,
  sessionIdForToken,
} from '../../src/auth/session';
import {
  loadSnapshot,
  loadMutationContext,
} from '../../src/db/queries/snapshot';
import { DEMO } from '../../src/db/demo';
import {
  clientMessage,
  id as uuid,
  HEARTBEAT,
  mutationSchema,
  eventSchema,
  type Mutation,
  type BoardEvent,
  type ServerMessage,
  type Presence,
} from '../../src/realtime/protocol';
import { prepareMutation, ConflictError } from '../../src/realtime/mutations';
import { commitStatements } from '../../src/realtime/commit';
import {
  AppError,
  assert,
  isGuardFailure,
  isUsageLimit,
  USAGE_LIMIT_MESSAGE,
} from '../../src/lib/errors';
import { LIMITS } from '../../src/lib/limits';
import {
  EVENT_RETENTION,
  historyResult,
  previewHistory,
  pruneHistory,
  pruneHistorySchema,
  type PruneHistoryInput,
} from '../../src/boards/retention';
import { uploadMetadata, validateBytes } from '../../src/validation/uploads';
import {
  stageRestore,
  completeRestore,
  cancelRestore,
  cleanRestore,
  restoreResult,
} from '../../src/backups/restore';

const socketState = z.object({
  boardId: z.uuid(),
  cookie: z.string(),
  origin: z.url(),
  presence: z.object({
    userId: z.uuid(),
    displayName: z.string(),
    status: z.enum(['active', 'idle']),
    selectedCardId: z.uuid().optional(),
  }),
  // The role this browser was last told; absent on sockets opened before it.
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']).optional(),
  window: z.number(),
  messages: z.number(),
});
export class BoardRoom extends DurableObject<Env> {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The runtime answers heartbeats itself: they neither wake a hibernated
    // room nor spend D1 reads on authorization. Every other message and every
    // broadcast recipient is still checked against the session and membership.
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT.request, HEARTBEAT.response),
    );
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => undefined);
    return result;
  }
  async fetch(request: Request) {
    return this.serial(async () => {
      try {
        const boardId = z
          .uuid()
          .parse(new URL(request.url).pathname.split('/').at(-1));
        assert(
          request.headers.get('upgrade')?.toLowerCase() === 'websocket',
          426,
          'WebSocket required',
        );
        assert(
          request.headers.get('origin') === new URL(request.url).origin,
          403,
          'Invalid origin',
        );
        const user = await currentUser(request);
        assert(user, 401, 'Please sign in');
        const { board, role } = await boardAccess(user.id, boardId);
        assert(
          this.ctx.getWebSockets().length < LIMITS.socketsPerBoard,
          429,
          'Board connection limit reached',
        );
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({
          boardId,
          cookie: request.headers.get('cookie') ?? '',
          origin: new URL(request.url).origin,
          presence: {
            userId: user.id,
            displayName: user.name,
            status: 'active',
          },
          role,
          window: Date.now(),
          messages: 0,
        });
        this.send(server, {
          type: 'ready',
          revision: board.revision,
          role,
          userId: user.id,
        });
        await this.broadcastPresence(boardId);
        return new Response(null, { status: 101, webSocket: client });
      } catch (error) {
        // Validation, database and runtime failures can carry query text or
        // parameters; only deliberate application errors describe themselves.
        return Response.json(
          {
            error:
              error instanceof AppError ? error.message : 'Connection failed',
          },
          { status: error instanceof AppError ? error.status : 400 },
        );
      }
    });
  }
  async snapshot(boardId: string, userId: string) {
    return this.serial(async () => {
      await boardAccess(userId, boardId);
      return loadSnapshot(this.env.DB, boardId);
    });
  }
  async historyRetention(boardId: string, userId: string) {
    return this.serial(() =>
      historyResult(() => previewHistory(this.env.DB, boardId, userId)),
    );
  }
  async pruneHistory(boardId: string, userId: string, raw: PruneHistoryInput) {
    return this.serial(() =>
      historyResult(async () => {
        const input = pruneHistorySchema.parse(raw);
        assert(
          input.boardId === boardId,
          400,
          'Board confirmation does not match.',
        );
        const { board } = await boardAccess(userId, boardId);
        return pruneHistory(this.env.DB, board.workspaceId, userId, input);
      }),
    );
  }
  async restoreUpload(jobId: string, actorId: string, input: unknown) {
    return this.serial(() =>
      restoreResult(() => stageRestore(this.env.DB, jobId, actorId, input)),
    );
  }
  async restoreComplete(jobId: string, actorId: string) {
    return this.serial(() =>
      restoreResult(() => completeRestore(this.env.DB, jobId, actorId)),
    );
  }
  async restoreCancel(jobId: string, actorId: string) {
    return this.serial(() =>
      restoreResult(() => cancelRestore(this.env.DB, jobId, actorId)),
    );
  }
  async restoreClean(jobId: string, actorId: string) {
    return this.serial(() =>
      restoreResult(() => cleanRestore(this.env.DB, jobId, actorId)),
    );
  }
  async upload(
    boardId: string,
    userId: string,
    cardId: string,
    metadata: unknown,
    bytes: ArrayBuffer,
  ) {
    return this.serial(() =>
      historyResult(async () => {
        assert(
          this.env.ATTACHMENTS_ENABLED === 'true',
          403,
          'Attachments are disabled in this cost-limited environment',
        );
        const data = uploadMetadata.parse(metadata);
        assert(bytes.byteLength === data.size, 400, 'Invalid file size');
        validateBytes(bytes, data.mime);
        await boardAccess(userId, boardId, true);
        const state = await loadSnapshot(this.env.DB, boardId);
        assert(!state.board.archived, 410, 'This board is archived');
        assert(
          state.cards.some((c) => c.id === cardId && !c.archived),
          404,
          'Card not found',
        );
        assert(
          state.attachments.filter((a) => a.cardId === cardId).length +
            (state.attachmentReferences?.filter((a) => a.cardId === cardId)
              .length ?? 0) <
            LIMITS.attachmentsPerCard,
          429,
          'Attachment limit reached',
          'USAGE_LIMIT',
        );
        assert(
          state.board.revision < LIMITS.eventsPerBoard,
          429,
          'Board quota reached',
          'USAGE_LIMIT',
        );
        assert(
          await this.env.AUTH_LIMITER.getByName('r2-operations').consume({
            limit: 1000,
            windowMs: 86400000,
          }),
          429,
          'Daily attachment operation limit reached',
          'USAGE_LIMIT',
        );
        // Lifetime byte reservations are never refunded, even after crashes or failed
        // uploads. This conservative bound cannot be bypassed with retry races.
        try {
          await this.env.DB.batch([
            this.env.DB.prepare(
              "INSERT INTO quotas(key,used) VALUES('upload-bytes',?) ON CONFLICT(key) DO UPDATE SET used=used+excluded.used",
            ).bind(data.size),
            this.env.DB.prepare(
              "INSERT INTO mutation_guard(value) SELECT CASE WHEN used<=? THEN 1 ELSE 0 END FROM quotas WHERE key='upload-bytes'",
            ).bind(LIMITS.totalAttachmentBytes),
            this.env.DB.prepare('DELETE FROM mutation_guard'),
          ]);
        } catch (error) {
          if (isGuardFailure(error))
            throw new AppError(429, 'Upload budget reached', 'USAGE_LIMIT');
          throw error;
        }
        const id = crypto.randomUUID();
        const objectKey = `${boardId}/${id}`;
        const createdAt = new Date().toISOString();
        await this.env.ATTACHMENTS.put(objectKey, bytes, {
          httpMetadata: { contentType: data.mime },
        });
        const attachment = {
          id,
          cardId,
          boardId,
          ...data,
          actorId: userId,
          createdAt,
        };
        const event: BoardEvent = {
          eventId: crypto.randomUUID(),
          clientMutationId: id,
          boardId,
          actorId: userId,
          revision: state.board.revision + 1,
          type: 'attachment.create',
          payload: { attachments: [attachment] },
          createdAt,
        };
        try {
          await this.commitAttachment(event, [
            this.env.DB.prepare(
              'INSERT INTO attachments(id,card_id,board_id,object_key,filename,mime,size,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
            ).bind(
              id,
              cardId,
              boardId,
              objectKey,
              data.filename,
              data.mime,
              data.size,
              userId,
              createdAt,
            ),
          ]);
        } catch (error) {
          await this.env.ATTACHMENTS.delete(objectKey);
          throw error;
        }
        await this.broadcastEvent(event);
        return { id };
      }),
    );
  }
  async removeAttachment(
    boardId: string,
    userId: string,
    attachmentId: string,
  ) {
    return this.serial(() =>
      historyResult(async () => {
        assert(
          this.env.ATTACHMENTS_ENABLED === 'true',
          403,
          'Attachments are disabled in this cost-limited environment',
        );
        await boardAccess(userId, boardId, true);
        const state = await loadSnapshot(this.env.DB, boardId);
        const attachment = await this.env.DB.prepare(
          'SELECT object_key FROM attachments WHERE id=? AND board_id=?',
        )
          .bind(attachmentId, boardId)
          .first<{ object_key: string }>();
        if (!attachment) return { ok: true };
        assert(!state.board.archived, 410, 'This board is archived');
        assert(
          state.board.revision < LIMITS.eventsPerBoard,
          429,
          'Board quota reached',
          'USAGE_LIMIT',
        );
        const event: BoardEvent = {
          eventId: crypto.randomUUID(),
          clientMutationId: crypto.randomUUID(),
          boardId,
          actorId: userId,
          revision: state.board.revision + 1,
          type: 'attachment.remove',
          payload: { removedAttachments: [attachmentId] },
          createdAt: new Date().toISOString(),
        };
        await this.commitAttachment(event, [
          this.env.DB.prepare('DELETE FROM attachments WHERE id=?').bind(
            attachmentId,
          ),
        ]);
        await this.env.ATTACHMENTS.delete(attachment.object_key);
        await this.broadcastEvent(event);
        return { ok: true };
      }),
    );
  }
  private async commitAttachment(
    event: BoardEvent,
    statements: D1PreparedStatement[],
  ) {
    await this.env.DB.batch([
      this.env.DB.prepare(
        'INSERT INTO mutation_guard(value) SELECT CASE WHEN revision=? THEN 1 ELSE 0 END FROM boards WHERE id=?',
      ).bind(event.revision - 1, event.boardId),
      ...statements,
      this.env.DB.prepare('UPDATE boards SET revision=? WHERE id=?').bind(
        event.revision,
        event.boardId,
      ),
      this.env.DB.prepare(
        'INSERT INTO board_events(event_id,board_id,revision,client_mutation_id,actor_id,type,payload,created_at) VALUES(?,?,?,?,?,?,?,?)',
      ).bind(
        event.eventId,
        event.boardId,
        event.revision,
        event.clientMutationId,
        event.actorId,
        event.type,
        JSON.stringify(event.payload),
        event.createdAt,
      ),
      this.env.DB.prepare('DELETE FROM mutation_guard'),
    ]);
  }
  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    return this.serial(async () => {
      let mutationId: string | undefined;
      try {
        assert(
          typeof raw === 'string' &&
            new TextEncoder().encode(raw).length <= LIMITS.requestBytes,
          413,
          'Message too large',
        );
        try {
          // Identify the mutation before rate limiting so a rejected one is
          // marked failed instead of waiting forever as pending.
          const id = (
            JSON.parse(raw) as { mutation?: { clientMutationId?: unknown } }
          ).mutation?.clientMutationId;
          if (uuid.safeParse(id).success) mutationId = id as string;
        } catch {
          // The schema parse below reports malformed messages.
        }
        const state = socketState.parse(socket.deserializeAttachment());
        if (Date.now() - state.window > 60_000) {
          state.window = Date.now();
          state.messages = 0;
        }
        state.messages++;
        socket.serializeAttachment(state);
        assert(
          state.messages <= LIMITS.messagesPerMinute,
          429,
          'Message rate limit reached',
        );
        const message = clientMessage.parse(JSON.parse(raw));
        const request = new Request(state.origin, {
          headers: { cookie: state.cookie },
        });
        const user = await currentUser(request);
        assert(user, 401, 'Session expired');
        const { role } = await boardAccess(user.id, state.boardId);
        if (state.role !== role) {
          state.role = role;
          socket.serializeAttachment(state);
          this.send(socket, { type: 'role', role });
        }
        if (message.type === 'resync')
          await this.replay(socket, state.boardId, message.lastSeenRevision);
        if (message.type === 'ping') this.send(socket, { type: 'pong' });
        if (message.type === 'presence') {
          state.presence = {
            userId: user.id,
            displayName: user.name,
            status: message.status,
            selectedCardId: message.selectedCardId,
          };
          socket.serializeAttachment(state);
          await this.broadcastPresence(state.boardId);
        }
        if (message.type === 'mutate') {
          mutationId = message.mutation.clientMutationId;
          // 409, not 403: a viewer keeps read access, so the socket stays open.
          assert(role !== 'VIEWER', 409, 'Viewers cannot make changes');
          try {
            const result = await this.mutate(
              state.boardId,
              user.id,
              message.mutation,
              role === 'OWNER',
            );
            if (result.event) await this.broadcastEvent(result.event);
            else {
              // A permanent receipt survives payload pruning. Do not manufacture
              // or rebroadcast an incomplete event; refresh only this sender.
              this.send(socket, {
                type: 'snapshot',
                snapshot: await loadSnapshot(this.env.DB, state.boardId),
              });
            }
            this.send(socket, {
              type: 'ack',
              revision: result.revision,
              clientMutationId: mutationId,
            });
          } catch (error) {
            if (!(error instanceof ConflictError)) throw error;
            const snapshot = await loadSnapshot(this.env.DB, state.boardId);
            this.send(socket, {
              type: 'conflict',
              clientMutationId: mutationId,
              serverRevision: snapshot.board.revision,
              reason: error.message,
              snapshot,
            });
          }
        }
      } catch (error) {
        this.send(socket, {
          type: 'error',
          clientMutationId: mutationId,
          message:
            error instanceof AppError
              ? error.message
              : isUsageLimit(error)
                ? USAGE_LIMIT_MESSAGE
                : 'Invalid message or unavailable service',
        });
        if (error instanceof AppError && [401, 403].includes(error.status))
          socket.close(1008, 'Access expired');
      }
    });
  }
  private async mutate(
    boardId: string,
    actorId: string,
    input: Mutation,
    moderator: boolean,
  ): Promise<{ revision: number; event: BoardEvent | null }> {
    const mutation = mutationSchema.parse(input);
    // 409, not 403: a refused operation must not close the socket as if the
    // person had lost access to the board.
    assert(
      boardId !== DEMO.board || mutation.command.type !== 'board.archive',
      409,
      'The shared demo board cannot be archived',
    );
    const context = await loadMutationContext(this.env.DB, boardId, mutation);
    if (context.receipt) {
      const duplicate = context.receipt;
      assert(
        duplicate.actorId === actorId,
        409,
        'Mutation ID belongs to another actor',
      );
      return {
        revision: duplicate.revision,
        event: duplicate.payloadPruned
          ? null
          : eventSchema.parse({
              ...duplicate,
              payload: JSON.parse(duplicate.payload),
            }),
      };
    }
    const { state } = context;
    assert(
      state.board.revision < LIMITS.eventsPerBoard,
      429,
      'Board quota reached',
    );
    const patch = prepareMutation(state, mutation, actorId, moderator);
    const assignment =
      mutation.command.type === 'card.update'
        ? mutation.command.payload.assigneeId
        : undefined;
    if (assignment) {
      const member = await this.env.DB.prepare(
        'SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=?',
      )
        .bind(state.board.workspaceId, assignment)
        .first();
      assert(member, 400, 'Assignee must be a current workspace member');
    }
    const event: BoardEvent = {
      boardId,
      revision: state.board.revision + 1,
      eventId: crypto.randomUUID(),
      clientMutationId: mutation.clientMutationId,
      actorId,
      type: mutation.command.type,
      payload: patch,
      createdAt: new Date().toISOString(),
    };
    await this.env.DB.batch(
      commitStatements(this.env.DB, {
        baseRevision: state.board.revision,
        workspaceId: state.board.workspaceId,
        mutation,
        event,
      }),
    );
    return { revision: event.revision, event };
  }
  private async replay(socket: WebSocket, boardId: string, after: number) {
    const db = drizzle(this.env.DB);
    const board = await db
      .select()
      .from(boards)
      .where(eq(boards.id, boardId))
      .get();
    assert(board, 404, 'Board not found');
    if (
      after > 0 &&
      after <= board.revision &&
      board.revision - after <= EVENT_RETENTION.recentEvents
    ) {
      const rows = await db
        .select()
        .from(events)
        .where(
          and(
            eq(events.boardId, boardId),
            eq(events.payloadPruned, false),
            gt(events.revision, after),
          ),
        )
        .orderBy(asc(events.revision));
      if (
        rows.length === board.revision - after &&
        rows.every((row, i) => row.revision === after + i + 1)
      ) {
        for (const row of rows)
          this.send(socket, {
            type: 'event',
            event: eventSchema.parse({
              ...row,
              payload: JSON.parse(row.payload),
            }),
          });
        return;
      }
    }
    this.send(socket, {
      type: 'snapshot',
      snapshot: await loadSnapshot(this.env.DB, boardId),
    });
  }
  private async broadcastEvent(event: BoardEvent) {
    for (const { socket } of await this.authorizedSockets(event.boardId))
      this.send(socket, { type: 'event', event });
  }
  private async authorizedSockets(boardId: string) {
    const candidates = await Promise.all(
      this.ctx.getWebSockets().map(async (socket) => {
        const parsed = socketState.safeParse(socket.deserializeAttachment());
        const state = parsed.success ? parsed.data : null;
        const token =
          state?.boardId === boardId
            ? tokenFrom(
                new Request(state.origin, {
                  headers: { cookie: state.cookie },
                }),
              )
            : undefined;
        if (!state || !token) return { socket, state: null, sessionId: null };
        return {
          socket,
          state,
          sessionId: await sessionIdForToken(token, this.env),
        };
      }),
    );
    const ids = candidates.flatMap(({ sessionId }) =>
      sessionId ? [sessionId] : [],
    );
    const allowed = new Map<string, string>();
    let unavailable = false;
    if (ids.length) {
      try {
        const rows = await this.env.DB.prepare(
          `SELECT s.id, s.user_id FROM sessions AS s
           JOIN boards AS b ON b.id = ?
           JOIN workspace_members AS m
             ON m.workspace_id = b.workspace_id AND m.user_id = s.user_id
           WHERE s.id IN (SELECT value FROM json_each(?)) AND s.expires_at > ?`,
        )
          .bind(boardId, JSON.stringify(ids), Date.now())
          .all<{ id: string; user_id: string }>();
        for (const row of rows.results) allowed.set(row.id, row.user_id);
      } catch {
        // A database failure must not leak events or presence to stale members.
        unavailable = true;
      }
    }
    const recipients: {
      socket: WebSocket;
      state: z.infer<typeof socketState>;
    }[] = [];
    for (const { socket, state, sessionId } of candidates) {
      if (
        state &&
        sessionId &&
        socket.readyState === WebSocket.OPEN &&
        allowed.get(sessionId) === state.presence.userId
      )
        recipients.push({ socket, state });
      else if (socket.readyState === WebSocket.OPEN)
        // Still fail closed, but a transient outage gets a retryable code so
        // clients reconnect (and reauthorize) instead of being told to sign in.
        socket.close(
          unavailable ? 1011 : 1008,
          unavailable ? 'Service unavailable' : 'Access expired',
        );
    }
    return recipients;
  }
  private send(socket: WebSocket, message: ServerMessage) {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      socket.close(1011, 'Connection unavailable');
    }
  }
  private async broadcastPresence(boardId: string) {
    const recipients = await this.authorizedSockets(boardId);
    const users = new Map<string, Presence>();
    for (const { state } of recipients) {
      const next = state.presence;
      const current = users.get(next.userId);
      // One hidden tab must not mark a user idle while another tab is active.
      if (
        !current ||
        (current.status === 'idle' && next.status === 'active') ||
        (current.status === next.status &&
          !current.selectedCardId &&
          next.selectedCardId)
      )
        users.set(next.userId, next);
    }
    for (const { socket } of recipients)
      this.send(socket, { type: 'presence', users: [...users.values()] });
  }
  async webSocketClose(socket: WebSocket, code: number) {
    const state = socketState.safeParse(socket.deserializeAttachment());
    socket.close([1005, 1006, 1015].includes(code) ? 1000 : code);
    if (state.success) await this.broadcastPresence(state.data.boardId);
  }
  async webSocketError(socket: WebSocket) {
    const state = socketState.safeParse(socket.deserializeAttachment());
    socket.close(1011, 'Connection error');
    if (state.success) await this.broadcastPresence(state.data.boardId);
  }
}

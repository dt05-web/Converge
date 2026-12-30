import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { Config } from './config.js';
import type { Database } from './database.js';
import { listenForMessages, send } from './socket-messages.js';
import { checkOrigin, currentUser, hashToken, HttpError, sessionCookie } from './security.js';

export interface PresenceAttachment {
  id: string;
  userId: string;
  sessionHash: string;
  sessionExpiresAt: number;
  documentId?: string;
  branchId?: string;
  socket?: WebSocket;
}

interface PresenceConnection extends PresenceAttachment { lastHeartbeatAt: number }
export interface MemberPresence {
  userId: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  activeBranches: string[];
}
type ChangeListener = (documentIds: string[]) => void | Promise<void>;


/** Session-backed app presence. Its 45-second heartbeat deadline is separate from document/P2P grants. */
export class PresenceService {
  private readonly connections = new Map<string, PresenceConnection>();
  private readonly silentMs: number;
  private readonly sweepTimer: ReturnType<typeof setInterval>;
  private closed = false;
  private sweeping = false;
  private pendingSweep: Promise<void> | null = null;

  constructor(
    private readonly db: Database,
    private readonly config: Config,
    private readonly onChange?: ChangeListener,
    options: { silentMs?: number; sweepMs?: number } = {},
  ) {
    this.silentMs = options.silentMs ?? 45_000;
    this.sweepTimer = setInterval(() => {
      if (this.sweeping || this.closed) return;
      this.sweeping = true;
      this.pendingSweep = this.sweep().catch(() => {
        // A database outage must not renew presence. Existing records still reach their heartbeat deadline.
      }).finally(() => { this.sweeping = false; this.pendingSweep = null; });
    }, options.sweepMs ?? 1_000);
    this.sweepTimer.unref();
  }

  private alive(connection: PresenceConnection, now = Date.now()): boolean {
    return connection.sessionExpiresAt > now && connection.lastHeartbeatAt + this.silentMs > now;
  }

  private async validSessions(hashes: string[]): Promise<Map<string, { userId: string; expiresAt: number }>> {
    if (!hashes.length) return new Map();
    const rows = (await this.db.query<{ token_hash: string; user_id: string; expires_at: Date | string }>(
      'SELECT token_hash,user_id,expires_at FROM sessions WHERE token_hash=ANY($1::text[]) AND expires_at>now()',
      [[...new Set(hashes)]],
    )).rows;
    return new Map(rows.map(row => [row.token_hash, { userId: row.user_id, expiresAt: new Date(row.expires_at).getTime() }]));
  }

  private async changed(userIds: Iterable<string>, persistOffline = true): Promise<void> {
    const affected = [...new Set(userIds)];
    if (!affected.length) return;
    if (persistOffline) {
      const now = Date.now();
      const offline = affected.filter(userId => ![...this.connections.values()].some(connection => connection.userId === userId && this.alive(connection, now)));
      if (offline.length) await this.db.query('UPDATE users SET last_seen_at=now() WHERE id=ANY($1::text[])', [offline]);
    }
    if (!this.onChange || this.closed) return;
    const rows = (await this.db.query<{ document_id: string }>(
      'SELECT DISTINCT document_id FROM document_members WHERE user_id=ANY($1::text[])', [affected],
    )).rows;
    if (rows.length) {
      try { await this.onChange(rows.map(row => row.document_id)); }
      catch { /* Presence is still authoritative if a best-effort notification cannot be delivered. */ }
    }
  }

  async attach(attachment: PresenceAttachment): Promise<void> {
    if (this.closed) throw new HttpError(503, 'Dịch vụ hiện diện đang khởi động lại.');
    const session = (await this.validSessions([attachment.sessionHash])).get(attachment.sessionHash);
    if (this.closed) throw new HttpError(503, 'Dịch vụ hiện diện đang khởi động lại.');
    if (!session || session.userId !== attachment.userId) throw new HttpError(401, 'Phiên đăng nhập đã hết hạn.');
    if (attachment.socket && attachment.socket.readyState !== 1) throw new HttpError(400, 'Kết nối đã đóng.');
    const previous = this.connections.get(attachment.id);
    this.connections.set(attachment.id, {
      ...attachment,
      sessionExpiresAt: Math.min(attachment.sessionExpiresAt, session.expiresAt),
      lastHeartbeatAt: Date.now(),
    });
    await this.changed(previous ? [previous.userId, attachment.userId] : [attachment.userId]);
  }

  async touch(id: string): Promise<boolean> {
    const connection = this.connections.get(id);
    if (!connection || this.closed) return false;
    const session = (await this.validSessions([connection.sessionHash])).get(connection.sessionHash);
    if (this.closed || this.connections.get(id) !== connection) return false;
    if (!session || session.userId !== connection.userId) {
      await this.drop([connection], 1008, 'Phiên đăng nhập đã kết thúc.');
      return false;
    }
    // A valid application ping proves activity; never accept identity or timestamp supplied by the client.
    connection.lastHeartbeatAt = Date.now();
    connection.sessionExpiresAt = Math.min(connection.sessionExpiresAt, session.expiresAt);
    return true;
  }

  async detach(id: string): Promise<void> {
    const connection = this.connections.get(id);
    if (!connection) return;
    this.connections.delete(id);
    await this.changed([connection.userId]);
  }

  private async drop(connections: PresenceConnection[], closeCode: number, reason: string): Promise<void> {
    const affected = new Set<string>();
    for (const connection of connections) {
      if (this.connections.get(connection.id) !== connection) continue;
      this.connections.delete(connection.id);
      affected.add(connection.userId);
      if (connection.socket) {
        send(connection.socket, { type: 'error', code: closeCode === 1008 ? 'AUTH_EXPIRED' : 'PRESENCE_EXPIRED', message: reason });
        connection.socket.close(closeCode, reason.slice(0, 60));
      }
    }
    await this.changed(affected);
  }

  async revokeSession(sessionHash: string): Promise<void> {
    await this.drop([...this.connections.values()].filter(connection => connection.sessionHash === sessionHash), 1008, 'Phiên đăng nhập đã kết thúc.');
  }

  async revokeUser(userId: string): Promise<void> {
    await this.drop([...this.connections.values()].filter(connection => connection.userId === userId), 1008, 'Quyền truy cập đã thay đổi.');
  }

  private async sweep(): Promise<void> {
    const now = Date.now();
    const stale = [...this.connections.values()].filter(connection => !this.alive(connection, now));
    const expired = stale.filter(connection => connection.sessionExpiresAt <= now);
    const silent = stale.filter(connection => connection.sessionExpiresAt > now);
    if (expired.length) await this.drop(expired, 1008, 'Phiên đăng nhập đã hết hạn.');
    if (silent.length) await this.drop(silent, 1012, 'Kết nối hiện diện cần xác thực lại.');
    const remaining = [...this.connections.values()];
    if (!remaining.length) return;
    const sessions = await this.validSessions(remaining.map(connection => connection.sessionHash));
    const revoked = remaining.filter(connection => sessions.get(connection.sessionHash)?.userId !== connection.userId);
    if (revoked.length) await this.drop(revoked, 1008, 'Phiên đăng nhập đã kết thúc.');
  }

  async members(documentId: string): Promise<MemberPresence[]> {
    const rows = (await this.db.query<{ user_id: string; last_seen_at: Date | string | null }>(
      'SELECT m.user_id,u.last_seen_at FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) ORDER BY u.name,u.id', [documentId],
    )).rows;
    const current = [...this.connections.values()].filter(connection => this.alive(connection));
    const sessions = await this.validSessions(current.map(connection => connection.sessionHash));
    return rows.map(row => {
      const active = current.filter(connection => connection.userId === row.user_id && sessions.get(connection.sessionHash)?.userId === row.user_id);
      return {
        userId: row.user_id,
        isOnline: active.length > 0,
        lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
        activeBranches: [...new Set(active.filter(connection => connection.documentId === documentId && connection.branchId).map(connection => connection.branchId!))],
      };
    });
  }

  register(app: FastifyInstance): void {
    app.get('/presence', { websocket: true }, (socket, request) => {
      const id = `app:${randomUUID()}`;
      let socketClosed = false;
      const initialized = (async () => {
        checkOrigin(request, this.config);
        const user = await currentUser(this.db, request);
        const sessionHash = hashToken(request.cookies[sessionCookie]!);
        const session = (await this.validSessions([sessionHash])).get(sessionHash);
        if (!session || session.userId !== user.id) throw new HttpError(401, 'Phiên đăng nhập đã hết hạn.');
        if (socketClosed) return;
        await this.attach({ id, userId: user.id, sessionHash, sessionExpiresAt: session.expiresAt, socket });
        if (socketClosed) { await this.detach(id); return; }
        send(socket, { type: 'presence-ready', userId: user.id, heartbeatTimeoutMs: this.silentMs });
      })();
      void initialized.catch(error => {
        send(socket, { type: 'error', code: 'AUTH_FAILED', message: error instanceof HttpError ? error.message : 'Không thể mở kết nối hiện diện.' });
        socket.close(1008, 'Unauthorized');
      });
      listenForMessages(socket, { frameBytes: 4096, pendingBytes: 16_384, messagesPerSecond: 10 }, async raw => {
        await initialized;
        if (socket.readyState !== 1) return;
        let message: { type?: string; at?: number };
        try { message = JSON.parse(raw.toString()); } catch { socket.close(1008, 'Invalid presence message'); return; }
        if (message?.type !== 'ping' || typeof message.at !== 'number' || !Number.isFinite(message.at)) return;
        if (await this.touch(id)) send(socket, { type: 'pong', at: message.at });
      });
      socket.on('close', () => {
        socketClosed = true;
        void initialized.finally(() => this.detach(id)).catch(() => {});
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.sweepTimer);
    await this.pendingSweep;
    const users = new Set([...this.connections.values()].map(connection => connection.userId));
    for (const connection of this.connections.values()) connection.socket?.close(1001, 'Server shutdown');
    this.connections.clear();
    await this.changed(users);
  }
}

import { createPublicKey, randomUUID, verify } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Database } from './database.js';
import { checkOrigin, currentUser, documentGrant, hashToken, HttpError, requireWrite, sessionCookie } from './security.js';

const publicKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const payload = z.string().min(1).max(512_000).regex(/^[A-Za-z0-9_-]+$/);
const epoch = z.number().int().positive();
const command = z.discriminatedUnion('type', [
  z.object({ type: z.literal('enter'), mode: z.enum(['start','join']), deviceId: z.uuid(), key: publicKey, signature,
    requiresP256: z.boolean().optional() }),
  z.object({ type: z.literal('package'), epoch, data: payload, signature }),
  z.object({ type: z.literal('welcome'), epoch, data: payload, signature }),
  z.object({ type: z.literal('ready'), epoch, confirmation: publicKey }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('leave') }),
]);
type Command = z.infer<typeof command>;
type Peer = {
  socket: WebSocket; userId: string; session: string; deviceId: string; key: string;
  expiresAt: number; lastPong: number; requiresP256: boolean; package?: { data: string; signature: string }; confirmation?: string;
};
type Room = {
  id: string; documentId: string; starter: string; peers: Map<string, Peer>;
  epoch: number; media?: string; welcome: boolean; timeout?: NodeJS.Timeout;
};
type LiveKit = NonNullable<Config['livekit']>;
function send(peer: Peer, event: unknown) {
  if (peer.socket.readyState === 1) peer.socket.send(JSON.stringify(event));
}
function validSignature(key: string, values: unknown[], proof: string) {
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: key } });
  return verify(null, Buffer.from(JSON.stringify(values)), publicKey, Buffer.from(proof, 'base64url'));
}

export function registerCalls(app: FastifyInstance, db: Database, config: Config) {
  const settings = config.livekit;
  const media = settings && new RoomServiceClient(settings.url.replace(/^ws/, 'http'), settings.apiKey, settings.apiSecret, { requestTimeout: 4 });
  const rooms = new Map<string, Room>();
  const locks = new Map<string, Promise<void>>();
  const pendingDeletes = new Set<string>();
  const sockets = new Set<WebSocket>();

  function serial(id: string, action: () => Promise<void>) {
    const previous = locks.get(id) ?? Promise.resolve();
    const current = previous.then(action).catch(error => {
      app.log.warn({ code: error instanceof HttpError ? error.statusCode : 500 }, 'Call action failed');
    });
    locks.set(id, current);
    void current.then(() => { if (locks.get(id) === current) locks.delete(id); });
    return current;
  }
  async function deleteMedia(name: string) {
    try {
      await media!.deleteRoom(name);
      pendingDeletes.delete(name);
      return true;
    } catch {
      pendingDeletes.add(name);
      app.log.error('LiveKit room deletion failed, retrying');
      return false;
    }
  }
  async function rotate(room: Room) {
    clearTimeout(room.timeout);
    const previous = room.media;
    room.media = undefined;
    room.welcome = false;
    room.epoch++;
    const roster = [...room.peers.values()].map(({ userId, deviceId, key, requiresP256 }) => ({ userId, deviceId, key, requiresP256 }));
    for (const peer of room.peers.values()) {
      peer.package = undefined;
      peer.confirmation = undefined;
      send(peer, { type: 'rotate', id: room.id, epoch: room.epoch, roster });
    }
    if (!roster.length) rooms.delete(room.documentId);
    if (previous && !await deleteMedia(previous)) {
      await remove(room, () => true, 'MEDIA_CLEANUP_FAILED');
      return;
    }
    if (roster.length) {
      const expected = room.epoch;
      room.timeout = setTimeout(() => void serial(room.documentId, async () => {
        if (rooms.get(room.documentId) === room && room.epoch === expected && !room.media)
          await remove(room, () => true, 'KEY_TIMEOUT');
      }), 20_000);
      room.timeout.unref();
    }
  }
  async function remove(room: Room, matches: (peer: Peer) => boolean, reason: string) {
    let changed = false;
    for (const peer of room.peers.values()) {
      if (!matches(peer)) continue;
      changed = true;
      room.peers.delete(peer.userId);
      app.log.info({ reason }, 'Call participant removed');
      send(peer, { type: 'ended', reason });
      peer.socket.close(1008, reason);
    }
    if (changed) await rotate(room);
  }
  async function checkAccess(room: Room) {
    const invalid = new Set<Peer>();
    for (const peer of room.peers.values()) {
      const result = await db.query<{ expires: Date | string }>(
        `SELECT LEAST(s.expires_at,m.access_expires_at) AS expires FROM sessions s
         JOIN document_members m ON m.user_id=s.user_id
         WHERE s.token_hash=$1 AND s.user_id=$2 AND m.document_id=$3
         AND s.expires_at>now() AND (m.access_expires_at IS NULL OR m.access_expires_at>now())`,
        [peer.session, peer.userId, room.documentId]);
      if (!result.rows.length || peer.socket.readyState !== 1 || Date.now() - peer.lastPong > 15_000) invalid.add(peer);
      else peer.expiresAt = new Date(result.rows[0].expires).getTime();
    }
    if (invalid.size) await remove(room, p => invalid.has(p), 'ACCESS_REVOKED');
    return invalid.size === 0;
  }
  async function activate(room: Room, kit: LiveKit) {
    if (!await checkAccess(room)) return;
    const name = randomUUID();
    room.media = name;
    try {
      await media!.createRoom({ name, emptyTimeout: 30, departureTimeout: 5 });
    } catch {
      await remove(room, () => true, 'MEDIA_FAILED');
      return;
    }
    if (!await checkAccess(room)) return;
    if ([...room.peers.values()].some(p => p.expiresAt - Date.now() < 1000)) {
      await remove(room, p => p.expiresAt - Date.now() < 1000, 'ACCESS_REVOKED');
      return;
    }
    const grants = await Promise.all([...room.peers.values()].map(async peer => {
      const token = new AccessToken(kit.apiKey, kit.apiSecret, {
        identity: peer.deviceId, ttl: Math.min(20, Math.floor((peer.expiresAt - Date.now()) / 1000))
      });
      token.addGrant({ room: name, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
      return { peer, token: await token.toJwt() };
    }));
    if (!await checkAccess(room)) return;
    clearTimeout(room.timeout);
    app.log.info({ count: grants.length }, 'Call media authorized');
    for (const { peer, token } of grants) send(peer, { type: 'media', epoch: room.epoch, url: kit.url, token });
  }
  async function process(room: Room, peer: Peer, message: Exclude<Command, { type: 'enter' }>) {
    if (message.type === 'leave') return remove(room, p => p === peer, 'LEFT');
    if (message.type === 'end') {
      if (room.starter !== peer.userId && (await documentGrant(db, room.documentId, peer.userId)).role !== 'owner') {
        send(peer, { type: 'denied', reason: 'END_FORBIDDEN' });
        return;
      }
      return remove(room, () => true, 'ENDED');
    }
    if (message.epoch !== room.epoch) return;
    const peers = [...room.peers.values()];
    const leader = peers[0];
    if (message.type === 'ready') {
      if (!room.welcome || peer.confirmation) throw Error('Invalid confirmation');
      peer.confirmation = message.confirmation;
      if (peers.some(p => p.confirmation && p.confirmation !== message.confirmation))
        return remove(room, () => true, 'KEY_MISMATCH');
      if (peers.every(p => p.confirmation)) await activate(room, settings!);
      return;
    }
    if (!validSignature(peer.key, ['converge-call-v1', room.id, room.epoch, message.type, message.data], message.signature))
      throw Error('Invalid signature');
    if (message.type === 'package') {
      if (peer.package || room.welcome) throw Error('Duplicate package');
      peer.package = { data: message.data, signature: message.signature };
      if (peers.every(p => p.package)) {
        const packages = peers.map(p => ({
          deviceId: p.deviceId, ...p.package
        }));
        for (const member of peers) send(member, { type: 'packages', epoch: room.epoch, packages });
      }
      return;
    }
    if (peer !== leader || room.welcome || peers.some(p => !p.package)) throw Error('Unexpected welcome');
    room.welcome = true;
    for (const member of peers) send(member, message);
  }
  app.get('/api/documents/:id/call', async request => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const user = await currentUser(db, request);
    const grant = await documentGrant(db, id, user.id);
    const room = rooms.get(id);
    return { enabled: !!settings, canStart: ['owner','editor'].includes(grant.role),
      participants: room?.peers.size ?? 0, callId: room?.id ?? null };
  });
  app.get('/api/documents/:id/call/socket', { websocket: true }, (socket, request) => {
    const id = z.object({ id: z.uuid() }).parse(request.params).id;
    sockets.add(socket);
    let stage = 'authentication';
    const nonce = randomUUID();
    let peer: Peer | undefined;
    let userId: string;
    const deadline = setTimeout(() => { if (!peer) socket.close(1008, 'Authentication timeout'); }, 10_000);
    const auth = (async () => {
      if (!settings) throw Error('Calls disabled');
      checkOrigin(request, config);
      userId = (await currentUser(db, request)).id;
      await documentGrant(db, id, userId);
      stage = 'challenge';
      socket.send(JSON.stringify({ type: 'challenge', nonce, userId }));
    })().catch(error => {
      app.log.warn({ code: error instanceof HttpError ? error.statusCode : 500 }, 'Call access denied');
      socket.close(1008, 'Access denied');
    });
    socket.on('message', (raw, binary) => void serial(id, async () => {
      try {
        await auth;
        if (socket.readyState !== 1 || binary || raw.toString().length > 520_000) throw Error('Invalid message');
        const message = command.parse(JSON.parse(raw.toString()));
        stage = message.type;
        const room = rooms.get(id);
        if (message.type !== 'enter') {
          if (!peer || room?.peers.get(userId) !== peer) throw Error('Not a participant');
          if (await checkAccess(room)) await process(room, peer, message);
          return;
        }
        const challenge: unknown[] = ['converge-device-v1', nonce, userId, id, message.deviceId, message.mode];
        if (message.requiresP256 !== undefined) challenge.push(message.requiresP256);
        if (peer || !validSignature(message.key, challenge, message.signature))
          throw Error('Invalid device');
        if ((await currentUser(db, request)).id !== userId) throw Error('Invalid session');
        const grant = await documentGrant(db, id, userId);
        if (message.mode === 'start') requireWrite(grant.role);
        if ((message.mode === 'start') === !!room || room?.peers.has(userId)) throw Error('Call conflict');
        stage = 'device registration';
        const device = await db.query(
          `INSERT INTO call_devices(id,user_id,public_key) VALUES($1,$2,$3)
           ON CONFLICT(id) DO UPDATE SET public_key=call_devices.public_key
           WHERE call_devices.user_id=EXCLUDED.user_id AND call_devices.public_key=EXCLUDED.public_key RETURNING id`,
          [message.deviceId, userId, message.key]);
        if (!device.rows.length || socket.readyState !== 1) throw Error('Device mismatch');
        const active: Room = room ?? { id: randomUUID(), documentId: id, starter: userId, epoch: 0, peers: new Map(), welcome: false };
        peer = { socket, userId, session: hashToken(request.cookies[sessionCookie]!), deviceId: message.deviceId,
          key: message.key, requiresP256: message.requiresP256 ?? false, expiresAt: grant.expiresAt, lastPong: Date.now() };
        clearTimeout(deadline);
        active.peers.set(userId, peer);
        rooms.set(id, active);
        stage = 'membership';
        if (await checkAccess(active)) await rotate(active);
      } catch (error) {
        const code = error instanceof HttpError ? error.statusCode : (error as { code?: string }).code;
        app.log.warn({ stage, code: typeof code === 'number' || /^[0-9A-Z_]{2,16}$/.test(code ?? '') ? code : undefined }, 'Call rejected');
        const active = rooms.get(id);
        if (active && peer && active.peers.get(userId) === peer)
          await remove(active, p => p === peer, 'REJECTED');
        else socket.close(1008, 'Call rejected');
      }
    }));
    socket.on('close', code => {
      app.log.info({ stage, code, connected: !!peer }, 'Call disconnected');
      clearTimeout(deadline);
      sockets.delete(socket);
      void serial(id, async () => {
        const room = rooms.get(id);
        if (room && peer) await remove(room, p => p === peer, 'DISCONNECTED');
      });
    });
    socket.on('pong', () => { if (peer) peer.lastPong = Date.now(); });
    socket.on('error', () => socket.terminate());
  });

  const sweep = setInterval(() => {
    for (const room of rooms.values()) {
      for (const peer of room.peers.values()) if (peer.socket.readyState === 1) peer.socket.ping();
      if (locks.has(room.documentId)) continue;
      void serial(room.documentId, async () => {
        try { await checkAccess(room); }
        catch { await remove(room, () => true, 'ACCESS_CHECK_FAILED'); }
      });
    }
    for (const name of pendingDeletes) void deleteMedia(name);
  }, 1000);
  sweep.unref();
  return {
    revoke(documentId?: string, userId?: string, session?: string, refreshGrant = false) {
      for (const room of rooms.values()) {
        if (documentId && room.documentId !== documentId) continue;
        void serial(room.documentId, async () => {
          if (rooms.get(room.documentId) !== room) return;
          if (refreshGrant) {
            try { await checkAccess(room); }
            catch { await remove(room, () => true, 'ACCESS_CHECK_FAILED'); }
            return;
          }
          await remove(room, p => (!userId || p.userId === userId) && (!session || p.session === session), 'ACCESS_REVOKED');
        });
      }
    },
    async close() {
      clearInterval(sweep);
      for (const socket of sockets) socket.terminate();
      await Promise.all([...locks.values()]);
      for (const room of rooms.values()) await remove(room, () => true, 'SHUTDOWN');
    }
  };
}

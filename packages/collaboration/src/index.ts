import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { captureExperimentalOrderLog,validateExperimentalOrderTransition,canEditRole, assertAssetScope, listPendingAssetReferences, decodeBase64, encodeBase64, readContent, validateContent, validatePageLayout, readPageLayout, type Role, type SyncMode, type ChatMessage } from '@converge/shared';
import { LocalDocumentStore, type PendingRecovery } from './persistence';
import { UpdateScheduler } from './scheduler';
import { createTrafficCounter } from './traffic';
import { hasUnseenChanges } from './recovery-state';
import { duplicateReplacements, wouldDuplicateReplacement } from '@converge/shared';
import { selectedIceRoute, type IceRouteEvidence } from './rtc-route-evidence';

export { LocalDocumentStore } from './persistence';
export { UpdateScheduler } from './scheduler';

export type Peer = { peerId: string; user: { id: string; name: string }; role: Role; expiresAt: number };
export type MemberPresence = { userId: string; isOnline: boolean; lastSeenAt: string | null; activeBranches: string[] };
export type ChatTyping = { type: 'chat-typing'; userId: string; user: { id: string; name: string }; recipientId: string | null; isTyping: boolean; expiresAt: number };
export type ChatRead = { type: 'chat-read'; userId: string; peerId: string | null; lastMessageId: string | null; readAt: string };
export type SyncSnapshot = {
  connection: 'connecting' | 'online' | 'offline' | 'error';
  local: 'loading' | 'saving' | 'saved' | 'error';
  server: 'pending' | 'saved' | 'disconnected';
  role: Role | null;
  peers: Peer[];
  members: MemberPresence[];
  transport: 'websocket' | 'peer' | 'local';
  pendingUpdates: number;
  rtt: number | null;
  bytesSent: number;
  bytesReceived: number;
  error: string | null;
  mode: SyncMode;
  peerConnections: number;
  peerConnectionFailed?: boolean;
};
export type CollaborationOptions = {
  documentId: string;
  branchId: string;
  user: { id: string; name: string };
  mode?: SyncMode;
  syncUrl?: string;
  /** Local isolated browser research only. Default peers reject order metadata. */
  testOnlyExperimentalTableOrder?:true;
  /** Resolve local-only image refs before making CRDT updates public. */
  prepareAssets?: (doc:Y.Doc,signal:AbortSignal)=>Promise<void>;
};

type RtcPeer = { descriptor: Peer; connection: RTCPeerConnection; channel?: RTCDataChannel; candidates: RTCIceCandidateInit[]; outgoing: string[]; chunks: Map<string, { parts: string[]; total: number; received: number; size: number; createdAt: number }> };
const localWriteError = 'Không lưu được dữ liệu trên thiết bị. Kiểm tra dung lượng và quyền lưu trữ.';
type ListenerSource = 'status' | 'chat' | 'typing' | 'read' | 'recovery' | 'comments';
type ReceiveStage = 'message' | 'ready-assets' | 'ready-local' | 'ready-base' | 'ready-remote' | 'ready-apply' | 'ready-checkpoint' | 'update' | 'ack' | 'awareness';
const receiveErrorMessages: Partial<Record<ReceiveStage, string>> = {
  'ready-assets':'Chưa thể tải ảnh chờ đồng bộ. Ảnh và bản sửa vẫn ở thiết bị; hãy kiểm tra kết nối/quyền rồi thử lại.',
  'ready-local': 'Không đọc được nội dung trên thiết bị để đồng bộ.',
  'ready-base': 'Không đọc được mốc đồng bộ trên thiết bị.',
  'ready-remote': 'Không mở được bản tài liệu từ máy chủ.',
};

/** Consumers must not interrupt persistence or delivery to other consumers. */
function notify<T extends unknown[]>(callbacks: Set<(...args: T) => void>, source: ListenerSource, ...args: T) {
  for (const callback of [...callbacks]) {
    try { callback(...args); }
    catch {
      // Exception messages and payloads can contain document text or identities.
      console.error('[Converge sync] subscriber failed', { source });
    }
  }
}

export function createCollaborationSession(options: CollaborationOptions) {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalStateField('user', { name: options.user.name, color: '#217368' });
  const store = new LocalDocumentStore();
  const cacheKey = `${options.user.id}:${options.documentId}:${options.branchId}`;
  const listeners = new Set<() => void>();
  const chatListeners = new Set<(message: ChatMessage) => void>();
  const typingListeners = new Set<(event: ChatTyping) => void>();
  const readListeners = new Set<(event: ChatRead) => void>();
  const recoveryListeners = new Set<() => void>();
  const commentListeners = new Set<() => void>();
  const rtc = new Map<string, RtcPeer>();
  const signaling = new Map<string, Promise<void>>();
  const setupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const websocketPeers = new Set<string>();
  const inflight = new Map<string, { generation: number; update: Uint8Array }>();
  let serverDoc = new Y.Doc();
  let serverKnown = false;
  let pendingRecovery: PendingRecovery | undefined;
  let recovering = false;
  let assetBlocked=false,preparingAssets=false,assetBarrier=false;
  let assetController:AbortController|undefined;
  function inspectAssetBarrier(){
    try{assetBlocked=listPendingAssetReferences(readContent(doc)).length>0;}catch{assetBlocked=true;}
    if(assetBlocked)assetBarrier=true;
    return assetBlocked;
  }
  const blocked=()=>assetBlocked||preparingAssets;
  let socket: WebSocket | null = null;
  let ownPeerId = '';
  let leaseUntil = 0;
  let iceServers: RTCIceServer[] = [];
  let destroyed = false;
  let manuallyOffline = false;
  let denied = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectionTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  let serverRevision: number | null = null;
  let queuedRevision: number | null = null;
  let reconnectDelay = 750;
  let generation = 0;
  let acknowledged = 0;
  let localVersion = 0;
  let writeTail = Promise.resolve();
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => { resolveReady = resolve; });
  let initialized = false;
  let snapshot: SyncSnapshot = {
    connection: 'connecting', local: 'loading', server: 'disconnected', role: null, peers: [], members: [],
    transport: 'local', pendingUpdates: 0, rtt: null, bytesSent: 0, bytesReceived: 0,
    error: null, mode: options.mode ?? 'adaptive', peerConnections: 0,
  };
  const traffic = createTrafficCounter(totals => emit(totals));

  function emit(changes: Partial<SyncSnapshot>) {
    if (destroyed) return;
    snapshot = { ...snapshot, ...traffic.takeTotals(), ...changes };
    notify(listeners, 'status');
  }

  function markInitialized() {
    if (!initialized) { initialized = true; resolveReady(); }
  }

  function persist() {
    const version = ++localVersion;
    const state = Y.encodeStateAsUpdate(doc);
    const role = snapshot.role;
    emit({ local: 'saving' });
    const serverState = serverKnown ? Y.encodeStateAsUpdate(serverDoc) : undefined;
    const recovery = pendingRecovery;
    const write = writeTail.then(() => store.save({ key: cacheKey, state, role, updatedAt: Date.now(), serverState, recovery }));
    writeTail = write.then(() => {
      if (version === localVersion) emit({ local: 'saved', ...(snapshot.error === localWriteError ? { error: null } : {}) });
    }).catch(() => emit({ local: 'error', error: localWriteError }));
    // Keep the serialization tail usable after failure, while callers that
    // require a durable checkpoint can observe this particular transaction.
    return write.then(() => true, () => false);
  }

  function sendWs(message: unknown) {
    const type=(message as {type?:string}).type;
    if((type==='update'||type==='recover')&&blocked())return false;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    const serialized = JSON.stringify(message);
    // A transport can close between the readiness check and the native send.
    // Keep the Y.Doc/local checkpoint and let reconnect exchange missing state;
    // a failed send must not become an ACK or a successful traffic sample.
    try { socket.send(serialized); } catch { return false; }
    traffic.record('sent', new TextEncoder().encode(serialized).byteLength);
    return true;
  }

  function clearHeartbeat() {
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }

  function resync() {
    if (socket?.readyState !== WebSocket.OPEN) return;
    emit({ connection: 'connecting', server: 'disconnected' });
    socket.close(4000, 'Resynchronizing document');
    connect();
  }

  function heartbeat() {
    if (heartbeatTimer || preparingAssets) return;
    const current = socket;
    if (!sendWs({ type: 'ping', at: Date.now() })) return;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (socket === current && !preparingAssets) resync();
    }, 10_000);
  }

  function hasRevisionGap(revision: number): boolean {
    if (serverRevision === null || !Number.isSafeInteger(revision)) return false;
    if (revision > serverRevision + 1) {
      resync();
      return true;
    }
    return false;
  }

  function advanceServerRevision(revision: number) {
    if (serverRevision !== null && Number.isSafeInteger(revision)) serverRevision = Math.max(serverRevision, revision);
  }

  function sendPeer(peer: RtcPeer, message: unknown) {
    if ((recovering||blocked()) && (message as { type?: string }).type === 'update') return;
    if (peer.channel?.readyState !== 'open' || peer.descriptor.expiresAt <= Date.now() || leaseUntil <= Date.now()) return;
    const serialized = JSON.stringify(message);
    const id = crypto.randomUUID();
    const total = Math.ceil(serialized.length / 16000);
    if (total > 256 || peer.outgoing.length > 2048) { closePeer(peer.descriptor.peerId); return; }
    if (total <= 1) peer.outgoing.push(serialized);
    else for (let index = 0; index < total; index++) {
      peer.outgoing.push(JSON.stringify({ type: 'chunk', id, index, total, data: serialized.slice(index * 16000, (index + 1) * 16000) }));
    }
    flushPeer(peer);
  }

  function flushPeer(peer: RtcPeer) {
    if (recovering||blocked()) return;
    if (peer.channel?.readyState !== 'open' || peer.descriptor.expiresAt <= Date.now() || leaseUntil <= Date.now()) return;
    while (peer.outgoing.length && peer.channel.bufferedAmount < 128 * 1024) {
      const message = peer.outgoing.shift()!;
      try {
        peer.channel.send(message);
        traffic.record('sent', new TextEncoder().encode(message).byteLength);
      } catch { closePeer(peer.descriptor.peerId); break; }
    }
  }

  function updateTransport() {
    const peerConnections = [...rtc.values()].filter((peer) => peer.channel?.readyState === 'open' && peer.descriptor.expiresAt > Date.now() && leaseUntil > Date.now()).length;
    emit({ peerConnections, transport: socket?.readyState === WebSocket.OPEN && snapshot.connection === 'online' ? 'websocket' : peerConnections > 0 ? 'peer' : 'local' });
  }

  function publish(update: Uint8Array) {
    const baseRevision = queuedRevision ?? serverRevision;
    queuedRevision = null;
    if (!canEditRole(snapshot.role) || denied || manuallyOffline) return;
    if (recovering||blocked()) return;
    // The scheduler may hold a delta that predates the local asset barrier.
    // Publish the complete missing state instead, so no intermediate pending reference escapes.
    if(assetBarrier){if(snapshot.connection!=='online')return;update=Y.encodeStateAsUpdate(doc,Y.encodeStateVector(serverDoc));}
    if (snapshot.connection === 'online') {
      const id = crypto.randomUUID();
      inflight.set(id, { generation, update });
      if (!sendWs({ type: 'update', id, data: encodeBase64(update), baseRevision })) inflight.delete(id);
    }
    const message = { type: 'update', data: encodeBase64(update) };
    for (const peer of rtc.values()) sendPeer(peer, message);
  }

  const scheduler = new UpdateScheduler(publish, snapshot.mode);
  const relayScheduler = new UpdateScheduler((update) => {
    if (!canEditRole(snapshot.role) || denied || manuallyOffline) return;
    for (const peer of rtc.values()) {
      if (snapshot.connection === 'online' && websocketPeers.has(peer.descriptor.peerId)) continue;
      sendPeer(peer, { type: 'update', data: encodeBase64(update) });
    }
  }, snapshot.mode);
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const wasBlocked=assetBlocked;
    inspectAssetBarrier();
    if (origin === 'cache') return;
    persist();
    if(assetBlocked){
      scheduler.clear();relayScheduler.clear();
      for(const peer of rtc.values())peer.outgoing.length=0;
      // The editor may have finished staging a file just as connectivity returned.
      // Re-enter the ready/preflight path, not the normal delta publisher.
      if(snapshot.connection==='online'&&!manuallyOffline&&!preparingAssets){
        queueMicrotask(()=>{if(assetBlocked&&socket?.readyState===WebSocket.OPEN)socket.close();});
      }
    }
    if(wasBlocked&&!assetBlocked&&!preparingAssets&&snapshot.connection==='online'&&!manuallyOffline)assetBarrier=true;
    if (origin === 'server') { if(!blocked())relayScheduler.enqueue(update); return; }
    generation++;
    emit({ pendingUpdates: generation - acknowledged, server: snapshot.connection === 'online' ? 'pending' : 'disconnected' });
    if(!blocked()){
      // A remote update may arrive while local edits are waiting in the batch.
      queuedRevision ??= serverRevision;
      scheduler.enqueue(update);
    }
  });

  function broadcastAwareness(ids: number[]) {
    if (manuallyOffline || denied || !ids.length) return;
    const message = { type: 'awareness', data: encodeBase64(encodeAwarenessUpdate(awareness, ids)) };
    sendWs(message);
    for (const peer of rtc.values()) sendPeer(peer, message);
  }
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin !== 'remote') broadcastAwareness([...added, ...updated, ...removed]);
  });

  function closePeer(peerId: string) {
    clearTimeout(setupTimers.get(peerId));
    setupTimers.delete(peerId);
    signaling.delete(peerId);
    const peer = rtc.get(peerId);
    rtc.delete(peerId);
    peer?.channel?.close();
    peer?.connection.close();
    if (!websocketPeers.has(peerId) || snapshot.connection !== 'online') removePeerCursor(peerId);
    updateTransport();
  }

  function removePeerCursor(peerId: string) {
    const ids = [...awareness.getStates()].filter(([, state]) => state.peerId === peerId).map(([id]) => id);
    if (ids.length) removeAwarenessStates(awareness, ids, 'remote');
  }

  function bindChannel(peer: RtcPeer, channel: RTCDataChannel) {
    peer.channel = channel;
    channel.bufferedAmountLowThreshold = 64 * 1024;
    channel.onbufferedamountlow = () => flushPeer(peer);
    channel.onopen = () => {
      if (rtc.get(peer.descriptor.peerId) !== peer) return;
      clearTimeout(setupTimers.get(peer.descriptor.peerId));
      setupTimers.delete(peer.descriptor.peerId);
      emit({ peerConnectionFailed: false });
      updateTransport();
      if (canEditRole(snapshot.role)) sendPeer(peer, { type: 'update', data: encodeBase64(Y.encodeStateAsUpdate(doc)) });
      sendPeer(peer, { type: 'awareness', data: encodeBase64(encodeAwarenessUpdate(awareness, [doc.clientID])) });
    };
    channel.onclose = () => { if (!websocketPeers.has(peer.descriptor.peerId) || snapshot.connection !== 'online') removePeerCursor(peer.descriptor.peerId); updateTransport(); };
    channel.onmessage = (event) => {
      if (typeof event.data !== 'string' || event.data.length > 3_000_000 || peer.descriptor.expiresAt <= Date.now() || leaseUntil <= Date.now() || denied || manuallyOffline) return;
      try {
        let message = JSON.parse(event.data);
        traffic.record('received', new TextEncoder().encode(event.data).byteLength);
        if (message.type === 'chunk') {
          if (typeof message.id !== 'string' || message.id.length > 64 || !Number.isInteger(message.index) || !Number.isInteger(message.total) || message.total < 1 || message.total > 256 || message.index < 0 || message.index >= message.total || typeof message.data !== 'string' || message.data.length > 16000) return;
          for (const [id, partial] of peer.chunks) if (Date.now() - partial.createdAt > 30000) peer.chunks.delete(id);
          if (peer.chunks.size >= 4 && !peer.chunks.has(message.id)) return;
          let partial = peer.chunks.get(message.id);
          if (!partial) { partial = { parts: [], total: message.total, received: 0, size: 0, createdAt: Date.now() }; peer.chunks.set(message.id, partial); }
          if (partial.total !== message.total || partial.parts[message.index] !== undefined) return;
          partial.parts[message.index] = message.data; partial.received++; partial.size += message.data.length;
          if (partial.size > 4_000_000) { peer.chunks.delete(message.id); return; }
          if (partial.received < partial.total) return;
          peer.chunks.delete(message.id);
          message = JSON.parse(partial.parts.join(''));
        }
        if (message.type === 'update' && canEditRole(peer.descriptor.role) && typeof message.data === 'string') {
          const update = decodeBase64(message.data);
          if (update.byteLength > 1_000_000) return;
          const candidate = new Y.Doc();
          try {
            Y.applyUpdate(candidate, Y.encodeStateAsUpdate(doc));
            const vector = Y.encodeStateVector(candidate);
            const orderLog=captureExperimentalOrderLog(candidate);
            Y.applyUpdate(candidate, update);
            if (duplicateReplacements(candidate, update, vector).length) return;
            validateExperimentalOrderTransition(orderLog,candidate,options.testOnlyExperimentalTableOrder===true);
            const candidateContent=validateContent(readContent(candidate));
            assertAssetScope(candidateContent,options.documentId);
            // A legitimate RTC peer never publishes a local-only draft. Reject
            // any remote introduction, but allow committed edits while our own draft exists.
            const localPending=new Set(listPendingAssetReferences(readContent(doc)).map(ref=>ref.assetId));
            if(listPendingAssetReferences(candidateContent).some(ref=>!localPending.has(ref.assetId)))return;
            validatePageLayout(candidate);
            if (Y.encodeStateAsUpdate(candidate).byteLength > 4_000_000) return;
          } finally { candidate.destroy(); }
          Y.applyUpdate(doc, update, 'peer');
        } else if (message.type === 'awareness' && typeof message.data === 'string' && message.data.length < 88_000) {
          applyAwarenessUpdate(awareness, decodeBase64(message.data), 'remote');
        }
      } catch { /* malformed peer data cannot replace an authorized connection descriptor */ }
    };
  }

  async function ensurePeer(descriptor: Peer, initiate: boolean) {
    if (descriptor.peerId === ownPeerId || descriptor.expiresAt <= Date.now() || typeof RTCPeerConnection === 'undefined' || denied) return;
    let peer = rtc.get(descriptor.peerId);
    if (peer) { peer.descriptor = descriptor; return peer; }
    const connection = new RTCPeerConnection({ iceServers });
    peer = { descriptor, connection, candidates: [], outgoing: [], chunks: new Map() };
    rtc.set(descriptor.peerId, peer);
    // ICE may finish gathering without ever finding a usable pair. Don't
    // leave a failed negotiation looking like a working fallback.
    setupTimers.set(descriptor.peerId, setTimeout(() => {
      if (rtc.get(descriptor.peerId) !== peer || peer?.channel?.readyState === 'open') return;
      closePeer(descriptor.peerId);
      emit({ peerConnectionFailed: true });
    }, 15000));
    connection.onicecandidate = (event) => {
      if (event.candidate && rtc.get(descriptor.peerId) === peer) sendWs({ type: 'signal', to: descriptor.peerId, signal: { candidate: event.candidate.toJSON() } });
    };
    connection.onconnectionstatechange = () => {
      if (rtc.get(descriptor.peerId) !== peer) return;
      if (connection.connectionState === 'failed' || connection.connectionState === 'closed') {
        closePeer(descriptor.peerId);
        if (connection.connectionState === 'failed') emit({ peerConnectionFailed: true });
      }
      else updateTransport();
    };
    connection.ondatachannel = (event) => bindChannel(peer!, event.channel);
    if (initiate) {
      bindChannel(peer, connection.createDataChannel('converge', { ordered: true }));
      await connection.setLocalDescription(await connection.createOffer());
      if (rtc.get(descriptor.peerId) !== peer) return;
      sendWs({ type: 'signal', to: descriptor.peerId, signal: { description: connection.localDescription?.toJSON() } });
    }
    return peer;
  }

  async function receiveSignal(from: string, signal: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) {
    const descriptor = snapshot.peers.find((peer) => peer.peerId === from);
    if (!descriptor) return;
    const peer = await ensurePeer(descriptor, false);
    if (!peer) return;
    if (signal.description) {
      await peer.connection.setRemoteDescription(signal.description);
      for (const candidate of peer.candidates.splice(0)) await peer.connection.addIceCandidate(candidate);
      if (signal.description.type === 'offer') {
        await peer.connection.setLocalDescription(await peer.connection.createAnswer());
        if (rtc.get(from) !== peer) return;
        sendWs({ type: 'signal', to: from, signal: { description: peer.connection.localDescription?.toJSON() } });
      }
    } else if (signal.candidate) {
      if (peer.connection.remoteDescription) await peer.connection.addIceCandidate(signal.candidate);
      else peer.candidates.push(signal.candidate);
    }
  }

  async function receive(event: MessageEvent) {
    if (destroyed || typeof event.data !== 'string' || event.data.length > 6_000_000) return;
    let message;
    try {
      message = JSON.parse(event.data);
      if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') throw new Error('Invalid frame');
    } catch {
      emit({ error: 'Nhận được thông điệp đồng bộ không hợp lệ.' });
      return;
    }
    let stage: ReceiveStage = 'message';
    let temporaryRemote: Y.Doc | undefined;
    try {
      traffic.record('received', new TextEncoder().encode(event.data).byteLength);
      switch (message.type) {
        case 'ready': {
          const currentSocket = socket;
          stage='ready-assets';
          if(canEditRole(message.role)&&inspectAssetBarrier()){
            if(!options.prepareAssets)throw new Error('Missing offline asset preflight');
            preparingAssets=true;assetController?.abort();const controller=new AbortController();assetController=controller;
            // Block all outgoing CRDT frames until committed asset IDs replace local IDs.
            try{await options.prepareAssets(doc,controller.signal);}
            catch(error){if(destroyed||socket!==currentSocket||controller.signal.aborted)break;throw error;}
            finally{if(assetController===controller){preparingAssets=false;assetController=undefined;}}
            if(destroyed||socket!==currentSocket||controller.signal.aborted||socket?.readyState!==WebSocket.OPEN)break;
            if(inspectAssetBarrier())throw new Error('Pending asset remains');
          }
          // Capture intent before applying the remote state; the merged result
          // cannot reconstruct what the disconnected author originally wrote.
          stage = 'ready-local';
          const local = validateContent(readContent(doc));
          stage = 'ready-base';
          const base = serverKnown ? validateContent(readContent(serverDoc)) : null;
          stage = 'ready-remote';
          const remote = temporaryRemote = new Y.Doc();
          Y.applyUpdate(remote, decodeBase64(message.state));
          const missing = Y.encodeStateAsUpdate(doc, decodeBase64(message.vector));
          const changed = hasUnseenChanges(remote, missing);
          if (canEditRole(message.role) && !pendingRecovery && changed) {
            pendingRecovery = { id: crypto.randomUUID(), data: missing, base, local, baseLayout:serverKnown?readPageLayout(serverDoc):null,localLayout:readPageLayout(doc) };
          }
          recovering = !!pendingRecovery && canEditRole(message.role);
          scheduler.clear();
          queuedRevision = null;
          serverDoc.destroy(); serverDoc = remote; serverKnown = true;
          temporaryRemote = undefined;
          ownPeerId = message.peerId;
          websocketPeers.clear();
          for (const peer of message.peers ?? []) websocketPeers.add(peer.peerId);
          awareness.setLocalStateField('peerId', ownPeerId);
          leaseUntil = message.expiresAt;
          stage = 'ready-apply';
          const remoteState = decodeBase64(message.state);
          if (!changed || !wouldDuplicateReplacement(doc, remoteState)) Y.applyUpdate(doc, remoteState, 'server');
          serverRevision = Number.isSafeInteger(message.revision) ? message.revision : null;
          emit({ connection: 'online', role: message.role, peers: message.peers ?? [], error: null });
          stage = 'ready-checkpoint';
          const recoveryCheckpoint = persist();
          markInitialized();
          reconnectDelay = 750;
          if (canEditRole(message.role)) {
            if (pendingRecovery) {
              generation++;
              const sentGeneration = generation;
              emit({ server: 'pending', pendingUpdates: generation - acknowledged });
              // Keep a stable evidence/update ID across a crash or lost ACK.
              // Only transmit once the IndexedDB transaction has completed.
              const durable = await recoveryCheckpoint;
              if (destroyed || socket !== currentSocket || socket?.readyState !== WebSocket.OPEN) break;
              if(blocked()){socket.close();break;}
              if (!durable) {
                emit({ error: 'Chưa gửi được bản sửa ngoại tuyến vì không lưu được mốc rà soát trên thiết bị. Hãy kiểm tra bộ nhớ rồi kết nối lại.' });
                break;
              }
              const recovery = pendingRecovery;
              if (!recovery) break;
              inflight.set(recovery.id, { generation: sentGeneration, update: recovery.data });
              if(listPendingAssetReferences(recovery.local).length||(recovery.base&&listPendingAssetReferences(recovery.base).length))throw new Error('Invalid persisted pending recovery');
              if(!sendWs({ type: 'recover', id: recovery.id, data: encodeBase64(recovery.data), base: recovery.base, local: recovery.local, baseLayout:recovery.baseLayout,localLayout:recovery.localLayout }))inflight.delete(recovery.id);
            }
            else { if(blocked()){socket?.close();break;} acknowledged = generation;assetBarrier=false; emit({ server: 'saved', pendingUpdates: 0 }); }
          } else if (changed || pendingRecovery) {
            emit({ server: 'disconnected', pendingUpdates: Math.max(1, generation - acknowledged), error: 'Quyền hiện tại chỉ cho xem. Bản sửa trên thiết bị vẫn được giữ nhưng chưa thể gửi lên máy chủ.' });
          } else emit({ server: 'saved', pendingUpdates: 0 });
          for (const peer of snapshot.peers) void ensurePeer(peer, false).catch(() => {});
          broadcastAwareness([doc.clientID]);
          updateTransport();
          break;
        }
        case 'update': {
          stage = 'update';
          if (hasRevisionGap(message.revision)) break;
          const update = decodeBase64(message.data);
          Y.applyUpdate(serverDoc, update);
          if (!wouldDuplicateReplacement(doc, update)) Y.applyUpdate(doc, update, 'server');
          advanceServerRevision(message.revision);
          // Read-only peers can receive an edit through RTC before the server
          // broadcasts its committed copy. They cannot publish/receive ACKs;
          // reconcile against the committed replica even for a duplicate update.
          if(!canEditRole(snapshot.role)&&!pendingRecovery&&!hasUnseenChanges(serverDoc,Y.encodeStateAsUpdate(doc,Y.encodeStateVector(serverDoc)))){
            scheduler.clear();acknowledged=generation;emit({server:'saved',pendingUpdates:0,error:null});persist();
          }
          break;
        }
        case 'ack': {
          stage = 'ack';
          const sent = inflight.get(message.id);
          if (sent !== undefined) {
            // A replay receipt can name the latest revision without carrying
            // that revision's update. Only a new commit advances this cursor.
            if (message.changed === true && hasRevisionGap(message.revision)) break;
            inflight.delete(message.id);
            if (message.guarded) {
              // The server broadcasts the accepted delta to the sender too.
              // Reconcile deferred frames with its authoritative delete set.
              Y.applyUpdate(doc, Y.encodeStateAsUpdate(serverDoc), 'server');
            } else Y.applyUpdate(serverDoc, sent.update);
            if (message.changed === true) advanceServerRevision(message.revision);
            acknowledged = Math.max(acknowledged, sent.generation);
            if (pendingRecovery?.id === message.id) {
              pendingRecovery = undefined;
              recovering = false;
              scheduler.clear();
              queuedRevision = null;
              // Edits made while the recovery transaction was in flight must
              // still be sent, without acknowledging them as part of that ACK.
              const remaining = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(serverDoc));
              if (hasUnseenChanges(serverDoc, remaining)) {
                generation++;
                publish(remaining);
              } else acknowledged = generation;
              for (const peer of rtc.values()) {
                flushPeer(peer);
                sendPeer(peer, { type: 'update', data: encodeBase64(Y.encodeStateAsUpdate(doc)) });
              }
              notify(recoveryListeners, 'recovery');
            }
            persist();
            if(acknowledged>=generation&&!blocked()&&!hasUnseenChanges(serverDoc,Y.encodeStateAsUpdate(doc,Y.encodeStateVector(serverDoc))))assetBarrier=false;
            emit({ pendingUpdates: generation - acknowledged, server: acknowledged >= generation&&!blocked() ? 'saved' : 'pending' });
          }
          break;
        }
        case 'pong': {
          clearHeartbeat();
          if (serverRevision !== null && Number.isSafeInteger(message.revision) && message.revision > serverRevision) {
            resync();
            break;
          }
          const rtt = Math.max(0, Date.now() - Number(message.at));
          scheduler.observeRtt(rtt); emit({ rtt }); break;
        }
        case 'lease': {
          leaseUntil = message.expiresAt;
          const descriptors = new Map<string, Peer>((message.peers ?? []).filter((peer: Peer) => peer.peerId !== ownPeerId).map((peer: Peer) => [peer.peerId, peer]));
          for (const peer of rtc.values()) { const newer = descriptors.get(peer.descriptor.peerId); if (newer) peer.descriptor = newer; }
          emit({ peers: [...new Map([...snapshot.peers, ...descriptors.values()].map((peer: Peer) => [peer.peerId, peer])).values()].filter((peer) => peer.peerId !== ownPeerId && peer.expiresAt > Date.now()) });
          break;
        }
        case 'peer-joined':
          websocketPeers.add(message.peer.peerId);
          emit({ peers: [...snapshot.peers.filter((peer) => peer.peerId !== message.peer.peerId), message.peer] });
          void ensurePeer(message.peer, true).catch(() => {});
          broadcastAwareness([doc.clientID]);
          break;
        case 'peer-left':
          websocketPeers.delete(message.peerId);
          if (rtc.get(message.peerId)?.channel?.readyState !== 'open') removePeerCursor(message.peerId);
          // Established P2P channels still respect their authorization lease.
          break;
        case 'access-revoked':
          closePeer(message.peerId);
          emit({ peers: snapshot.peers.filter((peer) => peer.peerId !== message.peerId) });
          break;
        case 'signal': {
          // An ICE candidate can arrive while setRemoteDescription is pending.
          // Serialize only this peer's negotiation, never document updates.
          const from = message.from;
          const currentSocket = socket;
          const previous = signaling.get(from) ?? Promise.resolve();
          const task = previous.then(async () => {
            if (destroyed || socket !== currentSocket || !websocketPeers.has(from) || signaling.get(from) === undefined) return;
            await receiveSignal(from, message.signal);
          }).catch(() => {
            if (socket === currentSocket && signaling.get(from) === task) {
              closePeer(from);
              emit({ peerConnectionFailed: true });
            }
          });
          signaling.set(from, task);
          void task.then(() => { if (signaling.get(from) === task) signaling.delete(from); });
          break;
        }
        case 'awareness':
          stage = 'awareness';
          applyAwarenessUpdate(awareness, decodeBase64(message.data), 'remote');
          break;
        case 'chat-message':
          notify(chatListeners, 'chat', message.message as ChatMessage);
          break;
        case 'chat-typing':
          notify(typingListeners, 'typing', message as ChatTyping);
          break;
        case 'chat-read':
          notify(readListeners, 'read', message as ChatRead);
          break;
        case 'recovery-changed':
          notify(recoveryListeners, 'recovery');
          break;
        case 'comments-changed':
          if (message.branchId === options.branchId) notify(commentListeners, 'comments');
          break;
        case 'document-presence':
          emit({ members: message.members });
          break;
        case 'error':
          emit({ error: message.message ?? 'Không thể đồng bộ cập nhật.' });
          break;
      }
    } catch {
      temporaryRemote?.destroy();
      console.error('[Converge sync] frame processing failed', { stage });
      const readyFailed = stage.startsWith('ready-');
      emit({
        ...(readyFailed ? { connection: 'error' as const, server: 'disconnected' as const } : {}),
        error: `${receiveErrorMessages[stage] ?? 'Không xử lý được cập nhật đồng bộ.'} Bản sao trên thiết bị vẫn được giữ.`,
      });
      if (readyFailed) updateTransport();
    }
  }

  function connect(explicitRetry = false) {
    if (destroyed || (denied && !explicitRetry)) return;
    // Access can be restored without reloading the document. Only an explicit
    // user retry may reopen authentication after a denial; online events and
    // backoff timers must not keep retrying revoked access in the background.
    if (explicitRetry) denied = false;
    manuallyOffline = false;
    if(typeof navigator!=='undefined'&&navigator.onLine===false){emit({connection:'offline',server:'disconnected'});return;}
    if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
    // A failed ready frame can leave the transport open without an initialized
    // sync session. Explicit retry must authenticate again rather than return
    // early because that failed socket still reports OPEN.
    if (explicitRetry && snapshot.connection === 'error' && socket?.readyState === WebSocket.OPEN) {
      const failed = socket;
      socket = null;
      failed.close();
    }
    if (socket && socket.readyState <= WebSocket.OPEN) return;
    // A closed transport cannot acknowledge its outstanding frames. The next
    // ready frame reconciles the original Y.Doc and any durable recovery intent.
    inflight.clear();recovering=false;
    clearHeartbeat();
    serverRevision = null;
    if(connectionTimer){clearTimeout(connectionTimer);connectionTimer=null;}
    emit({ connection: 'connecting' });
    const configured = options.syncUrl || process.env.NEXT_PUBLIC_SYNC_URL;
    const defaultUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}${location.port === '3000' ? ':3388' : location.port ? `:${location.port}` : ''}/sync`;
    const url = new URL(configured || defaultUrl, location.href);
    url.searchParams.set('documentId', options.documentId);
    url.searchParams.set('branchId', options.branchId);
    const current = new WebSocket(url);
    socket = current;
    connectionTimer=setTimeout(()=>{
      connectionTimer=null;
      if(socket!==current||destroyed||current.readyState!==WebSocket.CONNECTING)return;
      current.close();
      // Some browsers do not dispatch close promptly for a stalled handshake.
      if(socket===current){socket=null;inflight.clear();recovering=false;emit({connection:'offline',server:'disconnected',error:'Kết nối máy chủ quá thời gian chờ; bản sửa trên thiết bị vẫn được giữ.'});if(!manuallyOffline&&!denied&&(typeof navigator==='undefined'||navigator.onLine!==false)){reconnectTimer=setTimeout(connect,reconnectDelay);reconnectDelay=Math.min(10000,reconnectDelay*1.8);}}
    },12000);
    // Serialize frames only across asynchronous asset preflight. Preserve
    // synchronous delivery of ordinary frames and subscriber diagnostics.
    let receiveTail:Promise<void>|undefined;
    function queueReceive(task:Promise<void>){
      const tail=task.catch(()=>{});receiveTail=tail;
      void tail.then(()=>{if(receiveTail===tail)receiveTail=undefined;});
    }
    current.onmessage = (event) => {
      if(socket!==current||destroyed)return;
      if(receiveTail){queueReceive(receiveTail.then(async()=>{if(socket===current&&!destroyed)await receive(event);}));return;}
      const processing=receive(event);
      if(preparingAssets)queueReceive(processing);
    };
    current.onopen = () => {if(socket!==current||destroyed)return;if(connectionTimer){clearTimeout(connectionTimer);connectionTimer=null;}heartbeat();};
    current.onerror = () => { if (socket === current) emit({ error: 'Chưa kết nối được máy chủ. Bản lưu trên thiết bị vẫn được giữ.' }); };
    current.onclose = (event) => {
      if (socket !== current) return;
      clearHeartbeat();
      if(connectionTimer){clearTimeout(connectionTimer);connectionTimer=null;}
      socket = null;
      assetController?.abort();assetController=undefined;preparingAssets=false;
      recovering = false;
      inflight.clear();
      if (event.code === 1008 || event.code === 4003 || event.code === 4403) {
        denied = true;
        for (const id of [...rtc.keys()]) closePeer(id);
        emit({ connection: 'error', role: 'viewer', server: 'disconnected', error: 'Quyền đồng bộ đã hết hoặc bị thu hồi. Thay đổi cục bộ chưa được gửi vẫn được giữ trên thiết bị.' });
      } else {
        if(event.code===4002){
          // A changed grant is not an ordinary network partition. Stop using
          // every old peer lease and wait for an authenticated ready frame.
          leaseUntil=0;scheduler.clear();relayScheduler.clear();
          for(const id of [...rtc.keys()])closePeer(id);
          emit({connection:'connecting',role:'viewer',peers:[],server:'disconnected'});
        }else emit({ connection: 'offline', server: 'disconnected' });
        if (!destroyed && !manuallyOffline && (typeof navigator==='undefined'||navigator.onLine!==false)) {
          reconnectTimer = setTimeout(connect, reconnectDelay);
          reconnectDelay = Math.min(10000, reconnectDelay * 1.8);
        }
      }
      updateTransport();
    };
  }

  function disconnect() {
    manuallyOffline = true;
    clearHeartbeat();
    assetController?.abort();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (connectionTimer) {clearTimeout(connectionTimer);connectionTimer=null;}
    socket?.close();
    for (const id of [...rtc.keys()]) closePeer(id);
    emit({ connection: 'offline', server: 'disconnected', transport: 'local' });
  }

  const interval = setInterval(() => {
    heartbeat();
    for (const [id, peer] of rtc) if (peer.descriptor.expiresAt <= Date.now() || leaseUntil <= Date.now()) closePeer(id);
    const remaining = snapshot.peers.filter((peer) => peer.expiresAt > Date.now());
    if (remaining.length !== snapshot.peers.length) emit({ peers: remaining });
  }, 15000);

  const onOnline = () => { if (!manuallyOffline&&!denied) {
    // An earlier handshake may have started just before the network disappeared.
    if(socket?.readyState===WebSocket.CONNECTING){const stale=socket;socket=null;stale.close();}
    connect();
  } };
  const onOffline=()=>{if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}if(connectionTimer){clearTimeout(connectionTimer);connectionTimer=null;}clearHeartbeat();socket?.close();emit({connection:'offline',server:'disconnected'});};
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  void (async () => {
    try {
      const cached = await store.load(cacheKey);
      if (destroyed) { store.close(); return; }
      if (cached) {
        Y.applyUpdate(doc, cached.state, 'cache');
        if (cached.serverState) { Y.applyUpdate(serverDoc, cached.serverState); serverKnown = true; }
        pendingRecovery = cached.recovery;
        emit({ local: 'saved', role: cached.role });
        markInitialized();
      } else emit({ local: 'saved' });
    } catch {
      emit({ local: 'error', error: 'Không mở được kho lưu ngoại tuyến. Trình duyệt có thể đang chặn IndexedDB.' });
    }
    try {
      const response = await fetch('/api/rtc-config', { credentials: 'same-origin' });
      if (response.ok) { const settings = await response.json(); iceServers = settings.iceServers ?? []; }
    } catch { /* Cached editing and WebSocket can work without RTC discovery. */ }
    if (!destroyed) connect();
  })();

  return {
    doc, awareness, ready, documentId: options.documentId,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    subscribeChat(listener: (message: ChatMessage) => void) { chatListeners.add(listener); return () => { chatListeners.delete(listener); }; },
    subscribeTyping(listener: (event: ChatTyping) => void) { typingListeners.add(listener); return () => { typingListeners.delete(listener); }; },
    subscribeRead(listener: (event: ChatRead) => void) { readListeners.add(listener); return () => { readListeners.delete(listener); }; },
    subscribeRecovery(listener: () => void) { recoveryListeners.add(listener); return () => { recoveryListeners.delete(listener); }; },
    subscribeComments(listener: () => void) { commentListeners.add(listener); return () => { commentListeners.delete(listener); }; },
    sendTyping(recipientId: string | null, isTyping: boolean) { return sendWs({ type: 'chat-typing', recipientId, isTyping }); },
    getSnapshot() { return snapshot; },
    async getPeerRouteEvidence(): Promise<IceRouteEvidence[]> {
      const peers = [...rtc.values()].filter(peer => peer.channel?.readyState === 'open' && peer.descriptor.expiresAt > Date.now());
      const evidence = await Promise.all(peers.map(async peer => {
        try {
          const report = await peer.connection.getStats();
          if (destroyed || rtc.get(peer.descriptor.peerId) !== peer || peer.channel?.readyState !== 'open' || peer.descriptor.expiresAt <= Date.now()) return null;
          return selectedIceRoute(report.entries());
        } catch {
          return { route: 'unknown', localType: null, remoteType: null, protocol: null } as const;
        }
      }));
      return evidence.filter((item): item is IceRouteEvidence => item !== null);
    },
    setMode(mode: SyncMode) { scheduler.setMode(mode); relayScheduler.setMode(mode); emit({ mode }); },
    connect: () => connect(true), disconnect,
    destroy() {
      if (destroyed) return;
      assetController?.abort();
      scheduler.flush();
      relayScheduler.flush();
      awareness.setLocalState(null);
      destroyed = true;
      traffic.destroy();
      clearInterval(interval);
      clearHeartbeat();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (connectionTimer) clearTimeout(connectionTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      socket?.close();
      for (const peer of rtc.values()) { peer.channel?.close(); peer.connection.close(); }
      rtc.clear();
      for (const timer of setupTimers.values()) clearTimeout(timer);
      setupTimers.clear();
      signaling.clear();
      scheduler.destroy();
      relayScheduler.destroy();
      removeAwarenessStates(awareness, [doc.clientID], 'remote');
      awareness.destroy();
      doc.destroy();
      serverDoc.destroy();
      void writeTail.finally(() => store.close());
      listeners.clear();
      chatListeners.clear();
      typingListeners.clear(); readListeners.clear();
      recoveryListeners.clear();
      commentListeners.clear();
    },
  };
}

export type CollaborationSession = ReturnType<typeof createCollaborationSession>;

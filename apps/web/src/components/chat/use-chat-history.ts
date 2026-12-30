"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, type User } from '@/lib/api';
import { combine, keyFor, type ConversationList, type Message, type MessagePage, type MessagingSession } from '../messaging-types';

type History = {
  key: string;
  messages: Message[];
  older: string | null;
  firstUnread: string | null;
  ready: boolean;
  syncing: boolean;
  error: string;
};
const initial = (key: string): History => ({ key, messages: [], older: null, firstUnread: null, ready: false, syncing: true, error: '' });

export function messagePath(documentId: string, peer: string | null, params: Record<string, string> = {}) {
  const query = new URLSearchParams(params);
  if (peer) query.set('peerId', peer);
  return `/documents/${documentId}/messages?${query}`;
}

/** Each view advances from its last contiguous HTTP/sequence checkpoint. Pushes beyond a gap trigger replay. */
export function useChatHistory(documentId: string, user: User, peer: string | null, session: MessagingSession, connection: string, followsLive: () => boolean) {
  const key = `${documentId}:${user.id}:${keyFor(peer)}`;
  const [history, setHistory] = useState<History>(() => initial(key));
  const current = useRef(initial(key));
  const controller = useRef<{ reload: () => void; older: () => Promise<void>; markVisible: (id: string) => void } | null>(null);
  const markVisible = useCallback((id: string) => controller.current?.markVisible(id), []);
  const reload = useCallback(() => controller.current?.reload(), []);
  const loadOlder = useCallback(async () => { await controller.current?.older(); }, []);
  useEffect(() => {
    let active = true;
    let running = false;
    let rerun = false;
    let loadingOlder = false;
    let boundaryPending = false;
    let tail: Message | undefined;
    const abort = new AbortController();
    const checkpointKey = `converge:chat-cursor:${key}`;
    current.current = initial(key);
    setHistory(current.current);
    const update = (changes: Partial<History>) => {
      if (!active) return;
      current.current = { ...current.current, ...changes };
      setHistory(current.current);
    };
    const saveTail = (message?: Message) => {
      if (!message) return;
      tail = message;
      try { sessionStorage.setItem(checkpointKey, message.id); } catch { /* The server also stores the read cursor. */ }
    };
    const page = (params: Record<string, string>) => api<MessagePage>(messagePath(documentId, peer, params), { signal: abort.signal });
    async function catchUp() {
      if (running) { rerun = true; return; }
      running = true;
      update({ syncing: true });
      try {
        do {
          rerun = false;
          const isFirstLoad = !current.current.ready;
          let after = tail?.id ?? '0';
          let firstUnread: string | null = current.current.firstUnread;
          let seekUnread = !isFirstLoad;
          let batchUnread: string | null = null;
          let older = current.current.older;
          let received: Message[] = [];
          if (isFirstLoad) {
            const list = await api<ConversationList>(`/documents/${documentId}/conversations`, { signal: abort.signal });
            const conversation = peer ? list.direct.find(entry => entry.peer?.id === peer) : list.group;
            let checkpoint: string | null = null;
            try { checkpoint = sessionStorage.getItem(checkpointKey); } catch { /* optional */ }
            seekUnread = !!conversation?.unreadCount;
            const anchor = seekUnread ? conversation?.lastReadMessageId : checkpoint;
            if (anchor) {
              const context = await page({ around: anchor });
              const position = context.messages.findIndex(message => message.id === anchor);
              if (position < 0) throw new Error('Không tìm thấy mốc lịch sử trong cuộc trò chuyện.');
              received = context.messages.slice(0, position + 1);
              older = context.nextCursor;
              after = anchor;
            } else if (!seekUnread) {
              const latest = await page({});
              received = latest.messages;
              older = latest.nextCursor;
              after = received.at(-1)?.id ?? '0';
            }
          }
          while (active) {
            const result = await page({ after });
            if (!active) return;
            if (seekUnread && !batchUnread) batchUnread = result.messages.find(message => message.user.id !== user.id)?.id ?? null;
            received.push(...result.messages);
            if (!result.nextCursor) break;
            if (result.nextCursor === after) throw new Error('Không thể tiếp tục tải lịch sử.');
            after = result.nextCursor;
          }
          if (!active) return;
          if (batchUnread && !boundaryPending) { firstUnread = batchUnread; boundaryPending = true; }
          saveTail(received.at(-1));
          update({ messages: combine(current.current.messages, received), older: isFirstLoad ? older : current.current.older, firstUnread, ready: true, error: '' });
        } while (rerun && active);
      } catch (err) {
        if (active) update({ error: errorMessage(err) });
      } finally {
        running = false;
        if (active) update({ syncing: false });
      }
    }
    function receive(message: Message) {
      if (!active || message.documentId !== documentId) return;
      const messagePeer = message.recipientId == null ? null : message.user.id === user.id ? message.recipientId : message.user.id;
      if (messagePeer !== peer || (message.recipientId && message.user.id !== user.id && message.recipientId !== user.id)) return;
      if (current.current.messages.some(row => row.id === message.id)) return;
      if (!running && current.current.ready && message.sequence != null && message.sequence === (tail?.sequence ?? 0) + 1) {
        const startsUnread = !boundaryPending && message.user.id !== user.id && !followsLive();
        if (startsUnread) boundaryPending = true;
        saveTail(message);
        update({ messages: combine(current.current.messages, [message]), ...(startsUnread ? { firstUnread: message.id } : {}) });
      } else void catchUp();
    }
    const off = session.subscribeChat(event => receive(event as Message));
    const delivered = (event: Event) => {
      const data = (event as CustomEvent<{ userId: string; documentId: string; message: Message }>).detail;
      if (data?.userId === user.id && data.documentId === documentId) receive(data.message);
    };
    const visible = () => { if (document.visibilityState === 'visible') void catchUp(); };
    const forward = () => void catchUp();
    window.addEventListener('converge:chat-delivered', delivered);
    window.addEventListener('online', forward);
    document.addEventListener('visibilitychange', visible);
    // HTTP also repairs a missed final push when no later message exposes a sequence gap.
    const timer = setInterval(visible, 15000);
    controller.current = {
      reload: forward,
      markVisible: id => { if (tail?.id === id) boundaryPending = false; },
      older: async () => {
        const before = current.current.older;
        if (!before || loadingOlder) return;
        loadingOlder = true;
        try {
          const result = await page({ before });
          if (active) update({ messages: combine(current.current.messages, result.messages), older: result.nextCursor, error: '' });
        } catch (err) { if (active) update({ error: errorMessage(err) }); }
        finally { loadingOlder = false; }
      },
    };
    void catchUp();
    return () => {
      active = false;
      abort.abort(); off(); clearInterval(timer);
      window.removeEventListener('converge:chat-delivered', delivered);
      window.removeEventListener('online', forward);
      document.removeEventListener('visibilitychange', visible);
      controller.current = null;
    };
  }, [key, documentId, user.id, peer, session, followsLive]);
  const previousConnection = useRef(connection);
  useEffect(() => {
    if (connection === 'online' && previousConnection.current !== 'online') reload();
    previousConnection.current = connection;
  }, [connection, reload]);
  return { ...(history.key === key ? history : initial(key)), reload, loadOlder, markVisible };
}

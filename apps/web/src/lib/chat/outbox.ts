'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ChatMessage } from '@converge/shared';
import { api, ApiError } from '../api';
import { changeEntry, claimEntry, listEntries, queueEntry, removeEntry, type ChatOutboxEntry, type OutboxInput } from './outbox-store';

export type { ChatOutboxEntry } from './outbox-store';

type Notice = { userId: string; documentId: string; wake?: boolean; message?: ChatMessage };
const noticeName = 'converge:chat-outbox';
let channel: BroadcastChannel | undefined;
function receive(notice: Notice) {
  window.dispatchEvent(new CustomEvent(noticeName, { detail: notice }));
  if (notice.message) window.dispatchEvent(new CustomEvent('converge:chat-delivered', { detail: notice }));
}
function crossTab() {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(noticeName);
    channel.onmessage = event => receive(event.data as Notice);
  }
  return channel;
}
function notify(notice: Notice) {
  receive(notice);
  crossTab()?.postMessage({ userId: notice.userId, documentId: notice.documentId, wake: notice.wake });
}
function listen(userId: string, documentId: string, callback: (notice: Notice) => void) {
  crossTab();
  const listener = (event: Event) => {
    const notice = (event as CustomEvent<Notice>).detail;
    if (notice?.userId === userId && notice.documentId === documentId) callback(notice);
  };
  window.addEventListener(noticeName, listener);
  return () => window.removeEventListener(noticeName, listener);
}

export function useChatOutbox(userId: string, documentId: string) {
  const [snapshot, setSnapshot] = useState<{ userId: string; documentId: string; entries: ChatOutboxEntry[] }>();
  useEffect(() => {
    let version = 0;
    const refresh = () => {
      const requested = ++version;
      void listEntries(userId, documentId).then(entries => {
        if (requested === version) setSnapshot({ userId, documentId, entries });
      }).catch(() => { /* An enqueue reports storage failures to the composer. */ });
    };
    const unsubscribe = listen(userId, documentId, refresh);
    refresh();
    return () => { ++version; unsubscribe(); };
  }, [documentId, userId]);
  const enqueue = useCallback(async (input: OutboxInput) => {
    await queueEntry(userId, documentId, input);
    notify({ userId, documentId, wake: true });
  }, [documentId, userId]);
  const retry = useCallback(async (id: string) => {
    await changeEntry(userId, documentId, id, { status: 'queued', error: undefined, attempts: 0, nextAttemptAt: 0 });
    notify({ userId, documentId, wake: true });
  }, [documentId, userId]);
  const discard = useCallback(async (id: string) => {
    await removeEntry(userId, documentId, id, true);
    notify({ userId, documentId });
  }, [documentId, userId]);
  return { entries: snapshot?.userId === userId && snapshot.documentId === documentId ? snapshot.entries : [], enqueue, retry, discard };
}

export function useChatOutboxRunner(userId: string, documentId: string, socketOnline: boolean) {
  useEffect(() => {
    let active = true;
    let busy = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout>;
    let due = Infinity;
    const scope = { userId, documentId };

    async function drain() {
      const entries = await listEntries(userId, documentId);
      const waiting = new Set<string | null>();
      for (const entry of entries) {
        if (!active || !navigator.onLine) return;
        if (entry.status === 'failed' || waiting.has(entry.recipientId)) continue;
        if (entry.nextAttemptAt > Date.now()) {
          waiting.add(entry.recipientId);
          wakeAt(entry.nextAttemptAt);
          continue;
        }
        const id = entry.clientMessageId;
        const claimed = await claimEntry(userId, documentId, id);
        if (claimed?.status !== 'sending') continue;
        notify(scope);
        let message: ChatMessage;
        try {
          const result = await api<{ message: ChatMessage }>(`/documents/${documentId}/messages`, {
            method: 'POST', signal: AbortSignal.timeout(15000),
            body: JSON.stringify({ clientMessageId: id, expectedSenderId: userId, body: entry.body,
              recipientId: entry.recipientId ?? undefined, replyToId: entry.replyToId }),
          });
          if (!result.message?.id) throw new Error('Máy chủ chưa xác nhận tin nhắn.');
          message = result.message;
        } catch (error) {
          const status = error instanceof ApiError ? error.status : 0;
          if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)) {
            const reason = status === 401 ? 'Đăng nhập lại để gửi tin.' : (error as ApiError).message;
            await changeEntry(userId, documentId, id, { status: 'failed', error: reason });
          } else {
            waiting.add(entry.recipientId);
            const delay = status === 429 ? 60000 : Math.min(30000, 1000 * 2 ** Math.min(entry.attempts, 5));
            const nextAttemptAt = Date.now() + delay;
            await changeEntry(userId, documentId, id, { status: 'queued', attempts: entry.attempts + 1, nextAttemptAt });
            wakeAt(nextAttemptAt);
          }
          notify(scope);
          continue;
        }
        await removeEntry(userId, documentId, id);
        notify({ ...scope, message });
      }
    }

    async function run() {
      if (!active || !navigator.onLine) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        if (navigator.locks) await navigator.locks.request(`${noticeName}:${userId}:${documentId}`, () => active && navigator.onLine ? drain() : undefined);
        else await drain();
      } catch { /* Storage can be temporarily unavailable. The next wake retries committed entries. */ }
      finally {
        busy = false;
        if (active && again) { again = false; schedule(); }
      }
    }
    function wakeAt(when: number) {
      if (!active || when >= due) return;
      clearTimeout(timer);
      due = when;
      timer = setTimeout(() => { due = Infinity; void run(); }, Math.max(0, when - Date.now()));
    }
    function schedule() { wakeAt(Date.now()); }
    const stop = listen(userId, documentId, notice => { if (notice.wake) schedule(); });
    const periodic = setInterval(schedule, 60000);
    window.addEventListener('online', schedule);
    window.addEventListener('focus', schedule);
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(periodic);
      stop();
      window.removeEventListener('online', schedule);
      window.removeEventListener('focus', schedule);
    };
  }, [documentId, userId, socketOnline]);
}

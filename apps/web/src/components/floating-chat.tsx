"use client";

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, Minus, Users, X } from 'lucide-react';
import { api, type User } from '@/lib/api';
import { useChatOutboxRunner } from '@/lib/chat/outbox';
import { useFocusLayer } from '@/lib/use-focus-layer';
import { useMediaQuery } from '@/lib/use-media-query';
import { ChatPanel } from './chat-panel';
import { colorFor, initials, type ConversationList, type Message, type MessagingSession } from './messaging-types';
import './floating-chat.css';

export type FloatingChatHandle = {
  openConversation: (peerId?: string | null) => void;
  toggle: () => void;
  minimize: () => void;
};
type Notification = { id: string; peerId: string | null; senderId: string; senderName: string; body: string };
type Props = { launcherHost?: HTMLElement | null; documentId: string; session: MessagingSession; user: User; onOpenChange?: (open: boolean) => void };

/** A floating conversation does not reserve space in the document grid. */
export const FloatingChat = forwardRef<FloatingChatHandle, Props>(function FloatingChat({ launcherHost, documentId, session, user, onOpenChange }, ref) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  useChatOutboxRunner(user.id, documentId, status.connection === 'online');
  const [open, setOpen] = useState(false);
  const [activePeerId, setActivePeerId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationList | null>(null);
  const [notification, setNotification] = useState<Notification | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const openRef = useRef(false);
  const activeRef = useRef<string | null>(null);
  const notifyOpen = useRef(onOpenChange);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seen = useRef(new Set<string>());
  const compact = useMediaQuery('(max-width: 760px)');
  const popupId = useId();
  useEffect(() => { notifyOpen.current = onOpenChange; }, [onOpenChange]);

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await api<ConversationList>(`/documents/${documentId}/conversations`);
      if (mounted.current && request === generation.current) setConversations(result);
    } catch { /* Keep the last confirmed counts; disconnected chat remains available for drafts. */ }
  }, [documentId]);
  const scheduleRefresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void refresh(); }, 180);
  }, [refresh]);
  const changeOpen = useCallback((value: boolean) => {
    if (openRef.current === value) return;
    openRef.current = value;
    setOpen(value);
    if (value) setNotification(null);
    notifyOpen.current?.(value);
    if (!value) requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
    scheduleRefresh();
  }, [scheduleRefresh]);
  const openConversation = useCallback((peerId?: string | null) => {
    if (peerId !== undefined) { activeRef.current = peerId; setActivePeerId(peerId); }
    setNotification(null);
    changeOpen(true);
  }, [changeOpen]);
  const minimize = useCallback(() => changeOpen(false), [changeOpen]);
  useImperativeHandle(ref, () => ({ openConversation, toggle: () => changeOpen(!openRef.current), minimize }), [openConversation, changeOpen, minimize]);
  useFocusLayer(popup, open && compact, minimize, { priority: 55, returnFocus: launcher });
  useEffect(() => { if (open && !compact) popup.current?.focus({ preventScroll: true }); }, [open, compact]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const offChat = session.subscribeChat(incoming => {
      const message = incoming as Message;
      if (message.documentId !== documentId || (message.recipientId && message.recipientId !== user.id && message.user.id !== user.id)) return;
      scheduleRefresh();
      if (message.user.id === user.id || seen.current.has(message.id)) return;
      seen.current.add(message.id);
      if (seen.current.size > 200) seen.current.delete(seen.current.values().next().value!);
      const peerId = message.recipientId ? message.user.id : null;
      // An incoming message never opens a window or changes the current focus.
      // The visible selected thread owns read receipts and its own new-message hint.
      if (openRef.current && activeRef.current === peerId && document.visibilityState === 'visible') return;
      setNotification({ id: message.id, peerId, senderId: message.user.id, senderName: message.user.name, body: message.body });
      if (previewTimer.current) clearTimeout(previewTimer.current);
      previewTimer.current = setTimeout(() => setNotification(null), 8000);
    });
    const offRead = session.subscribeRead?.(() => scheduleRefresh());
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', visible);
    const poll = setInterval(visible, 15000);
    return () => {
      mounted.current = false; generation.current++;
      offChat(); offRead?.(); document.removeEventListener('visibilitychange', visible); clearInterval(poll);
      if (timer.current) clearTimeout(timer.current);
      if (previewTimer.current) clearTimeout(previewTimer.current);
    };
  }, [documentId, session, user.id, refresh, scheduleRefresh]);
  useEffect(() => { if (status.connection === 'online') void refresh(); }, [status.connection, refresh]);

  const unreadCount = (conversations?.group.unreadCount ?? 0) + (conversations?.direct ?? []).reduce((sum, entry) => sum + entry.unreadCount, 0);
  const unread = [
    ...(conversations?.group.unreadCount ? [{ peerId: null as string | null, id: documentId, name: 'nhóm tài liệu', count: conversations.group.unreadCount, group: true, time: conversations.group.lastMessage?.createdAt ?? '' }] : []),
    ...(conversations?.direct ?? []).filter(entry => entry.unreadCount > 0 && entry.peer).map(entry => ({ peerId: entry.peer!.id as string | null, id: entry.peer!.id, name: entry.peer!.name, count: entry.unreadCount, group: false, time: entry.lastMessage?.createdAt ?? '' })),
  ].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 3);

  return <div className="floating-chat-root">
    {open && compact && <button className="floating-chat-backdrop" tabIndex={-1} aria-label="Đóng nền trò chuyện" onClick={minimize} />}
    {open && <div ref={popup} id={popupId} role="dialog" aria-modal={compact || undefined} aria-label="Bảng trò chuyện" tabIndex={-1} className="floating-chat-window" onKeyDown={event => {
      if (!compact && event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); minimize(); }
    }}>
      <header className="floating-chat-window-heading"><span><MessageCircle size={15} />Trò chuyện tài liệu</span><div><button type="button" aria-label="Thu nhỏ trò chuyện" title="Thu nhỏ" onClick={minimize}><Minus size={18} /></button><button type="button" aria-label="Đóng trò chuyện" title="Đóng" onClick={minimize}><X size={18} /></button></div></header>
      <ChatPanel key={documentId} documentId={documentId} session={session} user={user} initialPeerId={activePeerId} onConversationChange={peerId => { activeRef.current = peerId; setActivePeerId(peerId); scheduleRefresh(); }} />
    </div>}
    {!open && <div className="floating-chat-bubbles">{unread.map(entry => <button type="button" key={entry.id} className="floating-chat-bubble" style={{ backgroundColor: entry.group ? '#e4eee8' : colorFor(entry.id) }} title={`${entry.name} · ${entry.count} tin nhắn chưa đọc`} aria-label={`Mở tin nhắn chưa đọc từ ${entry.name}`} onClick={() => openConversation(entry.peerId)}>{entry.group ? <Users size={23} /> : initials(entry.name)}<b>{entry.count > 99 ? '99+' : entry.count}</b>{!entry.group && <i className={status.members.some(member => member.userId === entry.id && member.isOnline) ? 'online' : ''} />}</button>)}</div>}
    {!open && notification && <div className="floating-chat-preview" role="status"><button type="button" className="floating-chat-preview-open" aria-label={`Đọc tin nhắn từ ${notification.senderName}`} onClick={() => openConversation(notification.peerId)}><strong>{notification.senderName}</strong><small>{notification.peerId ? 'Tin nhắn riêng' : 'Nhóm tài liệu'}</small><span>{notification.body}</span></button><button type="button" className="floating-chat-preview-dismiss" aria-label="Ẩn thông báo tin nhắn" onClick={() => setNotification(null)}><X size={13} /></button></div>}
    {launcherHost?createPortal(<button ref={launcher} type="button" className={`floating-chat-launcher ${open ? 'chat-launcher-open' : ''}`} aria-label="Mở trò chuyện" title={open ? 'Thu nhỏ trò chuyện' : 'Trò chuyện tài liệu'} aria-expanded={open} aria-controls={open ? popupId : undefined} onClick={() => changeOpen(!openRef.current)}><MessageCircle size={16} /><span className="chat-launcher-label">Trò chuyện</span>{unreadCount > 0 && <b className="floating-chat-unread" aria-label={`${unreadCount} tin nhắn chưa đọc`}>{unreadCount > 99 ? '99+' : unreadCount}</b>}</button>,launcherHost):<button ref={launcher} type="button" className={`floating-chat-launcher ${open ? 'chat-launcher-open' : ''}`} aria-label="Mở trò chuyện" title={open ? 'Thu nhỏ trò chuyện' : 'Trò chuyện tài liệu'} aria-expanded={open} aria-controls={open ? popupId : undefined} onClick={() => changeOpen(!openRef.current)}><MessageCircle size={25} />{unreadCount > 0 && <b className="floating-chat-unread" aria-label={`${unreadCount} tin nhắn chưa đọc`}>{unreadCount > 99 ? '99+' : unreadCount}</b>}</button>}
  </div>;
});

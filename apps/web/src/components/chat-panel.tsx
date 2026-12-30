"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, Check, CheckCheck, ChevronDown, LoaderCircle, MessageCircle, RefreshCw, Reply, Search, Send, ShieldCheck, Smile, Users, X } from 'lucide-react';
import { FieldError, textFieldError } from '@/components/field-validation';
import { api, errorMessage, type User } from '@/lib/api';
import { combine, colorFor, day, EMOJIS, initials, keyFor, lastSeen, time, type QuotedMessage, type MessagePage, type ConversationList, type Message, type MessagingSession, type Presence, type Typing } from './messaging-types';
import { useChatOutbox } from '@/lib/chat/outbox';
import { useChatHistory, messagePath } from './chat/use-chat-history';
import { ChatSearch } from './chat/chat-search';
import './messaging.css';
import './chat/chat.css';

type ContextView = { key: string; target: string; page: MessagePage };
function isAtBottom(element: HTMLElement) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 48;
}


function pendingRequest(storage: string, body: string, replyToId?: string): string | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(`${storage}:request`) ?? 'null') as { id?: unknown; body?: unknown; replyToId?: unknown } | null;
    return value?.body === body && value.replyToId === replyToId && typeof value.id === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value.id) ? value.id : null;
  } catch { return null; }
}

function Avatar({ id, name, online, group = false, small = false }: { id: string; name: string; online?: boolean; group?: boolean; small?: boolean }) {
  return <span className={`message-avatar ${group ? 'group-avatar' : ''} ${small ? 'message-avatar-small' : ''}`} style={group ? undefined : { backgroundColor: colorFor(id) }} aria-hidden="true">{group ? <Users size={small ? 17 : 21} /> : initials(name)}{online !== undefined && !group && <i className={online ? 'member-online-dot online' : 'member-online-dot'} />}</span>;
}

export function ChatPanel({ documentId, session, user, initialPeerId = null, onConversationChange }: { documentId: string; session: MessagingSession; user: User; initialPeerId?: string | null; onConversationChange?: (peerId: string | null) => void }) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [activePeerId, setActivePeerId] = useState<string | null>(initialPeerId);
  const [showConversations, setShowConversations] = useState(false);
  const [search, setSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationList | null>(null);
  const [fallbackPresence, setFallbackPresence] = useState<Presence[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [context, setContext] = useState<ContextView | null>(null);
  const [quotes, setQuotes] = useState<Record<string, QuotedMessage | null>>({});
  const jumpGeneration = useRef(0);
  const lastBoundary = useRef('');
  const sendLocks = useRef(new Set<string>());
  const [draftError, setDraftError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingChannels, setSendingChannels] = useState<Record<string, boolean>>({});
  const [olderLoading, setOlderLoading] = useState(false);
  const [error, setError] = useState('');
  const [newMessages, setNewMessages] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [typing, setTyping] = useState<Record<string, Typing>>({});
  const container = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  const nearBottom = useRef(true);
  const activeRef = useRef<string | null>(initialPeerId);
  const readIds = useRef<Record<string, string>>({});
  const conversationGeneration = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTyping = useRef(0);
  const key = keyFor(activePeerId);
  const liveView = useRef(false);
  const followsLive = useCallback(() => liveView.current && nearBottom.current && document.visibilityState === 'visible' && document.hasFocus(), []);
  const history = useChatHistory(documentId, user, activePeerId, session, status.connection, followsLive);
  const markVisible = history.markVisible;
  const { entries, enqueue, retry, discard } = useChatOutbox(user.id, documentId);
  const viewing = context?.key === key ? context : null;
  const messages = viewing?.page.messages ?? history.messages;
  const quote = quotes[key];
  const pending = viewing ? [] : entries.filter(entry => entry.recipientId === activePeerId &&
    !messages.some(message => message.user.id === user.id && message.clientMessageId === entry.clientMessageId));
  const draft = drafts[key] ?? '', sending = sendingChannels[key] ?? false;
  const canSend = status.connection !== 'error' && (status.role !== null || conversations !== null);
  const livePresence = (status as typeof status & { members?: Presence[] }).members;
  const presence = livePresence?.length ? livePresence : fallbackPresence;
  const knownPresence = status.connection === 'online';
  const direct = conversations?.direct ?? [];
  const selectedConversation = activePeerId ? direct.find((entry) => entry.peer?.id === activePeerId) : conversations?.group;
  const selectedPeer = selectedConversation?.peer;
  const title = activePeerId ? selectedPeer?.name ?? 'Trò chuyện riêng' : 'Nhóm tài liệu';
  const selectedPresence = activePeerId ? presence.find((entry) => entry.userId === activePeerId) : undefined;
  const totalUnread = (conversations?.group.unreadCount ?? 0) + direct.reduce((total, entry) => total + entry.unreadCount, 0);
  const typingNames = Object.values(typing).filter((entry) => entry.expiresAt > Date.now() && entry.user.id !== user.id && (activePeerId ? entry.user.id === activePeerId && entry.recipientId === user.id : entry.recipientId === null)).map((entry) => entry.user.name.split(' ').at(-1));
  const directoryError = textFieldError(search, { label: 'Nội dung tìm người', min: 0, max: 335, trim: false });
  const directoryErrorId = `conversation-search-error-${documentId}`;
  const filteredDirect = useMemo(() => direct.filter((entry) => `${entry.peer?.name} ${entry.peer?.email}`.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))), [direct, search]);
  const storageKey = useCallback((peerId: string | null) => `converge:chat-draft:${user.id}:${documentId}:${keyFor(peerId)}`, [user.id, documentId]);

  const refreshConversations = useCallback(async () => {
    const generation = ++conversationGeneration.current;
    try { const result = await api<ConversationList>(`/documents/${documentId}/conversations`); if (mounted.current && generation === conversationGeneration.current) setConversations(result); }
    catch (error) { if (mounted.current && generation === conversationGeneration.current) setError(errorMessage(error)); }
  }, [documentId]);
  const refreshPresence = useCallback(async () => {
    try { const result = await api<{ members: Presence[] }>(`/documents/${documentId}/presence`); if (mounted.current) setFallbackPresence(result.members); }
    catch { /* Disconnected UI labels presence as unknown. */ }
  }, [documentId]);
  const markRead = useCallback(async (peerId: string | null, messageId: string) => {
    const channelKey = keyFor(peerId);
    if (document.visibilityState !== 'visible' || !document.hasFocus() || readIds.current[channelKey] === messageId) return;
    readIds.current[channelKey] = messageId;
    try {
      await api(`/documents/${documentId}/messages/read`, { method: 'POST', body: JSON.stringify({ ...(peerId ? { peerId } : {}), lastMessageId: messageId }) });
      if (mounted.current) void refreshConversations();
    } catch { if (readIds.current[channelKey] === messageId) delete readIds.current[channelKey]; }
  }, [documentId, refreshConversations]);
  const scrollToBottom = useCallback(() => { if (container.current) container.current.scrollTop = container.current.scrollHeight; nearBottom.current = true; setNewMessages(0); }, []);

  useEffect(() => {
    mounted.current = true; void refreshConversations(); void refreshPresence();
    const offChat = session.subscribeChat((incoming) => {
      const message = incoming as Message;
      if (message.documentId !== documentId || (message.recipientId && message.recipientId !== user.id && message.user.id !== user.id)) return;
      const peerId = message.recipientId ? message.user.id === user.id ? message.recipientId : message.user.id : null, channelKey = keyFor(peerId);
      if (keyFor(activeRef.current) === channelKey && !nearBottom.current && message.user.id !== user.id) setNewMessages((count) => count + 1);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => { void refreshConversations(); }, 250);
    });
    const offTyping = session.subscribeTyping?.((entry) => {
      if (entry.user.id === user.id || (entry.recipientId && entry.recipientId !== user.id)) return;
      const typingKey = `${entry.user.id}:${entry.recipientId ?? 'group'}`;
      setTyping((previous) => { const result = { ...previous }; if (entry.isTyping) result[typingKey] = entry; else delete result[typingKey]; return result; });
    });
    const offRead = session.subscribeRead?.(() => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => { void refreshConversations(); }, 180);
    });
    const presenceTimer = setInterval(() => { void refreshPresence(); }, 15000);
    const delivered = () => { void refreshConversations(); };
    window.addEventListener('converge:chat-delivered', delivered);
    return () => {
      mounted.current = false; conversationGeneration.current++; jumpGeneration.current++;
      offChat(); offTyping?.(); offRead?.(); clearInterval(presenceTimer);
      window.removeEventListener('converge:chat-delivered', delivered);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (typingTimer.current) clearTimeout(typingTimer.current);
    };
  }, [documentId, refreshConversations, refreshPresence, session, user.id]);
  useEffect(() => {
    const expiries = Object.values(typing).map(entry => entry.expiresAt);
    if (!expiries.length) return;
    const timer = setTimeout(() => {
      setTyping(previous => Object.fromEntries(Object.entries(previous).filter(([, value]) => value.expiresAt > Date.now())));
    }, Math.max(0, Math.min(...expiries) - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [typing]);
  useEffect(() => {
    activeRef.current = activePeerId; nearBottom.current = true; lastTyping.current = 0;
    jumpGeneration.current++; lastBoundary.current = '';
    if (typingTimer.current) clearTimeout(typingTimer.current);
    setNewMessages(0); setEmojiOpen(false); setSearchOpen(false); setContext(null); setError('');
    const storage = storageKey(activePeerId);
    try {
      const savedDraft = sessionStorage.getItem(storage) ?? '';
      const savedQuote: QuotedMessage | null = JSON.parse(sessionStorage.getItem(`${storage}:quote`) ?? 'null');
      setDrafts(previous => previous[key] === undefined ? { ...previous, [key]: savedDraft } : previous);
      setQuotes(previous => previous[key] === undefined ? { ...previous, [key]: savedQuote } : previous);
    } catch { /* Storage is optional for drafts. */ }
    return () => { session.sendTyping?.(activePeerId, false); };
  }, [activePeerId, key, session, storageKey]);
  useEffect(() => { setActivePeerId(initialPeerId); setShowConversations(false); setSearch(''); }, [initialPeerId]);
  useEffect(() => { if (status.connection === 'online') { void refreshConversations(); void refreshPresence(); } }, [status.connection, refreshConversations, refreshPresence]);
  const canRead = !viewing && !showConversations && !searchOpen && history.ready && !history.syncing && !history.error;
  useLayoutEffect(() => { liveView.current = !viewing && !showConversations && !searchOpen; }, [viewing, showConversations, searchOpen]);
  const readVisibleTail = useCallback(() => {
    const tail = messages.at(-1);
    const element = container.current;
    if (canRead && followsLive() && element && tail && element.scrollHeight - element.scrollTop - element.clientHeight <= 4) {
      markVisible(tail.id);
      void markRead(activePeerId, tail.id);
    }
  }, [canRead, followsLive, messages, markRead, markVisible, activePeerId]);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element || viewing || showConversations || searchOpen || !history.ready || history.syncing) return;
    const unread = history.firstUnread;
    if (unread && lastBoundary.current !== unread) {
      const row = element.querySelector<HTMLElement>('[data-unread-boundary]');
      if (nearBottom.current && row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top;
      lastBoundary.current = unread;
      nearBottom.current = isAtBottom(element);
      if (!nearBottom.current) setNewMessages(messages.slice(messages.findIndex(item => item.id === unread)).filter(item => item.user.id !== user.id).length);
    } else if (nearBottom.current) scrollToBottom();
    readVisibleTail();
  }, [viewing, showConversations, searchOpen, history.firstUnread, history.ready, history.syncing, messages, pending.length, scrollToBottom, readVisibleTail, user.id]);
  useEffect(() => {
    document.addEventListener('visibilitychange', readVisibleTail);
    window.addEventListener('focus', readVisibleTail);
    return () => { document.removeEventListener('visibilitychange', readVisibleTail); window.removeEventListener('focus', readVisibleTail); };
  }, [readVisibleTail]);
  useLayoutEffect(() => {
    const host = container.current;
    if (!host || !viewing) return;
    const row = host.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(viewing.target)}"]`);
    if (!row) return;
    host.scrollTop += row.getBoundingClientRect().top - host.getBoundingClientRect().top - (host.clientHeight - row.offsetHeight) / 2;
    row.focus({ preventScroll: true });
  }, [viewing?.target, viewing?.key, searchOpen]);
  function chooseConversation(peerId: string | null) { setDraftError(''); setActivePeerId(peerId); onConversationChange?.(peerId); setShowConversations(false); setSearch(''); requestAnimationFrame(() => composer.current?.focus()); }
  function changeDraft(value: string) {
    if (draftError) setDraftError(textFieldError(value, { label: 'nội dung tin nhắn', max: 2000 }));
    setDrafts((previous) => ({ ...previous, [key]: value }));
    try { sessionStorage.setItem(storageKey(activePeerId), value); sessionStorage.removeItem(`${storageKey(activePeerId)}:request`); } catch { /* memory draft */ }
    if (status.connection === 'online' && Date.now() - lastTyping.current > 1800) { session.sendTyping?.(activePeerId, Boolean(value.trim())); lastTyping.current = Date.now(); }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => session.sendTyping?.(activePeerId, false), 1800);
  }
  function selectQuote(value: QuotedMessage | null) {
    setQuotes(previous => ({ ...previous, [key]: value }));
    try {
      const storage = storageKey(activePeerId) + ':quote';
      if (value) sessionStorage.setItem(storage, JSON.stringify(value));
      else sessionStorage.removeItem(storage);
    } catch { /* Retain the current in-memory selection. */ }
    composer.current?.focus();
  }
  async function send() {
    const body = draft.trim(), recipientId = activePeerId, storage = storageKey(recipientId);
    if (!canSend || sendLocks.current.has(key)) return;
    const validation = textFieldError(body, { label: 'nội dung tin nhắn', max: 2000 });
    setDraftError(validation);
    if (validation) { composer.current?.focus(); return; }
    sendLocks.current.add(key);
    setSendingChannels(previous => ({ ...previous, [key]: true }));
    setError('');
    try {
      const clientMessageId = pendingRequest(storage, body, quote?.id) ?? crypto.randomUUID();
      try { sessionStorage.setItem(storage + ':request', JSON.stringify({ id: clientMessageId, body, replyToId: quote?.id })); } catch { /* IndexedDB still preserves committed intents. */ }
      await enqueue({ body, recipientId, replyToId: quote?.id, clientMessageId });
      try {
        if (sessionStorage.getItem(storage)?.trim() === body) sessionStorage.removeItem(storage);
        sessionStorage.removeItem(storage + ':request'); sessionStorage.removeItem(storage + ':quote');
      } catch { /* Delivery already persisted independently. */ }
      if (!mounted.current) return;
      setDrafts(previous => previous[key]?.trim() === body ? { ...previous, [key]: '' } : previous);
      setQuotes(previous => ({ ...previous, [key]: null }));
      if (activeRef.current === recipientId) { setContext(null); nearBottom.current = true; composer.current?.focus(); }
      session.sendTyping?.(recipientId, false);
    } catch (err) { if (mounted.current) setError(errorMessage(err)); }
    finally {
      sendLocks.current.delete(key);
      if (mounted.current) setSendingChannels(previous => ({ ...previous, [key]: false }));
    }
  }
  async function jumpTo(target: string) {
    const generation = ++jumpGeneration.current;
    try {
      const page = await api<MessagePage>(messagePath(documentId, activePeerId, { around: target }));
      if (!mounted.current || jumpGeneration.current !== generation) return;
      if (!page.messages.some(row => row.id === target)) throw new Error('Tin nhắn này không còn trong cuộc trò chuyện.');
      setContext({ key, target, page }); setSearchOpen(false); setError('');
    } catch (err) { if (mounted.current && generation === jumpGeneration.current) setError(errorMessage(err)); }
  }
  async function loadPage(direction: 'older' | 'newer') {
    if (olderLoading) return;
    const host = container.current, generation = jumpGeneration.current;
    const first = host?.querySelector<HTMLElement>('[data-message-id]');
    const initialOffset = first?.getBoundingClientRect().top;
    setOlderLoading(true); nearBottom.current = false;
    try {
      if (viewing) {
        const cursor = direction === 'older' ? viewing.page.nextCursor : viewing.page.newerCursor;
        if (!cursor) return;
        const page = await api<MessagePage>(messagePath(documentId, activePeerId, { [direction === 'older' ? 'before' : 'after']: cursor }));
        if (!mounted.current || generation !== jumpGeneration.current) return;
        setContext(previous => !previous || previous.target !== viewing.target ? previous : { ...previous, page: {
          ...previous.page, messages: combine(previous.page.messages, page.messages), [direction === 'older' ? 'nextCursor' : 'newerCursor']: page.nextCursor,
        } });
      } else await history.loadOlder();
      if (direction === 'older' && first && initialOffset != null) requestAnimationFrame(() => {
        if (host && first.isConnected) host.scrollTop += first.getBoundingClientRect().top - initialOffset;
      });
    } catch (err) { if (mounted.current && generation === jumpGeneration.current) setError(errorMessage(err)); }
    finally { if (mounted.current) setOlderLoading(false); }
  }
  function returnToLatest() {
    ++jumpGeneration.current; setContext(null); nearBottom.current = true;
    lastBoundary.current = history.firstUnread ?? '';
    requestAnimationFrame(scrollToBottom);
  }
  function insertEmoji(value: string) {
    if (sending) return;
    const start = composer.current?.selectionStart ?? draft.length, end = composer.current?.selectionEnd ?? draft.length;

    changeDraft(draft.slice(0, start) + value + draft.slice(end)); setEmojiOpen(false);
    requestAnimationFrame(() => { composer.current?.focus(); composer.current?.setSelectionRange(start + value.length, start + value.length); });
  }
  const lastOutgoing = [...messages].reverse().find((message) => message.user.id === user.id)?.id;
  const peerReadIndex = selectedConversation?.peerLastReadMessageId ? messages.findIndex((message) => message.id === selectedConversation.peerLastReadMessageId) : -1;
  const description = !knownPresence ? 'Trạng thái hoạt động chưa xác định' : activePeerId ? selectedPresence?.isOnline ? 'Đang hoạt động' : `Ngoại tuyến · ${lastSeen(selectedPresence?.lastSeenAt)}` : `${presence.filter((member) => member.isOnline).length} người đang hoạt động · Mọi nhánh`;

  return <section className="chat-panel messaging-app" aria-label="Trò chuyện tài liệu" onKeyDown={(event) => { if (event.key === "Escape" && emojiOpen) { event.preventDefault(); event.stopPropagation(); setEmojiOpen(false); } }}>
    <header className="messenger-header"><button className="conversation-switch" aria-label="Danh sách cuộc trò chuyện" aria-expanded={showConversations} onClick={() => setShowConversations((value) => !value)}><Avatar id={activePeerId ?? documentId} name={title} group={!activePeerId} online={activePeerId && knownPresence ? Boolean(selectedPresence?.isOnline) : undefined} /><span><strong>{showConversations ? 'Tin nhắn' : title}</strong><small className={knownPresence && selectedPresence?.isOnline ? 'is-online' : ''}>{showConversations ? 'Kết nối cùng người cộng tác' : description}</small></span>{showConversations ? <X size={18} /> : <ChevronDown size={17} />}{totalUnread > 0 && <b className="message-unread-total">{totalUnread > 99 ? '99+' : totalUnread}</b>}</button>{!showConversations && <button type="button" className="chat-search-toggle" aria-label="Tìm trong cuộc trò chuyện" aria-expanded={searchOpen} onClick={() => setSearchOpen(value => !value)}><Search size={17} /></button>}</header>
    {showConversations ? <div className="conversation-directory"><div className="conversation-search"><Search size={16} /><input aria-label="Tìm người trong tài liệu" aria-invalid={Boolean(directoryError)} aria-describedby={directoryError ? directoryErrorId : undefined} placeholder="Tìm người trong tài liệu…" value={search} onChange={(event) => setSearch(event.target.value)} /></div><FieldError id={directoryErrorId} message={directoryError} /><div className="conversation-section-label">CUỘC TRÒ CHUYỆN</div><button className={`conversation-row ${activePeerId === null ? 'selected-conversation' : ''}`} aria-label="Mở nhóm tài liệu" onClick={() => chooseConversation(null)}><Avatar id={documentId} name="Nhóm tài liệu" group /><span className="conversation-copy"><strong>Nhóm tài liệu</strong><small>{conversations?.group.lastMessage?.body ?? 'Cùng thảo luận và thống nhất ý tưởng'}</small></span>{Boolean(conversations?.group.unreadCount) && <b className="conversation-unread">{conversations?.group.unreadCount}</b>}</button><div className="conversation-section-label members-section-label">NGƯỜI ĐƯỢC CHIA SẺ <span>{direct.length}</span></div>{filteredDirect.length ? filteredDirect.map((entry) => {
      const peer = entry.peer!, activity = presence.find((member) => member.userId === peer.id);
      return <button className={`conversation-row ${activePeerId === peer.id ? 'selected-conversation' : ''}`} key={peer.id} aria-label={`Chat riêng với ${peer.name}`} onClick={() => chooseConversation(peer.id)}><Avatar id={peer.id} name={peer.name} online={knownPresence ? Boolean(activity?.isOnline) : undefined} /><span className="conversation-copy"><strong>{peer.name}</strong><small className={knownPresence && activity?.isOnline && !entry.lastMessage ? 'is-online' : ''}>{entry.lastMessage ? `${entry.lastMessage.user.id === user.id ? 'Bạn: ' : ''}${entry.lastMessage.body}` : !knownPresence ? 'Chưa xác định trạng thái' : activity?.isOnline ? 'Đang hoạt động' : lastSeen(activity?.lastSeenAt)}</small></span>{entry.unreadCount > 0 && <b className="conversation-unread">{entry.unreadCount > 99 ? '99+' : entry.unreadCount}</b>}</button>;
    }) : <div className="conversation-empty"><MessageCircle size={25} /><p>{search ? 'Không tìm thấy người phù hợp.' : 'Chia sẻ tài liệu để bắt đầu trò chuyện riêng.'}</p></div>}<p className="conversation-privacy"><ShieldCheck size={14} />Tin riêng chỉ hiển thị với hai người tham gia.</p></div> : <>
      {searchOpen ? <ChatSearch key={key} documentId={documentId} peer={activePeerId}
        people={[user, ...direct.flatMap(entry => entry.peer && (!activePeerId || entry.peer.id === activePeerId) ? [entry.peer] : [])]}
        jump={id => void jumpTo(id)} close={() => { ++jumpGeneration.current; setSearchOpen(false); }} /> : <>
      <div className="messenger-channel-note">{activePeerId ? <><ShieldCheck size={12} />Cuộc trò chuyện riêng trong tài liệu này</> : <><Users size={13} />Mọi thành viên đều có thể tham gia</>}</div>
      {viewing && <button type="button" className="chat-return" onClick={returnToLatest}><ArrowDown size={14} />Về tin mới nhất</button>}
      <div className="chat-thread messenger-thread" role="log" aria-label="Lịch sử trò chuyện" aria-live="polite" aria-relevant="additions" ref={container} onScroll={(event) => { const element = event.currentTarget; nearBottom.current = isAtBottom(element); if (nearBottom.current) { setNewMessages(0); readVisibleTail(); } }}>
        {(viewing ? viewing.page.nextCursor : history.older) && <button className="chat-load-older" disabled={olderLoading} onClick={() => void loadPage('older')}>{olderLoading && <LoaderCircle size={13} className="spin" />}Tin nhắn cũ hơn</button>}
        {!history.ready && history.syncing && !viewing && !pending.length ? <div className="messenger-empty"><LoaderCircle size={24} className="spin" /><p>Đang tải cuộc trò chuyện…</p></div> : !messages.length && !pending.length ? <div className="messenger-empty"><Avatar id={activePeerId ?? documentId} name={title} group={!activePeerId} /><h3>{activePeerId ? `Bắt đầu với ${selectedPeer?.name.split(' ').at(-1) ?? 'người cộng tác'}` : 'Cùng nhau, ý tưởng đi xa hơn.'}</h3><p>{activePeerId ? 'Trao đổi riêng về những ý tưởng và thay đổi trong tài liệu.' : 'Chào mọi người, chia sẻ một ý tưởng hoặc thống nhất bước tiếp theo.'}</p></div> : messages.map((message, index) => {
          const previous = messages[index - 1], own = message.user.id === user.id, newDay = !previous || day(previous.createdAt) !== day(message.createdAt);
          const grouped = previous && !newDay && previous.user.id === message.user.id && new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() < 180000;
          const seen = activePeerId && own && peerReadIndex >= index;
          return <div className="message-entry" key={message.id}>{!viewing && message.id === history.firstUnread && <div className="chat-unread-divider" data-unread-boundary="">Tin chưa đọc</div>}{newDay && <div className="message-day"><span>{day(message.createdAt)}</span></div>}<article className={`chat-message messenger-message ${own ? 'own-message' : ''} ${grouped ? 'grouped-message' : ''}`} data-message-id={message.id} tabIndex={-1} data-highlighted={viewing?.target === message.id || undefined}>{!own && !grouped && <Avatar id={message.user.id} name={message.user.name} small />}<div className="message-content">{!own && !grouped && !activePeerId && <strong className="message-author">{message.user.name}</strong>}{message.replyTo && <button type="button" aria-label="Đến tin nhắn gốc" className="chat-quote-preview" onClick={() => void jumpTo(message.replyTo!.id)}><strong>{message.replyTo.user.name}</strong><span>{message.replyTo.body}</span></button>}<p title={`${message.user.name} · ${time(message.createdAt)}`}>{message.body}</p><div className="message-footer"><button type="button" className="chat-reply" disabled={sending} aria-label="Trả lời" onClick={() => selectQuote({ id: message.id, user: message.user, body: message.body.slice(0, 180) })}><Reply size={13} /></button><time dateTime={message.createdAt}>{time(message.createdAt)}</time>{own && message.id === lastOutgoing && <span className={seen ? 'message-read' : ''}>{seen ? <CheckCheck size={12} /> : <Check size={12} />}{seen ? 'Đã xem' : 'Đã gửi'}</span>}</div></div></article></div>;
        })}
        {viewing?.page.newerCursor && <button type="button" className="chat-load-older" disabled={olderLoading} onClick={() => void loadPage('newer')}>Tin nhắn mới hơn</button>}
        {pending.map(entry => <article className="chat-message messenger-message own-message pending-message" data-pending-id={entry.clientMessageId} key={entry.clientMessageId}>
          <div className="message-content">{entry.replyToId && <small>Đang trả lời tin nhắn</small>}<p>{entry.body}</p>
            <div className="message-footer"><span>{entry.status === 'failed' ? 'Gửi thất bại' : entry.status === 'sending' ? 'Đang gửi' : 'Đang chờ gửi'}</span>
              {entry.status === 'failed' && <button type="button" onClick={() => void retry(entry.clientMessageId).catch(err => setError(errorMessage(err)))}>Thử lại</button>}
              {(entry.status === 'failed' || (entry.status === 'queued' && entry.attempts === 0)) && <button type="button" onClick={() => void discard(entry.clientMessageId).catch(err => setError(errorMessage(err)))}>Hủy gửi</button>}
            </div>{entry.error && <small>{entry.error}</small>}
          </div>
        </article>)}
      </div>
      {!viewing && newMessages > 0 && <button className="chat-new-messages" onClick={() => { scrollToBottom(); readVisibleTail(); }}><ArrowDown size={13} />{newMessages} tin nhắn mới</button>}
      <div className="typing-status" aria-live="polite">{typingNames.length > 0 && <><span className="typing-dots"><i /><i /><i /></span><span>{typingNames.slice(0, 2).join(', ')}{typingNames.length > 2 ? ' và người khác' : ''} đang nhập…</span></>}</div>
      {quote && <div className="chat-quote-draft"><Reply size={15} /><div><strong>Trả lời {quote.user.name}</strong><span>{quote.body}</span></div><button type="button" aria-label="Hủy trả lời" disabled={sending} onClick={() => selectQuote(null)}><X size={15} /></button></div>}
      {(error || history.error) && <div className="chat-error" role="alert"><span>{error || history.error}</span><button aria-label="Tải lại trò chuyện" onClick={() => { setError(''); history.reload(); void refreshConversations(); }}><RefreshCw size={14} /></button></div>}
      <form noValidate className="chat-composer messenger-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>{emojiOpen && <div className="emoji-picker" role="group" aria-label="Chọn biểu tượng cảm xúc">{EMOJIS.map((emoji) => <button type="button" key={emoji} aria-label={`Chèn ${emoji}`} onClick={() => insertEmoji(emoji)}>{emoji}</button>)}</div>}<label className="sr-only" htmlFor={`chat-draft-${documentId}`}>Tin nhắn</label><textarea id={`chat-draft-${documentId}`} ref={composer} name="body" aria-invalid={draftError ? true : undefined} aria-describedby={draftError ? `chat-body-error-${documentId}` : undefined} value={draft} disabled={sending} onChange={(event) => changeDraft(event.target.value)} rows={2} placeholder={canSend ? activePeerId ? `Nhắn riêng cho ${selectedPeer?.name.split(' ').at(-1) ?? 'người cộng tác'}…` : 'Nhắn vào nhóm tài liệu…' : 'Soạn nháp, gửi khi có kết nối…'} onBlur={() => session.sendTyping?.(activePeerId, false)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} /><FieldError id={`chat-body-error-${documentId}`} message={draftError} /><div className="chat-composer-footer"><button className="emoji-toggle" type="button" aria-label="Chọn emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen((value) => !value)}><Smile size={20} /></button><small>{canSend ? draft.length ? `${draft.length}/2000` : 'Enter gửi · Shift+Enter xuống dòng' : 'Đang xác nhận quyền trò chuyện'}</small><button className="chat-send" type="submit" aria-label="Gửi tin nhắn" disabled={!canSend || sending}>{sending ? <LoaderCircle size={18} className="spin" /> : <Send size={18} />}</button></div></form>
      </>}
      {searchOpen && error && <div className="chat-error" role="alert">{error}</div>}
    </>}
  </section>;
}

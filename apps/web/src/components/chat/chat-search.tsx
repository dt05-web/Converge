"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Search, X } from 'lucide-react';
import { FieldError, textFieldError } from '@/components/field-validation';
import { ApiError, api, errorMessage } from '@/lib/api';
import { day, time, type Message, type MessagePage } from '../messaging-types';
import { messagePath } from './use-chat-history';

type Person = { id: string; name: string };

export function ChatSearch({ documentId, peer, people, jump, close }: {
  documentId: string; peer: string | null; people: Person[]; jump: (id: string) => void; close: () => void;
}) {
  const [query, setQuery] = useState('');
  const [senderId, setSender] = useState('');
  const [rows, setRows] = useState<Message[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [queryError, setQueryError] = useState('');
  const [senderError, setSenderError] = useState('');
  const fieldId = useId();
  const queryInput = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function reset() {
    pending.current?.abort(); setQueryError(''); setSenderError(''); setDone(false); setRows([]); setNext(null); setError(''); setBusy(false);
  }
  async function search(event?: FormEvent, before?: string) {
    event?.preventDefault();
    const invalid = textFieldError(query, { label: 'Nội dung cần tìm', min: 0, max: 200 }) ||
      (!query.trim() && !senderId ? 'Vui lòng nhập nội dung cần tìm hoặc chọn người gửi.' : '');
    const invalidSender = senderId && !people.some(person => person.id === senderId) ? 'Chọn một người gửi trong danh sách.' : '';
    setQueryError(invalid);
    setSenderError(invalidSender);
    if (invalid) { queryInput.current?.focus(); return; }
    if (invalidSender) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    if (!before) { setRows([]); setNext(null); setDone(false); }
    try {
      const options = { ...(query.trim() ? { q: query.trim() } : {}), ...(senderId ? { senderId } : {}), ...(before ? { before } : {}) };
      const result = await api<MessagePage>(messagePath(documentId, peer, { ...options, limit: '25' }), { signal: controller.signal });
      if (controller.signal.aborted) return;
      setRows(previous => [...(before ? previous : []), ...result.messages.slice().reverse()]);
      setNext(result.nextCursor); setDone(true);
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err instanceof ApiError && (err.fieldErrors.q || err.fieldErrors.senderId)) {
          setQueryError(err.fieldErrors.q ?? ''); setSenderError(err.fieldErrors.senderId ?? '');
        } else setError(errorMessage(err));
      }
    }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <section className="chat-search-panel" aria-label="Tìm trong cuộc trò chuyện">
    <form noValidate onSubmit={search}>
      <div className="chat-search-field"><Search size={16} /><input name="q" ref={queryInput} aria-invalid={queryError ? true : undefined} aria-describedby={queryError ? `${fieldId}-q` : undefined} aria-label="Nội dung cần tìm" placeholder="Tìm nội dung tin nhắn…" autoFocus value={query} onChange={event => {reset(); setQuery(event.target.value);}} />
        <button type="button" aria-label="Đóng tìm kiếm" onClick={close}><X size={16} /></button></div>
      <FieldError id={`${fieldId}-q`} message={queryError} />
      <div className="chat-search-filters"><select name="senderId" aria-invalid={senderError ? true : undefined} aria-describedby={senderError ? `${fieldId}-sender` : undefined} aria-label="Người gửi" value={senderId} onChange={event => {reset(); setSender(event.target.value);}}>
        <option value="">Mọi người gửi</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
        <button className="text-button" disabled={busy}>Tìm tin nhắn</button></div>
      <FieldError id={`${fieldId}-sender`} message={senderError} />
    </form>
    {error && <p role="alert">{error}</p>}
    {busy && <span role="status">Đang tìm…</span>}
    {done && !rows.length && <p role="status">Không tìm thấy tin nhắn phù hợp.</p>}
    <div className="chat-search-results">{rows.map(message => <button type="button" key={message.id} onClick={() => jump(message.id)}>
      <strong>{message.user.name}</strong><time>{day(message.createdAt)} · {time(message.createdAt)}</time><span>{message.body}</span></button>)}
      {next && <button type="button" className="text-button" disabled={busy} onClick={() => void search(undefined, next)}>Thêm kết quả</button>}
    </div>
  </section>;
}

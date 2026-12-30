"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import './recovery-review.css';

type Notification = {
  id: string;
  documentId: string;
  title: string;
  branchId: string;
  branchName: string;
  resolved: boolean;
};

export function RecoveryNotifications({ documentId, branchId }: { documentId?: string; branchId?: string }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let loading = false;
    const poll = async () => {
      if (loading || !navigator.onLine || document.hidden) return;
      loading = true;
      try {
        const path = '/recovery-notifications' + (documentId ? '?documentId=' + encodeURIComponent(documentId) : '');
        const result = await api<{ notifications: Notification[] }>(path);
        if (active) setNotifications(result.notifications);
      } catch {
        // Keep the last known alerts until the next successful refresh.
      } finally { loading = false; }
    };
    void poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    window.addEventListener('online', poll);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', poll);
      window.removeEventListener('online', poll);
    };
  }, [documentId]);

  async function acknowledge(note: Notification) {
    try {
      await api(`/documents/${note.documentId}/branches/${note.branchId}/recoveries/${encodeURIComponent(note.id)}/read`, { method: 'POST', body: '{}' });
      setNotifications(previous => previous.filter(item => item.id !== note.id));
      setError('');
    } catch (failure) { setError(errorMessage(failure)); }
  }

  return <>
    {notifications.filter(note => note.resolved || note.branchId !== branchId).map(note =>
      <div className="recovery-warning" role="status" key={note.id}>
        <AlertTriangle size={17} aria-hidden="true" />
        <span><strong>{note.title} · {note.branchName}</strong>
          {note.resolved ? 'Xung đột đồng bộ đã được rà soát.' : 'Có xung đột đồng bộ cần rà soát.'}
        </span>
        {note.resolved ? <button className="button small" onClick={() => void acknowledge(note)}>Đã đọc</button>
          : <Link className="button small" href={`/documents/${note.documentId}?branch=${note.branchId}&review=1`}>Rà soát thay đổi</Link>}
      </div>
    )}
    {error && <p role="alert">{error}</p>}
  </>;
}

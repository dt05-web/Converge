"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { Editor } from '@tiptap/react';
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import type { CollaborationSession } from '@converge/collaboration';
import type { Member, User } from '@/lib/api';
import { MessageSquare } from 'lucide-react';
import { createLatestPointerSender } from '@/lib/latest-pointer';

const COLORS = ['#217368', '#b45e3c', '#655495', '#3c739d', '#9a7139', '#bd4672'];
export function collaboratorColor(id: string) { return COLORS[Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % COLORS.length]; }
function lastSeen(value: string | null | undefined) {
  if (!value) return 'Chưa hoạt động';
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  if (elapsed < 60000) return 'Vừa hoạt động';
  if (elapsed < 3600000) return `Hoạt động ${Math.floor(elapsed / 60000)} phút trước`;
  return `Hoạt động ${new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(value))}`;
}

export function Participants({ session, user, members, onMessage }: { session: CollaborationSession; user: User; members: Member[]; onMessage?: (userId: string) => void }) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [, refresh] = useState(0);
  useEffect(() => { const timer = setInterval(() => refresh(value => value + 1), 60000); return () => clearInterval(timer); }, []);
  const known = status.connection === 'online';
  const entries = members.map(member => ({ member, presence: status.members.find(entry => entry.userId === member.userId) }));
  entries.sort((a, b) => Number(b.presence?.isOnline) - Number(a.presence?.isOnline) || a.member.name.localeCompare(b.member.name, 'vi'));
  const online = entries.filter(entry => entry.presence?.isOnline).length;
  return <section className="inspector-section" aria-label="Trạng thái thành viên"><div className="inspector-section-title"><h4>Thành viên tài liệu</h4><span>{known ? `${online} online` : 'Chưa cập nhật'}</span></div>{entries.map(({ member, presence }) => <div className="participant" data-member-id={member.userId} key={member.userId}><span className="avatar small-avatar" style={{ backgroundColor: collaboratorColor(member.userId) }}>{member.name.charAt(0).toUpperCase()}</span><div><strong>{member.name}{member.userId === user.id && <small> (bạn)</small>}</strong><span className="member-last-seen">{!known ? 'Chưa xác định kết nối' : presence?.isOnline ? 'Đang online' : lastSeen(presence?.lastSeenAt)}</span><span>{member.role === 'viewer' ? 'Chỉ xem · có thể chat' : member.role === 'commenter' ? 'Được bình luận' : 'Có thể chỉnh sửa'}</span></div>{onMessage && member.userId !== user.id && <button type="button" className="participant-chat" aria-label={`Chat riêng với ${member.name}`} title={`Chat riêng với ${member.name}`} onClick={() => onMessage(member.userId)}><MessageSquare size={15} /></button>}<i title={!known ? 'Chưa xác định' : presence?.isOnline ? 'Online' : 'Offline'} aria-label={!known ? 'Chưa xác định' : presence?.isOnline ? 'Online' : 'Offline'} className={`member-status-dot ${known && presence?.isOnline ? 'online' : ''}`} /></div>)}{!entries.length && <p className="member-unknown">Đang tải danh sách thành viên…</p>}<p className="member-unknown">Con trỏ và vùng chọn hiển thị khi cùng mở một nhánh.</p></section>;
}

type RenderedPointer = { element: HTMLDivElement; label: HTMLSpanElement; icon: SVGSVGElement; x: number; y: number; targetX: number; targetY: number };
type Point = { x: number; y: number };

export function RemotePointers({ editor, session, host }: { editor: Editor | null; session: CollaborationSession; host: RefObject<HTMLDivElement | null> }) {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paper = host.current, container = layer.current;
    if (!editor || !paper || !container) return;
    let measureFrame = 0, paintFrame = 0, lastPaint = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const received = new Map<number, number>();
    const rendered = new Map<number, RenderedPointer>();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function createPointer(id: number, x: number, y: number): RenderedPointer {
      const element = document.createElement('div');
      element.className = 'remote-pointer'; element.dataset.remotePointer = String(id);
      // React owns the layer, while animation frames own these ephemeral nodes.
      // Avoid a full editor-tree render and chained CSS transition per packet.
      element.style.transition = 'none'; element.style.willChange = 'transform';
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('width', '17'); icon.setAttribute('height', '22'); icon.setAttribute('viewBox', '0 0 17 22');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M1 1v17l4.5-4 3 6 3-1.5-3-6.2L15 12 1 1Z'); path.setAttribute('stroke', 'white'); path.setAttribute('stroke-width', '1.3');
      icon.append(path);
      const label = document.createElement('span'); element.append(icon, label);
      element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      container!.append(element);
      return { element, icon, label, x, y, targetX: x, targetY: y };
    }
    function paint(now: number) {
      paintFrame = 0;
      const alpha = reducedMotion.matches ? 1 : 1 - Math.exp(-Math.min(50, now - (lastPaint || now - 16)) / 14);
      lastPaint = now;
      let moving = false;
      for (const pointer of rendered.values()) {
        const dx = pointer.targetX - pointer.x, dy = pointer.targetY - pointer.y;
        if (Math.abs(dx) + Math.abs(dy) < .2 || Math.hypot(dx, dy) > 250) { pointer.x = pointer.targetX; pointer.y = pointer.targetY; }
        else { pointer.x += dx * alpha; pointer.y += dy * alpha; moving = true; }
        pointer.element.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;
      }
      if (moving) paintFrame = requestAnimationFrame(paint);
    }
    function schedulePaint() { if (!paintFrame) { lastPaint = 0; paintFrame = requestAnimationFrame(paint); } }
    function measure() {
      measureFrame = 0;
      if (!editor || editor.isDestroyed || !paper) return;
      const sync = ySyncPluginKey.getState(editor.state);
      if (!sync?.binding) return;
      const bounds = paper.getBoundingClientRect();
      const scaleX = bounds.width / paper.offsetWidth || 1, scaleY = bounds.height / paper.offsetHeight || 1;
      const present = new Set<number>();
      for (const [id, state] of session.awareness.getStates()) {
        if (id === session.doc.clientID || !state.pointer || Date.now() - (received.get(id) ?? 0) > 12000) continue;
        try {
          const position = relativePositionToAbsolutePosition(session.doc, sync.type, Y.createRelativePositionFromJSON(state.pointer.relative), sync.binding.mapping);
          if (position == null || position < 0 || position > editor.state.doc.content.size) continue;
          const coordinates = editor.view.coordsAtPos(position);
          const dx = Number(state.pointer.dx), dy = Number(state.pointer.dy);
          if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
          const x = Math.max(0, Math.min(paper.offsetWidth, (coordinates.left - bounds.left) / scaleX + dx));
          const y = Math.max(0, Math.min(paper.offsetHeight, (coordinates.top - bounds.top) / scaleY + dy));
          const userId = String(state.user?.id ?? ''), name = String(state.user?.name ?? 'Người cộng tác').slice(0, 80);
          const color = /^#[\da-f]{6}$/i.test(state.user?.color ?? '') ? state.user.color : collaboratorColor(userId);
          const pointer = rendered.get(id) ?? createPointer(id, x, y);
          pointer.targetX = x; pointer.targetY = y;
          if (pointer.label.textContent !== name) pointer.label.textContent = name;
          pointer.icon.setAttribute('fill', color); pointer.label.style.backgroundColor = color;
          rendered.set(id, pointer); present.add(id);
        } catch { /* Cosmetic remote data never mutates the document. */ }
      }
      for (const [id, pointer] of rendered) if (!present.has(id)) { pointer.element.remove(); rendered.delete(id); }
      schedulePaint();
    }
    function schedule() { if (!measureFrame) measureFrame = requestAnimationFrame(measure); }
    function awarenessChanged({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) {
      for (const id of [...added, ...updated]) if (id !== session.doc.clientID) received.set(id, Date.now());
      for (const id of removed) received.delete(id);
      schedule();
    }
    const sender = createLatestPointerSender<Point>(point => {
      if (!editor || editor.isDestroyed || !paper) return;
      const sync = ySyncPluginKey.getState(editor.state);
      if (!sync?.binding) return;
      try {
        const content = editor.view.dom.getBoundingClientRect();
        // Padding/blank paper still follows a nearby text anchor instead of
        // freezing at the last character or clamping to a tiny offset range.
        const anchorPoint = editor.view.posAtCoords({ left: Math.max(content.left + 1, Math.min(content.right - 1, point.x)), top: Math.max(content.top + 1, Math.min(content.bottom - 1, point.y)) });
        if (!anchorPoint) return;
        const coordinates = editor.view.coordsAtPos(anchorPoint.pos), bounds = paper.getBoundingClientRect();
        const scaleX = bounds.width / paper.offsetWidth || 1, scaleY = bounds.height / paper.offsetHeight || 1;
        const relative = absolutePositionToRelativePosition(anchorPoint.pos, sync.type, sync.binding.mapping);
        session.awareness.setLocalStateField('pointer', { relative: Y.relativePositionToJSON(relative), dx: (point.x - coordinates.left) / scaleX, dy: (point.y - coordinates.top) / scaleY });
      } catch { /* A replaced text node can invalidate a temporary anchor. */ }
    });
    function clearPointer() {
      clearTimeout(idle); sender.cancel();
      if (session.awareness.getLocalState()?.pointer) session.awareness.setLocalStateField('pointer', null);
    }
    function move(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      const latest = event.getCoalescedEvents?.().at(-1) ?? event;
      sender.push({ x: latest.clientX, y: latest.clientY });
      clearTimeout(idle); idle = setTimeout(clearPointer, 10000);
    }
    function visibility() { if (document.visibilityState === 'hidden') clearPointer(); else schedule(); }
    for (const id of session.awareness.getStates().keys()) received.set(id, Date.now());
    const observer = new ResizeObserver(schedule); observer.observe(paper); observer.observe(editor.view.dom);
    const zoomObserver = new MutationObserver(schedule);
    if (paper.parentElement) zoomObserver.observe(paper.parentElement, { attributes: true, attributeFilter: ['style'] });
    paper.addEventListener('pointermove', move); paper.addEventListener('pointerleave', clearPointer); paper.addEventListener('pointercancel', clearPointer);
    window.addEventListener('scroll', schedule, true); window.addEventListener('resize', schedule); window.addEventListener('blur', clearPointer);
    document.addEventListener('visibilitychange', visibility); reducedMotion.addEventListener('change', schedule);
    session.awareness.on('change', awarenessChanged); editor.on('transaction', schedule);
    const cleanup = setInterval(schedule, 1000); schedule();
    return () => {
      clearInterval(cleanup); clearTimeout(idle); sender.cancel(); cancelAnimationFrame(measureFrame); cancelAnimationFrame(paintFrame); observer.disconnect(); zoomObserver.disconnect();
      paper.removeEventListener('pointermove', move); paper.removeEventListener('pointerleave', clearPointer); paper.removeEventListener('pointercancel', clearPointer);
      window.removeEventListener('scroll', schedule, true); window.removeEventListener('resize', schedule); window.removeEventListener('blur', clearPointer);
      document.removeEventListener('visibilitychange', visibility); reducedMotion.removeEventListener('change', schedule);
      session.awareness.off('change', awarenessChanged); editor.off('transaction', schedule);
      clearPointer(); container.replaceChildren(); rendered.clear();
    };
  }, [editor, host, session]);
  return <div ref={layer} className="remote-pointer-layer" aria-hidden="true" />;
}

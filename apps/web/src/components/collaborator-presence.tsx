"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CollaborationSession, MemberPresence } from '@converge/collaboration';
import { Eye, Mail, MessageCircle, MessagesSquare, Pencil, Share2, ShieldCheck, X } from 'lucide-react';
import type { Member, User } from '@/lib/api';
import { useFocusLayer } from '@/lib/use-focus-layer';
import { useMediaQuery } from '@/lib/use-media-query';
import { collaboratorColor } from './collaborators';
import './collaborator-presence.css';

type Entry = { member: Member; presence?: MemberPresence };
type Props = {
  session: CollaborationSession;
  branchId: string;
  user: User;
  members: Member[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMessage: (peerId: string | null) => void;
  onShare: () => void;
  onFollow?: (userId:string)=>void;
};

function initials(name: string) { return name.trim().split(/\s+/).slice(-2).map(part => part.charAt(0)).join('').toUpperCase() || '?'; }
function lastSeen(value: string | null | undefined) {
  if (!value) return 'Chưa hoạt động';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Chưa cập nhật hoạt động';
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60000) return 'Vừa hoạt động';
  if (elapsed < 3600000) return `Hoạt động ${Math.floor(elapsed / 60000)} phút trước`;
  if (elapsed < 86400000) return `Hoạt động ${Math.floor(elapsed / 3600000)} giờ trước`;
  return `Hoạt động ${new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(timestamp))}`;
}
function roleLabel(role: Member['role']) { return role === 'owner' ? 'Chủ sở hữu' : role === 'viewer' ? 'Chỉ xem · có thể chat' : role==='commenter'?'Được bình luận':'Có quyền chỉnh sửa'; }
function connectionText(known: boolean, presence?: MemberPresence) { return !known || !presence ? 'Chưa xác định' : presence.isOnline ? 'Online' : 'Offline'; }

function PresenceAvatar({ entry, known, extra = false }: { entry: Entry; known: boolean; extra?: boolean }) {
  const activity = connectionText(known, entry.presence);
  return <span className={`presence-avatar ${extra ? 'presence-avatar-extra' : ''}`} style={{ backgroundColor: collaboratorColor(entry.member.userId) }} data-presence-avatar={entry.member.userId} aria-hidden="true">
    {initials(entry.member.name)}<i className={`member-status-dot ${known && entry.presence?.isOnline ? 'online' : ''}`} aria-label={activity} />
  </span>;
}

/** Membership and activity come from authenticated HTTP/server presence data;
 * cursor awareness is deliberately not used as proof of identity or online. */
export function CollaboratorPresence({ session, branchId, user, members, open, onOpenChange, onMessage, onShare, onFollow }: Props) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const mobile = useMediaQuery('(max-width: 760px)');
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const restoreTriggerFocus = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [, refreshTime] = useState(0);
  useLayoutEffect(() => { onOpenChangeRef.current = onOpenChange; }, [onOpenChange]);
  const dismiss = useCallback(() => onOpenChangeRef.current(false), []);
  const close = useCallback(() => { restoreTriggerFocus.current = true; dismiss(); }, [dismiss]);
  const known = status.connection === 'online' && status.members.length > 0;
  const entries = useMemo(() => {
    const unique = new Map(members.map(member => [member.userId, member]));
    if (!unique.has(user.id)) unique.set(user.id, { id: user.id, userId: user.id, name: user.name, email: user.email, role: status.role ?? 'viewer' });
    const rank = (entry: Entry) => entry.member.userId === user.id ? 0 : known && entry.presence?.isOnline ? entry.presence.activeBranches.includes(branchId) ? 1 : 2 : 3;
    return [...unique.values()].map(member => ({ member, presence: status.members.find(item => item.userId === member.userId) })).sort((a, b) => rank(a) - rank(b) || a.member.name.localeCompare(b.member.name, 'vi'));
  }, [members, user.id, user.name, user.email, status.members, status.role, known, branchId]);
  const online = known ? entries.filter(entry => entry.presence?.isOnline).length : 0;
  const onlineText = known ? `${online} trực tuyến` : 'Chưa cập nhật';
  const desktopMore = Math.max(0, entries.length - 3), mobileMore = Math.max(0, entries.length - 1);

  useEffect(() => { if (!open) return; const timer = setInterval(() => refreshTime(value => value + 1), 60000); return () => clearInterval(timer); }, [open]);
  useEffect(() => { if (!open) setDetailId(null); }, [open]);
  useEffect(() => { if (detailId && !entries.some(entry => entry.member.userId === detailId)) setDetailId(null); }, [entries, detailId]);

  useLayoutEffect(() => {
    const content = panel.current, button = trigger.current;
    if (!open || !content || !button) return;
    restoreTriggerFocus.current = false;
    content.showPopover();
    let frame = 0;
    const position = () => {
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0, viewportTop = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      const edge = 8, left = viewportLeft + edge, top = viewportTop + edge;
      const right = viewportLeft + width - edge, bottom = viewportTop + height - edge;
      content.style.width = `${Math.max(0, mobile ? width - edge * 2 : Math.min(312, width - edge * 2))}px`;
      content.style.maxWidth = `${Math.max(0, width - edge * 2)}px`;
      if (mobile) {
        content.style.maxHeight = `${Math.max(0, Math.min(height - edge * 2, Math.max(170, height * .68)))}px`;
        content.style.left = `${left}px`;
        content.style.top = `${Math.max(top, bottom - content.getBoundingClientRect().height)}px`;
      } else {
        const anchor = button.getBoundingClientRect();
        let panelTop = Math.max(top, anchor.bottom + 8);
        // With an on-screen keyboard or a panned viewport, use the available
        // visible area rather than leaving only a clipped strip below chrome.
        if (bottom - panelTop < Math.min(220, height * .6)) panelTop = top;
        content.style.maxHeight = `${Math.max(0, Math.min(470, bottom - panelTop))}px`;
        content.style.left = `${Math.max(left, Math.min(anchor.right - content.getBoundingClientRect().width, right - content.getBoundingClientRect().width))}px`;
        content.style.top = `${panelTop}px`;
      }
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(position); };
    // Mobile uses the backdrop's click, after the pointer's default focus
    // action, so closing cannot race with that action and lose return focus.
    const outside = (event: PointerEvent) => { if (!mobile && !content.contains(event.target as Node) && !button.contains(event.target as Node)) dismiss(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    const focusOutside = () => {
      if (mobile) return;
      queueMicrotask(() => { if (content.isConnected && content.matches(':popover-open') && !content.contains(document.activeElement) && !button.contains(document.activeElement)) dismiss(); });
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(content);
    position();
    if (!mobile) content.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('focusin', focusOutside);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      // React may already have detached the panel before effect cleanup.
      // Explicit dismissal records its intent before that DOM removal.
      const shouldRestore = restoreTriggerFocus.current;
      restoreTriggerFocus.current = false;
      cancelAnimationFrame(frame); resize.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('focusin', focusOutside);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      if (content.matches(':popover-open')) content.hidePopover();
      // Tabbing to Share or opening another dialog must keep its new focus.
      if (!mobile && shouldRestore) queueMicrotask(() => {
        const active = document.activeElement;
        if (button.isConnected && (!active || active === document.body || active === document.documentElement || active === content)) button.focus({ preventScroll: true });
      });
    };
  }, [open, mobile, close, dismiss]);
  useFocusLayer(panel, open && mobile, close, { priority: 70, returnFocus: trigger });

  function message(peerId: string | null) { dismiss(); onMessage(peerId); }
  function share() {
    // The footer unmounts as the sharing dialog opens. Give that dialog a
    // stable return target instead of its soon-to-be-removed footer button.
    trigger.current?.focus({ preventScroll: true });
    dismiss(); onShare();
  }
  function memberStatus(entry: Entry) {
    if (!known) return 'Chưa xác định kết nối';
    if (!entry.presence) return 'Chưa cập nhật hoạt động';
    if (!entry.presence.isOnline) return lastSeen(entry.presence.lastSeenAt);
    return entry.presence.activeBranches.includes(branchId) ? 'Đang ở nhánh này' : 'Online ở nơi khác';
  }

  return <div className="collaborator-presence">
    <button type="button" ref={trigger} className={`collaborator-presence-trigger ${open ? 'is-open' : ''}`} aria-label="Mở danh sách thành viên" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} data-member-count={entries.length} title={`${entries.length} thành viên · ${onlineText}`} onClick={() => onOpenChange(!open)}>
      <span className="presence-avatar-stack" aria-hidden="true">{entries.slice(0, 3).map((entry, index) => <PresenceAvatar key={entry.member.userId} entry={entry} known={known} extra={index > 0} />)}
        {desktopMore > 0 && <span className="presence-overflow presence-overflow-desktop" data-avatar-overflow={desktopMore}>+{desktopMore}</span>}
        {mobileMore > 0 && <span className="presence-overflow presence-overflow-mobile" data-avatar-overflow={mobileMore}>+{mobileMore}</span>}
      </span>
      <span className={`presence-trigger-summary ${known ? '' : 'unknown'}`}>{known ? <><i />{online} online</> : '–'}</span>
      <span className="sr-only">{entries.length} thành viên. {onlineText}.</span>
    </button>
    {open && mobile && <button type="button" className="collaborator-presence-backdrop" aria-label="Đóng danh sách thành viên" tabIndex={-1} onClick={close} />}
    {open && <div ref={panel} id={panelId} className={`collaborator-popover ${mobile ? 'is-mobile-sheet' : ''}`} popover="manual" role="dialog" aria-modal={mobile || undefined} aria-label="Người cộng tác" tabIndex={-1}>
      <header className="presence-popover-heading"><h2>Người cộng tác</h2><span className="presence-online-label" aria-live="polite">{onlineText}</span><button type="button" className="presence-icon-button" aria-label="Đóng người cộng tác" onClick={close}><X size={17} /></button></header>
      <div className="presence-member-list" role="list" aria-label="Thành viên tài liệu">
        {entries.map(entry => {
          const member = entry.member, self = member.userId === user.id, expanded = detailId === member.userId;
          const detailsId = `${panelId}-${member.userId}`;
          return <div className={`presence-member ${expanded ? 'is-expanded' : ''}`} key={member.userId} data-member-id={member.userId} role="listitem">
            <PresenceAvatar entry={entry} known={known} />
            <div className="presence-member-info"><button type="button" className="presence-member-name" aria-label={`Thông tin ${member.name}`} aria-expanded={expanded} aria-controls={detailsId} title={member.name} onClick={() => setDetailId(expanded ? null : member.userId)}><span>{member.name}</span>{self && <small>(bạn)</small>}</button><span className="member-last-seen">{memberStatus(entry)}</span></div>
            {!self ? <button type="button" className="presence-icon-button presence-private-chat" aria-label={`Chat riêng với ${member.name}`} title={`Chat riêng với ${member.name}`} onClick={() => message(member.userId)}><MessageCircle size={17} /></button> : <span className="presence-self-spacer" />}
            {expanded && <div className="presence-member-details" id={detailsId}><span><Mail size={13} aria-hidden="true" /><span>{member.email}</span></span><span>{member.role === 'owner' ? <ShieldCheck size={13} aria-hidden="true" /> : member.role === 'viewer' ? <Eye size={13} aria-hidden="true" /> : <Pencil size={13} aria-hidden="true" />}<span>{roleLabel(member.role)}</span></span>{!self&&onFollow&&status.peers.some(p=>p.user.id===member.userId&&p.expiresAt>Date.now())&&<button type="button" className="button secondary small" onClick={()=>{dismiss();onFollow(member.userId);}}>Theo dõi {member.name}</button>}</div>}
          </div>;
        })}
      </div>
      <footer className="presence-popover-footer"><button type="button" onClick={() => message(null)}><MessagesSquare size={15} /><span>Nhóm tài liệu</span></button><button type="button" onClick={share}><Share2 size={15} /><span>Quản lý chia sẻ</span></button></footer>
    </div>}
  </div>;
}

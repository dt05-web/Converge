import type { ChatMessage } from '@converge/shared';
import type { CollaborationSession } from '@converge/collaboration';

export type QuotedMessage = { id: string; body: string; user: { id: string; name: string } };
export type Message = ChatMessage & { clientMessageId?: string; sequence?: number; replyTo?: QuotedMessage | null };
export type MessagePage = { messages: Message[]; nextCursor: string | null; newerCursor?: string | null };
export type Presence = { userId: string; isOnline: boolean; lastSeenAt: string | null; activeBranches?: string[] };
export type ReadReceipt = { userId: string; peerId: string | null; lastMessageId: string | null; readAt: string };
export type Typing = { userId?: string; user: { id: string; name: string }; recipientId: string | null; isTyping: boolean; expiresAt: number };
export type MessagingSession = CollaborationSession & {
  subscribeTyping?: (listener: (event: Typing) => void) => () => void;
  subscribeRead?: (listener: (event: ReadReceipt) => void) => () => void;
  sendTyping?: (recipientId: string | null, isTyping: boolean) => boolean;
};
export type Conversation = { kind: 'group' | 'direct'; peer?: { id: string; name: string; email: string }; unreadCount: number; lastMessage: Message | null; lastReadMessageId: string | null; lastReadAt: string | null; peerLastReadMessageId?: string | null; peerLastReadAt?: string | null };
export type ConversationList = { group: Conversation; direct: Conversation[] };
export const EMOJIS = ['😊', '👍', '❤️', '🎉', '👏', '🙌', '✅', '💡', '🤔', '👀', '🔥', '✨', '📌', '🙏', '💪', '😄', '👌', '📝'];
const COLORS = ['#237569', '#5376a7', '#957240', '#8864a3', '#a35f61', '#527f80'];
export const keyFor = (peerId: string | null) => peerId ?? 'group';
export const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map((part) => part.charAt(0)).join('').toUpperCase();
export const colorFor = (id: string) => COLORS[Array.from(id).reduce((sum, value) => sum + value.charCodeAt(0), 0) % COLORS.length];
export function combine(previous: Message[], incoming: Message[]) {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.sequence != null && b.sequence != null
    ? a.sequence - b.sequence
    : a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
const zone = 'Asia/Bangkok';
const minuteFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: zone });
const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone });
const dayFormat = new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: zone });
const shortDayFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: zone });
export function time(value: string) { return minuteFormat.format(new Date(value)); }
export function day(value: string) {
  const date = new Date(value);
  return dayKeyFormat.format(new Date()) === dayKeyFormat.format(date) ? 'Hôm nay' : dayFormat.format(date);
}
export function lastSeen(value: string | null | undefined) {
  if (!value) return 'Hiện không hoạt động';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return 'Vừa hoạt động';
  if (minutes < 60) return `Hoạt động ${minutes} phút trước`;
  if (minutes < 1440) return `Hoạt động ${Math.floor(minutes / 60)} giờ trước`;
  return `Hoạt động ${shortDayFormat.format(new Date(value))}`;
}

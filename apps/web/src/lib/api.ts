import type { MergePlan, MergeReceipt } from '@converge/shared';
import { trackAction } from './analytics';
export type Role = "owner" | "editor" | "commenter" | "viewer";
export type User = { id: string; name: string; email: string };
export type DocumentRecord = { id: string; title: string; role: Role; ownerId: string; ownerName?: string; mainBranchId: string; createdAt: string; updatedAt: string; favorite?: boolean; folderName?: string; folderId?: string|null; organizationRevision?: number; sharedTrashedAt?: string|null; trashRevision?: number; trashedAt?: string | null };
export type Branch = { id: string; name: string; isMain: boolean; parentBranchId: string | null; revision: number; createdAt: string };
export type DocumentPermissions = {download:boolean;print:boolean;copy:boolean;share:boolean;expiresAt:string|null};
export type Member = { id: string; userId: string; name: string; email: string; role: Role; expiresAt?:string|null };
export type MergeRequest = { id: string; title: string; status: string; sourceBranchId: string; targetBranchId: string; sourceRevision: number; targetRevision: number; createdAt: string };
export type RichContent = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: Array<{ type: string; attrs?: Record<string, unknown> }>; content?: RichContent[] };
export type MergeDetail = {
  mergeRequest: MergeRequest;
  base: RichContent;
  source: RichContent;
  target: RichContent;
  sourceRevision: number;
  targetRevision: number;
  plan?: MergePlan;
  experimentalOrderReview?: {items:{id:string;axis:'row'|'column';tableNumber:number;original:number[];proposed:number[];current:number[]}[];contentItems:{id:string;label:string;tableNumber:number;original:RichContent;proposed:RichContent;current:RichContent}[];blocked:string|null;base:RichContent|null;source:RichContent|null;target:RichContent|null};
  aiAvailable?: boolean;
  aiProvider?: 'moc1' | 'openai';
  aiDocumentAvailable?: boolean;
  localTextAIAvailable?: boolean;
  semanticAvailable?: boolean;
  semanticV3Available?: boolean;
  receipt?: Omit<MergeReceipt, 'content'> & { content?: RichContent };
};

export class ApiError extends Error {
  constructor(message: string, public status: number, public fieldErrors: Record<string, string> = {}) { super(message); }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: "same-origin",
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  if (response.ok && ['/auth/login','/auth/logout','/auth/register'].includes(path) && typeof window !== 'undefined') {
    // Only signal a session change. Keep identities and memory out of browser storage.
    try { window.localStorage.setItem('converge-session-change', crypto.randomUUID()); } catch {}
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : "Không thể hoàn tất yêu cầu. Vui lòng thử lại.";
    const fields = data.fieldErrors;
    const fieldErrors = fields && typeof fields === "object" && !Array.isArray(fields)
      ? Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
      : {};
    throw new ApiError(message, response.status, fieldErrors);
  }
  if (response.status !== 202) trackAction(path, options.method);
  return data as T;
}

export function errorMessage(error: unknown) { return error instanceof Error ? error.message : "Đã xảy ra lỗi. Vui lòng thử lại."; }
export function roleLabel(role: Role) { return ({ owner: "Chủ sở hữu", editor: "Được chỉnh sửa", commenter: "Được bình luận", viewer: "Chỉ xem" })[role] || role; }
export function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Chưa cập nhật";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }).format(date);
}
export function contentText(content: RichContent): string {
  if (content.type === "text") return content.text || "";
  if(content.type==='smartChip')return typeof content.attrs?.label==='string'?content.attrs.label:'';
  if (content.type === "hardBreak") return "\n";
  const text = (content.content || []).map(contentText).join("");
  return ["paragraph", "heading", "listItem"].includes(content.type) ? `${text}\n` : text;
}
export function downloadFile(filename: string, text: string | Blob, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

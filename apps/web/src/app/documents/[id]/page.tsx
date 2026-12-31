"use client";
import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Check, GitBranch, GitMerge, Pencil, Plus, Share2, X, ClipboardCheck } from "lucide-react";
import { api, ApiError, errorMessage, roleLabel, type Branch, type DocumentRecord, type Member, type DocumentPermissions } from "@/lib/api";
import { useAuth } from "@/lib/use-auth";
import { Shell, WorkspaceMenuButton } from "@/components/shell";
import { Loading, Modal, Notice } from "@/components/ui";
import { CollaborativeEditor } from "@/components/collaborative-editor";
import { DocumentCall } from "@/components/document-call";
import { MergePanel } from "@/components/merge-panel";
import {BranchApproval,BranchChanges} from '@/components/branch-approval';
import { RequestAccess, SharingControls, ExpiryControl } from '@/components/sharing-controls';

import { FieldError, emailFieldError, textFieldError } from "@/components/field-validation";

const isMemberRole = (role: string) => role === "editor" || role === "commenter" || role === "viewer";

export default function DocumentPage() {
  const { user, loading: authLoading, error: authError } = useAuth();
  const { id } = useParams<{ id: string }>();
  const [document, setDocument] = useState<DocumentRecord | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [branchId, setBranchId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [dialog, setDialog] = useState<"share" | "branch" | "merge" | null>(null);
  const [branchReviewOpen,setBranchReviewOpen]=useState(false);
  const [busy, setBusy] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("editor");
  const [memberExpiry,setMemberExpiry]=useState('');
  const [notifyEmail,setNotifyEmail]=useState(false),[inviteNotice,setInviteNotice]=useState('');
  const [permissions,setPermissions]=useState<DocumentPermissions>({download:false,print:false,copy:false,share:false,expiresAt:null});
  const [editingTitle, setEditingTitle] = useState(false);
  const [syncReady, setSyncReady] = useState(false);
  const [presenceHost, setPresenceHost] = useState<HTMLDivElement | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const fieldId = useId();
  const clearField = (field: string) => setFieldErrors(previous => ({ ...previous, [field]: "" }));
  const refresh = useCallback(async () => {
    try {
      const shareToken=new URLSearchParams(window.location.hash.slice(1)).get('share');
      if(shareToken){await api(`/documents/${id}/sharing/redeem`,{method:'POST',body:JSON.stringify({token:shareToken})});window.history.replaceState(null,'',window.location.pathname+window.location.search);}
      const data = await api<{ document: DocumentRecord; branches: Branch[]; members: Member[]; permissions:DocumentPermissions }>(`/documents/${id}`);
      setDocument(data.document); setBranches(data.branches); setMembers(data.members);setPermissions(data.permissions);
      setBranchId(current => {
        const requested = new URL(window.location.href).searchParams.get('branch');
        const accessible = data.branches.find(branch => branch.id === requested)?.id;
        return accessible || data.branches.find(branch => branch.id === current)?.id || data.document.mainBranchId || "";
      });
      setError("");
    } catch (error) { if(error instanceof ApiError&&(error.status===404||error.status===403)){setDocument(null);setMembers([]);setBranches([]);}setError(errorMessage(error)); } finally { setLoading(false); }
  }, [id]);
  useEffect(() => {
    if(!user)return;
    void refresh();
    const onHash=()=>{if(window.location.hash.startsWith('#share='))void refresh();};
    window.addEventListener('hashchange',onHash);
    return ()=>window.removeEventListener('hashchange',onHash);
  }, [user, refresh]);
  useEffect(()=>{if(!user||!document)return;const poll=window.setInterval(()=>{if(navigator.onLine)void refresh();},5000);return()=>window.clearInterval(poll);},[user,document?.id,refresh]);
  function openDialog(type: "share" | "branch" | "merge") { setDialogError(""); setFieldErrors({}); setDialog(type); }
  function selectBranch(branch: Branch) {
    const url = new URL(window.location.href);
    if (branch.isMain) url.searchParams.delete("branch");
    else url.searchParams.set("branch", branch.id);
    window.history.replaceState(window.history.state, "", url);
    setSyncReady(false);
    setBranchId(branch.id);
  }
  async function createBranch(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setDialogError("");
    const nameError = textFieldError(branchName, { label: "Tên nhánh", max: 80 });
    const sourceBranchId = branches.some(branch => branch.id === branchId) ? "" : "Chọn một nhánh gốc còn tồn tại.";
    setFieldErrors({ name: nameError, sourceBranchId });
    if (nameError || sourceBranchId) return;
    if (!syncReady) { setDialogError('Hãy kết nối và chờ lưu xong trên máy chủ trước khi tạo nhánh từ bản đang sửa.'); return; }
    setBusy(true); setDialogError("");
    try {
      const { branch } = await api<{ branch: Branch }>(`/documents/${id}/branches`, { method: "POST", body: JSON.stringify({ name: branchName.trim(), sourceBranchId: branchId }) });
      setBranches(current => current.some(item => item.id === branch.id) ? current : [...current, branch]);
      selectBranch(branch);
      setBranchName("");
      setDialog(null);
    }
    catch (error) {
      if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
      setDialogError(errorMessage(error));
    } finally { setBusy(false); }
  }
  async function share(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setDialogError("");
    const email = emailFieldError(memberEmail);
    const role = isMemberRole(memberRole) ? "" : "Chọn quyền chỉnh sửa hoặc chỉ xem.";
    setFieldErrors({ email, role });
    if (email || role) return;
    setBusy(true);
    setInviteNotice('');
    try { const result=await api<{invitationEmail:string}>(`/documents/${id}/members`, { method: "POST", body: JSON.stringify({ email: memberEmail.trim(), role: memberRole, notifyByEmail:notifyEmail, ...(memberExpiry?{expiresAt:new Date(memberExpiry).toISOString()}: {}) }) }); setMemberEmail("");setMemberExpiry('');setNotifyEmail(false);setInviteNotice(({sent:'Đã cấp quyền và gửi lời mời qua email.',failed:'Đã cấp quyền nhưng chưa gửi được email. Có thể mời lại.',not_configured:'Đã cấp quyền nhưng SMTP chưa được cấu hình.',not_requested:'Đã cấp quyền truy cập.'} as Record<string,string>)[result.invitationEmail]??'Đã cấp quyền.'); await refresh(); }
    catch (error) {
      if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
      setDialogError(errorMessage(error));
    } finally { setBusy(false); }
  }
  async function updateMember(member: Member, role: string) {
    if (busy) return;
    if (!isMemberRole(role)) { setDialogError("Chọn quyền chỉnh sửa hoặc chỉ xem."); return; }
    setBusy(true); setDialogError("");
    try { await api(`/documents/${id}/members/${member.userId}`, { method: "PATCH", body: JSON.stringify({ role }) }); await refresh(); }
    catch (error) {
      if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
      setDialogError(errorMessage(error));
    } finally { setBusy(false); }
  }
  async function updateExpiry(member:Member,value:string){
    setBusy(true);setDialogError('');try{await api(`/documents/${id}/members/${member.userId}`,{method:'PATCH',body:JSON.stringify({role:member.role,expiresAt:value?new Date(value).toISOString():null})});await refresh();}catch(e){setDialogError(errorMessage(e));}finally{setBusy(false);}
  }
  async function removeMember(member: Member) {
    setBusy(true); setDialogError("");
    try { await api(`/documents/${id}/members/${member.userId}`, { method: "DELETE" }); await refresh(); }
    catch (error) {
      if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
      setDialogError(errorMessage(error));
    } finally { setBusy(false); }
  }
  async function rename(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const title = textFieldError(titleInput, { label: "Tên tài liệu", max: 180 });
    setFieldErrors({ title });
    if (title) return;
    setBusy(true);
    try { await api(`/documents/${id}`, { method: "PATCH", body: JSON.stringify({ title: titleInput.trim() }) }); setEditingTitle(false); await refresh(); }
    catch (error) {
      if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
      setError(errorMessage(error));
    } finally { setBusy(false); }
  }
  if (authLoading || (user && loading)) return <Loading />;
  if (!user) return authError ? <main className="standalone-error"><Notice>{authError}</Notice><Link className="button secondary" href="/login">Về trang đăng nhập</Link></main> : <Loading />;
  if (!document) return <Shell user={user}><main className="standalone-error"><Notice>{error || "Không tìm thấy tài liệu hoặc bạn chưa được cấp quyền."}</Notice><RequestAccess id={id} onGranted={()=>{if(window.location.hash.startsWith('#share='))window.history.replaceState(null,'',window.location.pathname+window.location.search);void refresh();}}/><Link href="/" className="button secondary"><ArrowLeft size={16} />Về danh sách tài liệu</Link></main></Shell>;
  const owner = document.role === "owner";
  function startRename() {
    if (!document) return;
    setTitleInput(document.title);
    clearField("title");
    setEditingTitle(true);
  }
  const editable = document.role === "owner" || document.role === "editor";
  const selectedBranch = branches.find(branch => branch.id === branchId);
  return <Shell user={user} documentTitle={document.title}><main className="document-workspace">
    <header className="document-heading topbar">
      <div className="document-heading-left">
        <WorkspaceMenuButton />
        <Link href="/" className="back-link" aria-label="Tài liệu của bạn" title="Về danh sách tài liệu"><ArrowLeft size={18} /></Link>
        <div className="document-heading-copy">
          {editingTitle ? <><form className="title-edit-form" noValidate onSubmit={rename}><input aria-label="Tên tài liệu" disabled={busy} value={titleInput} name="title" onChange={event => { setTitleInput(event.target.value); clearField("title"); }}
          aria-invalid={Boolean(fieldErrors.title)} aria-describedby={fieldErrors.title ? `${fieldId}-title` : undefined} required autoFocus /><button className="icon-button" disabled={busy} aria-label="Lưu tên"><Check size={18} /></button><button type="button" className="icon-button" onClick={() => setEditingTitle(false)} aria-label="Hủy đổi tên"><X size={18} /></button></form><FieldError id={`${fieldId}-title`} message={fieldErrors.title} /></> : <h1><span className="document-title-text" title={document.title}>{document.title}</span>{owner && <button className="title-edit-button" onClick={startRename} aria-label="Đổi tên tài liệu" title="Đổi tên"><Pencil size={14} /></button>}</h1>}
          <span className={`document-heading-sync ${syncReady ? "is-synced" : "is-unconfirmed"}`}><i aria-hidden="true" />{syncReady ? "Đã đồng bộ" : "Chưa xác nhận đồng bộ"}</span>
        </div>
        <span className="document-role-chip" title={selectedBranch?.isMain ? 'Nhánh chính' : 'Nhánh làm việc độc lập'}>{roleLabel(document.role)}</span>
      </div>
      <div className="branch-bar" title="Mỗi nhánh có nội dung và phiên cộng tác riêng."><div className="branch-selector"><GitBranch size={16} /><select aria-label="Nhánh tài liệu" value={branchId} onChange={event => { const branch = branches.find(item => item.id === event.target.value); if (branch) selectBranch(branch); }}>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.isMain ? ' · chính' : ' · phụ'}</option>)}</select></div>{editable && <button className="text-button branch-add" aria-label="Tạo nhánh" title="Tạo nhánh" onClick={() => openDialog('branch')}><Plus size={15} /><span>Tạo nhánh</span></button>}</div>
      <Link href="/" className="document-mobile-back" aria-label="Tài liệu của bạn"><ArrowLeft size={16}/>Tài liệu</Link>
      <div className="document-heading-actions">{selectedBranch&&<button type="button" className="button secondary small" aria-label="Rà soát" title="Phê duyệt và theo dõi thay đổi" onClick={()=>setBranchReviewOpen(true)}><ClipboardCheck size={16}/><span>Rà soát</span></button>}<button className="button secondary small" onClick={() => openDialog('merge')}><GitMerge size={16} />Hợp nhất</button><DocumentCall owner={owner} key={id + user.id} documentId={id} user={user} members={members} /><div className="document-presence-slot" ref={setPresenceHost} /><button className="button primary small" onClick={() => openDialog('share')}><Share2 size={16} />Chia sẻ</button></div>
    </header>
    {selectedBranch&&branchReviewOpen&&<Modal title="Rà soát nhánh" onClose={()=>setBranchReviewOpen(false)}><div className="branch-review-tools"><BranchApproval key={'approval-'+branchId} documentId={id} branchId={branchId} owner={owner} userId={user.id} members={members} saved={syncReady} revision={selectedBranch.revision}/><BranchChanges key={'changes-'+branchId} documentId={id} branchId={branchId} userId={user.id} revision={selectedBranch.revision}/></div></Modal>}
    {error && <div className="workspace-notice"><Notice>{error}</Notice></div>}
    {branchId && <CollaborativeEditor key={branchId} documentId={id} branchId={branchId} user={user} title={document.title} documentRole={document.role} permissions={permissions} members={members} onSyncReadyChange={setSyncReady} presenceHost={presenceHost} onShare={() => openDialog('share')} onRename={owner ? startRename : undefined} onMembersRefresh={refresh} />}</main>{dialog === "branch" && <Modal title="Tạo nhánh tài liệu" subtitle={`Tạo bản nháp độc lập từ nhánh “${selectedBranch?.name || "hiện tại"}”.`} onClose={() => { if (!busy) setDialog(null); }}><form noValidate onSubmit={createBranch}>{dialogError && <Notice>{dialogError}</Notice>}<label className="field">Tên nhánh<input name="name" aria-label="Tên nhánh" autoFocus required disabled={busy} value={branchName}
          onChange={event => { setBranchName(event.target.value); clearField("name"); }}
          aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? `${fieldId}-name` : undefined} placeholder="Ví dụ: chỉnh sửa chương 2" />
        <FieldError id={`${fieldId}-name`} message={fieldErrors.name} /></label>
        <FieldError id={`${fieldId}-branch-source`} message={fieldErrors.sourceBranchId} /><Notice tone="info">Nhánh mới lấy nội dung đã lưu trên máy chủ. Hãy chờ xác nhận lưu trước khi tạo nhánh.</Notice><div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDialog(null)} disabled={busy}>Hủy</button><button className="button primary" disabled={busy || !syncReady}><GitBranch size={16} />{busy ? "Đang tạo…" : "Tạo nhánh"}</button></div></form></Modal>}{dialog === "share" && <Modal title="Chia sẻ tài liệu" subtitle={`Quản lý quyền truy cập vào “${document.title}”.`} onClose={() => { if (!busy) setDialog(null); }}><div className="share-dialog-content">{dialogError && <Notice>{dialogError}</Notice>}{inviteNotice&&<Notice tone="info">{inviteNotice}</Notice>}{permissions.share && <><form noValidate onSubmit={share} className="share-form"><label className="share-email-label" htmlFor="share-email">Thêm người cộng tác</label><input id="share-email" aria-label="Email người được chia sẻ" type="email" required placeholder="Email người cộng tác" value={memberEmail} name="email" onChange={event => { setMemberEmail(event.target.value); clearField("email"); }}
        aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? `${fieldId}-email` : undefined} /><select aria-label="Quyền được cấp" value={memberRole} name="role" onChange={event => { setMemberRole(event.target.value); clearField("role"); }}
        aria-invalid={Boolean(fieldErrors.role)} aria-describedby={fieldErrors.role ? `${fieldId}-role` : undefined}><option value="editor">Chỉnh sửa</option><option value="commenter">Bình luận</option><option value="viewer">Chỉ xem</option></select><button className="button primary small share-invite-button" disabled={busy}>Thêm</button><label className="share-check"><input type="checkbox" checked={notifyEmail} onChange={e=>setNotifyEmail(e.target.checked)}/> Gửi lời mời qua email</label><details className="share-invite-expiry"><summary>{memberExpiry?"Đã đặt thời hạn":"Đặt thời hạn truy cập (tùy chọn)"}</summary><label className="share-stacked-label">Hết hạn vào<input type="datetime-local" aria-label="Thời hạn người được mời" value={memberExpiry} onChange={e=>setMemberExpiry(e.target.value)}/></label></details></form><FieldError id={`${fieldId}-email`} message={fieldErrors.email} />
      <FieldError id={`${fieldId}-role`} message={fieldErrors.role} /></>}<section className="share-people" aria-label="Người có quyền truy cập"><h3>Người có quyền truy cập <span>{members.length}</span></h3><div className="member-list">{[...members].sort((a,b)=>Number(b.role==="owner")-Number(a.role==="owner")).map(member => <div className="member-row" key={member.userId}><span className="avatar small-avatar">{member.name.charAt(0).toUpperCase()}</span><div className="share-member-identity"><strong>{member.name}{member.userId === user.id ? " (bạn)" : ""}</strong><small>{member.email}</small>{member.expiresAt&&<small>{Date.parse(member.expiresAt)<=Date.now()?'Đã hết hạn: ':'Hết hạn: '}{new Date(member.expiresAt).toLocaleString('vi-VN')}</small>}</div>{owner && member.role !== "owner" ? <><select aria-label={`Quyền của ${member.name}`} value={member.role} disabled={busy} onChange={event => void updateMember(member, event.target.value)}><option value="editor">Chỉnh sửa</option><option value="commenter">Bình luận</option><option value="viewer">Chỉ xem</option></select><button className="icon-button share-remove" title="Thu hồi quyền truy cập" disabled={busy} onClick={() => void removeMember(member)} aria-label={`Thu hồi quyền của ${member.name}`}><X size={16} /></button><ExpiryControl member={member} disabled={busy} onSave={value=>void updateExpiry(member,value)}/></> : <span className="badge">{roleLabel(member.role)}</span>}</div>)}</div></section>{!owner && <Notice tone="info">Chủ sở hữu quản lý quyền truy cập tài liệu.</Notice>}<SharingControls id={id} owner={owner} members={members} userId={user.id} onChanged={refresh}/><div className="share-dialog-footer"><button type="button" className="button primary" disabled={busy} onClick={()=>setDialog(null)}>Xong</button></div></div></Modal>}{dialog === "merge" && <Modal title="Yêu cầu hợp nhất" subtitle="Xem xét thay đổi trước khi đưa vào nhánh đích." wide onClose={() => setDialog(null)}><MergePanel documentId={id} branches={branches} currentBranchId={branchId} canCreate={editable} canApprove={owner} saved={syncReady} onMerged={refresh} /></Modal>}</Shell>;
}

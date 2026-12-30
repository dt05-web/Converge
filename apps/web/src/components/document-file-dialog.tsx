'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, errorMessage, roleLabel, type DocumentRecord } from '@/lib/api';
import { readDefaultPage } from '@/lib/page-settings';
import { Modal, Notice } from './ui';
import {FolderOptions,moveDocuments,type FolderRecord} from './directory-folders';

export type DocumentFileAction = 'new' | 'open' | 'copy' | 'trash' | 'move' | 'favorite' | 'info';
const titles: Record<DocumentFileAction, string> = {
  new: 'Tạo tài liệu mới', open: 'Mở tài liệu', copy: 'Tạo bản sao', trash: 'Chuyển vào thùng rác cá nhân', move:'Di chuyển tài liệu',favorite:'Đánh dấu yêu thích',info:'Thông tin tài liệu',
};

export function DocumentFileDialog({ action, documentId, branchId, title, userId, saved, onClose }: {
  action: DocumentFileAction; documentId: string; branchId: string; title: string; userId: string; saved: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(action === 'copy' ? `Bản sao – ${title}`.slice(0, 180) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [record,setRecord]=useState<DocumentRecord|null>(null),[folders,setFolders]=useState<FolderRecord[]>([]),[destination,setDestination]=useState('');

  useEffect(() => {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    const fail = (reason: unknown) => { if (!abort.signal.aborted) setError(errorMessage(reason)); };
    if (action === 'open') {
      void api<{ documents: DocumentRecord[] }>('/documents', options)
        .then(result => { if (!abort.signal.aborted) setDocuments(result.documents.filter(item => !item.trashedAt)); }).catch(fail);
    }
    if(action==='move'||action==='favorite'||action==='info'){
      void api<{document:DocumentRecord}>('/documents/'+documentId,options).then(r=>{if(!abort.signal.aborted){setRecord(r.document);setDestination(r.document.folderId??'');}}).catch(fail);
      if(action==='move')void api<{folders:FolderRecord[]}>('/folders',options).then(r=>{if(!abort.signal.aborted)setFolders(r.folders);}).catch(fail);
      if(action==='info')void api<{revision:number}>(`/documents/${documentId}/branches/${branchId}/content`,options).then(r=>{if(!abort.signal.aborted)setRevision(r.revision);}).catch(fail);
    }
    if (action === 'copy') {
      setRevision(null);
      if (saved) void api<{ revision: number }>(`/documents/${documentId}/branches/${branchId}/content`, options)
        .then(result => { if (!abort.signal.aborted) setRevision(result.revision); }).catch(fail);
    }
    return () => abort.abort();
  }, [action, documentId, branchId, saved]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || (action === 'copy' && (!saved || revision === null)) || ((action==='move'||action==='favorite')&&!record) || action==='info') return;
    setBusy(true);
    setError('');
    try {
      if(action==='move'&&record){await moveDocuments([record],destination);}
      else if(action==='favorite'&&record){await api(`/documents/${documentId}/organization`,{method:'PATCH',body:JSON.stringify({favorite:!record.favorite})});}
      else if (action === 'trash') {
        await api(`/documents/${documentId}/organization`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
        router.push('/');
      } else {
        const targetTitle = name.trim() || 'Tài liệu chưa đặt tên';
        const result = await api<{ document: DocumentRecord }>(action === 'copy' ? `/documents/${documentId}/copy` : '/documents', {
          method: 'POST', body: JSON.stringify(action === 'copy' ? { title: targetTitle, branchId, expectedRevision: revision } : { title: targetTitle, pageLayout: readDefaultPage(userId) }),
        });
        router.push(`/documents/${result.document.id}`);
      }
      onClose();
    } catch (failure) {
      if (action === 'copy' && failure instanceof ApiError && failure.status === 409) setRevision(null);
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  const filtered = documents?.filter(item => item.title.toLocaleLowerCase('vi').includes(name.trim().toLocaleLowerCase('vi')));
  return <Modal title={titles[action]} onClose={() => { if (!busy) onClose(); }}>
    {error && <Notice>{error}</Notice>}
    {action==='info'? (record?<dl><dt>Tên</dt><dd>{record.title}</dd><dt>Quyền</dt><dd>{roleLabel(record.role)}</dd><dt>Chủ sở hữu</dt><dd>{record.ownerName??record.ownerId}</dd><dt>Ngày tạo</dt><dd>{new Date(record.createdAt).toLocaleString('vi-VN')}</dd><dt>Cập nhật</dt><dd>{new Date(record.updatedAt).toLocaleString('vi-VN')}</dd><dt>Phiên bản máy chủ của nhánh</dt><dd>{revision??'Chưa xác nhận'}</dd></dl>:<p role="status">Đang tải thông tin…</p>):action==='move'||action==='favorite'?<form onSubmit={submit}>{!record?<p role="status">Đang tải tài liệu…</p>:action==='move'?<label className="field">Thư mục đích<select value={destination} onChange={e=>setDestination(e.target.value)}><FolderOptions folders={folders}/></select></label>:<p>{record.favorite?'Bỏ đánh dấu yêu thích':'Đánh dấu yêu thích'} cho “{record.title}” trong danh sách cá nhân.</p>}<button className="button primary" type="submit" disabled={busy||!record||!!error}>{action==='move'?'Di chuyển':record?.favorite?'Bỏ yêu thích':'Đánh dấu yêu thích'}</button></form>:action === 'open' ? <>
      <label className="field">Tìm tài liệu<input value={name} autoFocus onChange={event => setName(event.target.value)} /></label>
      <ul className="document-file-list">{filtered?.map(item => <li key={item.id}><button type="button" className="text-button" onClick={() => { router.push(`/documents/${item.id}`); onClose(); }}>{item.title}</button><small>{roleLabel(item.role)}</small></li>)}</ul>
      {!documents && !error && <p role="status">Đang tải tài liệu…</p>}{filtered?.length === 0 && <p>Không tìm thấy tài liệu.</p>}
    </> : <form onSubmit={submit}>
      {action !== 'trash' && <label className="field">Tên tài liệu<input value={name} maxLength={180} autoFocus disabled={busy} onChange={event => setName(event.target.value)} required={action === 'copy'} /></label>}
      {action === 'copy' && <p>{saved && revision !== null ? `Sao chép nội dung và thiết lập trang của nhánh hiện tại, phiên bản ${revision}. Bản sao thuộc tài khoản của bạn.` : 'Hãy đợi nhánh lưu trên máy chủ hoặc mở lại hộp thoại để tải phiên bản mới.'}</p>}
      {action === 'trash' && <p>Ẩn “{title}” khỏi danh sách của bạn. Bạn có thể khôi phục trong Thùng rác cá nhân. Thành viên khác vẫn truy cập được.</p>}
      <div className="modal-actions"><button className="button primary" type="submit" disabled={busy || (action === 'copy' && (!saved || revision === null))}>{busy ? 'Đang xử lý…' : action === 'copy' ? 'Tạo bản sao' : action === 'trash' ? 'Chuyển vào thùng rác' : 'Tạo tài liệu'}</button></div>
    </form>}
  </Modal>;
}

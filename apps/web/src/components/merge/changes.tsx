import { useId, useState } from 'react';
import { plainMergeParagraph, validateContent, type MergeChange, type MergeChoice } from '@converge/shared';
import type { MergeDetail, RichContent } from '@/lib/api';
import { RichPreview } from '../rich-preview';
import { MergeResultEditor } from './result-editor';
import { MergeSuggestion } from './ai/suggestion';
import { FieldError } from '../field-validation';

const labels: Record<MergeChange['kind'], string> = {
  source: 'Đã sửa ở nhánh nguồn', target: 'Giữ thay đổi ở nhánh đích', conflict: 'Xung đột',
  same: 'Hai nhánh sửa giống nhau', added: 'Đoạn thêm ở nhánh nguồn', removed: 'Đoạn xóa ở nhánh nguồn',
  structure: 'Cấu trúc cần đối chiếu',
};

function textOf(node: RichContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return node.content?.map(textOf).join('') ?? '';
}

function changedRange(before: RichContent | undefined, after: RichContent | undefined) {
  if (!before || !after || !['paragraph', 'heading'].includes(before.type) || before.type !== after.type) return;
  const left = textOf(before).match(/\s+|\S+/gu) ?? [];
  const right = textOf(after).match(/\s+|\S+/gu) ?? [];
  let start = 0, leading = 0, trailing = 0;
  while (leading < left.length && leading < right.length && left[leading] === right[leading]) {
    start += left[leading]!.length;
    leading++;
  }
  while (trailing < left.length - leading && trailing < right.length - leading &&
    left[left.length - 1 - trailing] === right[right.length - 1 - trailing]) trailing++;
  const end = (words: string[]) => start + words.slice(leading, words.length - trailing).join('').length;
  return { original: { from: start, to: end(left), tone: 'removed' as const }, current: { from: start, to: end(right), tone: 'added' as const } };
}

function ChoiceEditor({ node, onSave, onCancel }: {
  node: RichContent;
  onSave: (node: RichContent) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<RichContent>({ type: 'doc', content: [node] });
  const [submitError, setSubmitError] = useState('');
  const errorId = useId();
  const edited = draft.content?.length === 1 ? draft.content[0] : undefined;
  const valid = edited?.type === node.type && (edited.attrs?.level ?? 1) === (node.attrs?.level ?? 1);
  const validation = valid ? submitError : 'Giữ nguyên một đoạn và cấp tiêu đề đang duyệt.';
  function save() {
    if (!valid || !edited) return;
    try { validateContent(draft); }
    catch {
      setSubmitError('Đoạn chỉnh tay có định dạng không hỗ trợ hoặc vượt giới hạn kích thước.');
      return;
    }
    onSave(edited);
  }
  return <div className="merge-inline-edit">
    <MergeResultEditor initial={{ type: 'doc', content: [node] }} disabled={false} onChange={content => { setDraft(content); setSubmitError(""); }} label="Nội dung chỉnh tay của đoạn" invalid={Boolean(validation)} errorId={errorId} />
    <FieldError id={errorId} message={validation} />
    <div className="merge-choice-actions">
      <button type="button" className="button secondary small" onClick={onCancel}>Hủy chỉnh tay</button>
      <button type="button" className="button primary small" disabled={!valid} onClick={save}>Lưu đoạn đã chỉnh</button>
    </div>
  </div>;
}

export function SectionChanges({ detail, documentId, choices, onChoice, editable, busy, onEditing, onStale }: {
  detail: MergeDetail;
  documentId: string;
  choices: ReadonlyMap<string, MergeChoice>;
  onChoice: (choice: MergeChoice) => void;
  editable: boolean;
  busy: boolean;
  onEditing: (editing: boolean) => void;
  onStale: () => void;
}) {
  const [editing, setEditing] = useState<{ id: string; node: RichContent } | null>(null);
  const groups = new Map<string, MergeChange[]>();
  for (const change of detail.plan?.changes ?? []) {
    const items = groups.get(change.section);
    if (items) items.push(change);
    else groups.set(change.section, [change]);
  }
  function edit(draft: typeof editing) { setEditing(draft); onEditing(Boolean(draft)); }
  if (!groups.size) return <div className="merge-comparison merge-section-list"><p className="merge-empty-changes">Hai nhánh đang có cùng nội dung.</p></div>;
  return <div className="merge-comparison merge-section-list">
    {[...groups].map(([section, changes]) => <section className="merge-section" key={section}>
      <h4>{section}</h4>
      {changes.map(change => {
        const original = change.baseIndex !== undefined ? detail.base.content?.[change.baseIndex] : undefined;
        const source = change.sourceIndex !== undefined ? detail.source.content?.[change.sourceIndex] : undefined;
        const target = change.targetIndex !== undefined ? detail.target.content?.[change.targetIndex] : undefined;
        const index = change.targetIndex ?? change.sourceIndex ?? change.baseIndex;
        const pane=target?.type==='documentPane'?target:source?.type==='documentPane'?source:undefined;
        const reviewLabel=pane?('Tab: '+String(pane.attrs?.title??'Tab')):index!==undefined?('Đoạn '+(index+1)):labels[change.kind];
        const choice = choices.get(change.id);
        const canChoose = editable && ['source', 'conflict', 'added', 'removed'].includes(change.kind);
        const atomicChoice = Boolean(target&&['equationBlock','embeddedImage','documentPane'].includes(target.type??''));
        const sourceRange = changedRange(original, source);
        const targetRange = changedRange(original, target);
        return <article className="merge-change" data-kind={change.kind} key={change.id} aria-label={reviewLabel}>
          <header>
            <span>{reviewLabel}</span>
            <strong>{labels[change.kind]}</strong>
          </header>
          {change.kind !== 'structure' && <div className="merge-change-sides">
            <div><h5>Bản gốc</h5>{original ? <RichPreview content={original} change={change.kind === 'target' ? targetRange?.original : sourceRange?.original} /> : <p className="muted">Không có đoạn</p>}</div>
            <div><h5>Nhánh nguồn</h5>{source ? <RichPreview content={source} change={sourceRange?.current} /> : <p className="muted">Không có đoạn</p>}</div>
            <div><h5>Nhánh đích</h5>{target ? <RichPreview content={target} change={targetRange?.current} /> : <p className="muted">Không có đoạn</p>}</div>
          </div>}
          {canChoose && <div className="merge-choice-actions" role="group" aria-label="Cách xử lý đoạn">
            <button type="button" className="button secondary small" aria-pressed={choice?.action === 'source'} disabled={busy || editing !== null} onClick={() => onChoice({ id: change.id, action: 'source' })}>{source ? 'Lấy đoạn nguồn' : 'Xóa đoạn theo nguồn'}</button>
            <button type="button" className="button secondary small" aria-pressed={choice?.action === 'target'} disabled={busy || editing !== null} onClick={() => onChoice({ id: change.id, action: 'target' })}>{target ? 'Giữ đoạn đích' : 'Giữ trạng thái đã xóa ở đích'}</button>
            <button type="button" className="button secondary small" aria-pressed={choice?.action === 'edit'} disabled={busy || editing !== null || !target || atomicChoice}
              onClick={() => { if (target) edit({ id: change.id, node: choice?.action === 'edit' ? choice.content as RichContent : target }); }}>Chỉnh tay đoạn</button>
          </div>}
          {canChoose && change.kind === 'conflict' && target && !atomicChoice && <p className="muted">Chọn nguồn hoặc đích sẽ dùng nguyên nội dung bên đó cho vùng này. Dùng chỉnh tay để giữ những ý cần thiết từ cả hai bên.</p>}
          {canChoose && atomicChoice && <p className="muted">{pane?'Chọn toàn bộ nội dung tab nguồn hoặc đích; không tự trộn nội dung trong cùng tab.':'Chọn nguyên khối nguồn hoặc đích; không trộn thuộc tính ảnh hoặc phương trình.'}</p>}
          {canChoose && (detail.localTextAIAvailable||detail.aiAvailable) && change.kind === 'conflict' && target &&
            [original, source, target].every(node => plainMergeParagraph(node)) && <MergeSuggestion detail={detail} documentId={documentId}
              changeId={change.id} disabled={busy || editing !== null} onStale={onStale}
              onUse={text => edit({ id: change.id, node: { ...target, content: [{ type: 'text', text }] } })} />}
          {choice?.action === 'edit' && editing?.id !== change.id && <div className="merge-edit-preview"><h5>Đoạn đã chỉnh tay</h5><RichPreview content={choice.content as RichContent} /></div>}
          {editing?.id === change.id && <ChoiceEditor node={editing.node} onCancel={() => edit(null)}
            onSave={content => { onChoice({ id: change.id, action: 'edit', content }); edit(null); }} />}
        </article>;
      })}
    </section>)}
  </div>;
}

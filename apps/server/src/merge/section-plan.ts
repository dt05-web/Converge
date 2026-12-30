import { isDeepStrictEqual as equal } from 'node:util';
import * as Y from 'yjs';
import {
  newBrokenReferences, referenceMergeWarnings, tablePermutation, isChartTableId, contentToText, encodeBase64, patchMergeStructure, resolveMergePlan, readContent, validateContent,
  type DocumentContent, type MergeChange, type MergeChoice, type MergePlan, type MergeReceipt,
} from '@converge/shared';
import { binary } from '../database.js';
import { HttpError } from '../security.js';

type Block = { id: string; index: number; section: string; node: DocumentContent };
type Snapshot = { content: DocumentContent; blocks: Block[] };

function snapshot(doc: Y.Doc): Snapshot {
  const content = validateContent(readContent(doc));
  const blocks: Block[] = [];
  const elements = doc.getXmlFragment('content').toArray();
  if (elements.length !== content.content?.length) return { content, blocks };
  let section = 'Đầu tài liệu';
  for (const [index, element] of elements.entries()) {
    if (!(element instanceof Y.XmlElement)) return { content, blocks: [] };
    const node = content.content[index]!;
    if (node.type === 'heading') section = contentToText(node).trim().slice(0, 160) || 'Mục chưa đặt tên';
    const position = Y.createRelativePositionFromTypeIndex(element, 0, -1);
    blocks.push({ id: encodeBase64(Y.encodeRelativePosition(position)), index, section, node });
  }
  return { content, blocks };
}

export function snapshotMergeState(state: unknown) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, binary(state));
    return snapshot(doc);
  } finally {
    doc.destroy();
  }
}

const indices = (blocks: Block[]) => new Map(blocks.map(block => [block.id, block]));

function kind(base?: Block, source?: Block, target?: Block): MergeChange['kind'] | null {
  if (!base) return source ? 'added' : 'target';
  if (equal(source?.node, base.node)) return equal(target?.node, base.node) ? null : 'target';
  if (equal(source?.node, target?.node)) return 'same';
  if (equal(target?.node, base.node)) return source ? 'source' : 'removed';
  return 'conflict';
}

function canEdit(base?: DocumentContent, source?: DocumentContent, target?: DocumentContent) {
  return Boolean(base && source && target && ['paragraph', 'heading'].includes(base.type ?? '')
    && base.type === source.type && base.type === target.type
    && base.attrs?.level === source.attrs?.level && base.attrs?.level === target.attrs?.level);
}

// A unique topological order preserves all three sequences. Ambiguous insertion
// order or cycles require structural review, rather than arbitrary tie breaking.
function mergedOrder(base: Snapshot, source: Snapshot, target: Snapshot) {
  const nodes = new Map([...base.blocks, ...source.blocks, ...target.blocks].map(block => [block.id, new Set<string>()]));
  const indegree = new Map([...nodes.keys()].map(id => [id, 0]));
  for (const sequence of [base.blocks, source.blocks, target.blocks]) {
    for (let index = 1; index < sequence.length; index++) {
      const from = sequence[index - 1]!.id, to = sequence[index]!.id;
      if (!nodes.get(from)!.has(to)) {
        nodes.get(from)!.add(to); indegree.set(to, indegree.get(to)! + 1);
      }
    }
  }
  const ready = [...indegree.keys()].filter(id => indegree.get(id) === 0);
  const order: string[] = [];
  while (ready.length) {
    if (ready.length !== 1) return undefined;
    const id = ready.pop()!; order.push(id);
    for (const next of nodes.get(id)!) {
      indegree.set(next, indegree.get(next)! - 1);
      if (indegree.get(next) === 0) ready.push(next);
    }
  }
  return order.length === nodes.size ? order : undefined;
}

/** A whole-table editor replacement may recreate its top-level Yjs node.
 * Recover the logical review anchor only for one unambiguous, proven pure
 * permutation at the same index, with all other source anchors unchanged
 * and the original target table intact. No guesses for general replacement.
 */
function alignPermutedTable(base: Snapshot, source: Snapshot, target: Snapshot): Snapshot {
  if(base.blocks.length!==source.blocks.length)return source;
  const mismatch=base.blocks.filter((b,i)=>b.id!==source.blocks[i]?.id);
  if(mismatch.length!==1)return source;
  const original=mismatch[0]!,proposed=source.blocks[original.index];
  const current=target.blocks.find(b=>b.id===original.id);
  if(!proposed||!current||!equal(current.node,original.node)||!tablePermutation(original.node,proposed.node))return source;
  if(base.blocks.some(b=>b.id===proposed.id)||source.blocks.some(b=>b.id===original.id)||target.blocks.some(b=>b.id===proposed.id))return source;
  if(base.blocks.filter(b=>equal(b.node,original.node)).length!==1||source.blocks.filter(b=>equal(b.node,proposed.node)).length!==1||target.blocks.filter(b=>equal(b.node,original.node)).length!==1)return source;
  return {...source,blocks:source.blocks.map(b=>b.id===proposed.id?{...b,id:original.id}:b)};
}

export function planMerge(base: Snapshot, source: Snapshot, target: Snapshot): MergePlan {
  source=alignPermutedTable(base,source,target);
  const byBase = indices(base.blocks);
  const bySource = indices(source.blocks);
  const byTarget = indices(target.blocks);
  const ids = new Set([...byTarget.keys(), ...bySource.keys(), ...byBase.keys()]);
  const order = mergedOrder(base, source, target);
  let scoped = base.blocks.length > 0 && Boolean(order);
  const changes: MergeChange[] = [];
  for (const id of ids) {
    const original = byBase.get(id), proposed = bySource.get(id), current = byTarget.get(id);
    const change = kind(original, proposed, current);
    if (!change) continue;
    const reviewSectionSettings = [original?.node, proposed?.node, current?.node].every(node => node?.type === 'sectionBreak');
    // A proven pure permutation on an unchanged target table may be
    // explicitly reviewed as one atomic block. Concurrent table changes
    // still require structural review; do not infer cell-level intent.
    const reviewTableOrder=change==='source'&&Boolean(tablePermutation(original?.node,proposed?.node));
    // Linked chart source tables have a persistent ID. Permit an explicit
    // whole-block source choice only for an unchanged target and unique identity.
    // A concurrent table edit remains a manual structural conflict.
    const tableId=original?.node.attrs?.chartTableId;
    const reviewLinkedTable=change==='source'&&isChartTableId(tableId)
      &&[original,proposed,current].every(block=>block?.node.type==='table'&&block.node.attrs?.chartTableId===tableId)
      &&[base,source,target].every(snapshot=>snapshot.blocks.filter(block=>block.node.type==='table'&&block.node.attrs?.chartTableId===tableId).length===1);
    // Immutable-identity leaf blocks can be selected as a whole, never
    // synthesized from competing attributes. The shared anchor maps all
    // three versions; existing schema, asset-scope and exact readback guards
    // still run on commit. Custom edit remains restricted by canEdit.
    const reviewAtomicBlock=Boolean(original&&proposed&&current&&
      ['equationBlock','embeddedImage'].includes(original.node.type??'')&&
      original.node.type===proposed.node.type&&original.node.type===current.node.type&&
      [original,proposed,current].every(b=>!b.node.content?.length));
    // A stable tab may be explicitly reviewed as a whole body.
    // A changed title, rank, parent or identity remains structural/manual.
    const paneId=original?.node.attrs?.id;
    const reviewPane=typeof paneId==='string'&&[original,proposed,current].every(b=>
      b?.node.type==='documentPane'&&b.node.attrs?.id===paneId&&equal(b.node.attrs,original?.node.attrs))
      &&[base,source,target].every(s=>s.blocks.filter(b=>b.node.type==='documentPane'&&b.node.attrs?.id===paneId).length===1);
    // A source-only list edit can be applied as one anchored rich-text block.
    // Preserve nesting, numbering and marks; concurrent edits to the same list
    // still require structural review rather than replacing either branch.
    const reviewList=change==='source'&&Boolean(original&&proposed&&current&&
      ['orderedList','bulletList','taskList'].includes(original.node.type??'')&&
      original.node.type===proposed.node.type&&original.node.type===current.node.type);
    if ((change === 'source' || change === 'conflict') && proposed && current && !reviewSectionSettings && !reviewTableOrder && !reviewLinkedTable && !reviewAtomicBlock && !reviewPane && !reviewList
      && !canEdit(original?.node, proposed.node, current.node)) scoped = false;
    // Heading deletion can change the scope of all following paragraphs.
    if (original?.node.type === 'heading' && (!proposed || !current)) scoped = false;
    changes.push({
      id, kind: change, section: current?.section ?? proposed?.section ?? original?.section ?? 'Đầu tài liệu',
      baseIndex: original?.index, sourceIndex: proposed?.index, targetIndex: current?.index,
    });
  }
  // Some structural edits (including reordering) keep the same block text.
  if (!scoped && !changes.length) changes.push({ id: 'structure', kind: 'structure', section: 'Cấu trúc tài liệu' });
  const referenceWarnings=referenceMergeWarnings(base.content,source.content,target.content);
  return { mode: scoped ? 'sections' : 'manual', changes, algorithmVersion: 'structural-anchors-v2', ...(referenceWarnings.length?{referenceWarnings}:{}),
    order: scoped ? order!.map(id => ({ id, baseIndex: byBase.get(id)?.index, sourceIndex: bySource.get(id)?.index, targetIndex: byTarget.get(id)?.index })) : undefined };
}

export function applyMergeChoices(doc: Y.Doc, base: Snapshot, source: Snapshot, choices: MergeChoice[]) {
  const target = snapshot(doc);
  const plan = planMerge(base, source, target);
  if (plan.mode !== 'sections') throw new HttpError(409, 'Cấu trúc đã đổi. Hãy tải lại và dùng bản duyệt thủ công.');
  const selected = new Map(choices.map(choice => [choice.id, choice]));
  if (selected.size !== choices.length) throw new HttpError(400, 'Một đoạn chỉ được chọn một lần.');
  const decisions: NonNullable<MergeReceipt['decisions']> = [];

  for (const change of plan.changes) {
    if (!['source', 'conflict', 'added', 'removed'].includes(change.kind)) continue;
    const choice = selected.get(change.id);
    if (!choice) throw new HttpError(400, 'Hãy chọn cách xử lý cho từng đoạn đề xuất hoặc đang xung đột.');
    selected.delete(change.id);
    const index = change.targetIndex ?? change.sourceIndex ?? change.baseIndex!;
    const current = target.content.content?.[change.targetIndex ?? -1];
    decisions.push({ section: change.section, index, action: choice.action });
    if (choice.action === 'edit') {
      const next = validateContent({ type: 'doc', content: [choice.content] }).content?.[0];
      if (!next || !canEdit(current, next, current)) throw new HttpError(400, 'Đoạn chỉnh tay phải giữ loại đoạn và cấp tiêu đề ban đầu.');
    }
  }
  if (selected.size) throw new HttpError(400, 'Có lựa chọn nằm ngoài các đoạn cần duyệt.');
  const entries = resolveMergePlan(plan, source.content, target.content, choices, true);
  const expected = validateContent({ type: 'doc', content: entries.map(entry => entry.node) });
  if(newBrokenReferences(source.content,target.content,expected).length)throw new HttpError(409,'Kết quả hợp nhất tạo liên kết mất đích mới. Hãy giữ dấu trang hoặc sửa tham chiếu trước khi duyệt.');
  const changed = !equal(target.content, expected);
  if (changed) patchMergeStructure(doc, entries);
  const result = snapshot(doc);
  if (!equal(result.content, expected) || entries.some((entry, index) => entry.targetIndex !== undefined && result.blocks[index]?.id !== target.blocks[entry.targetIndex]?.id)) {
    throw new HttpError(400, 'Không thể áp dụng chính xác các đoạn đã chọn.');
  }
  return { decisions, changed };
}

import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { createYDoc, patchMergeBlocks, readContent, validateContent, type DocumentContent } from '@converge/shared';
import { snapshotMergeState } from '../../apps/server/src/merge/section-plan.js';

export type Operation = { kind: 'INSERT' | 'DELETE' | 'UPDATE'; index: number; before?: DocumentContent; after?: DocumentContent };
export type Sample = {
  schemaVersion: 1; id: string; documentFamily: string; scenarioFamily: string; template: string;
  split: 'train' | 'calibration' | 'validation' | 'holdout'; category: string;
  origin: 'synthetic'; humanReviewed: false; language: 'vi';
  base: DocumentContent; source: DocumentContent; target: DocumentContent;
  sourceOperations: Operation[]; targetOperations: Operation[];
  acceptableResults: DocumentContent[]; expectedDecision: 'COMPOSE' | 'REVIEW_REQUIRED';
};
const p = (text: string): DocumentContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const doc = (blocks: DocumentContent[]) => validateContent({ type: 'doc', content: blocks });

// Original synthetic text, no private documents. Whole document families stay together.
// The same operation classes intentionally recur; this is NOT an unseen-operation test.
const families = [
  ['Nhóm đọc phản hồi của sinh viên.', 'Mỗi phản hồi được phân vào một chủ đề.', 'Báo cáo giữ các trích dẫn đã được phép.'],
  ['Ứng dụng lưu bản nháp trên thiết bị.', 'Khi có mạng, bản nháp được gửi lên máy chủ.', 'Giao diện phân biệt lưu cục bộ và lưu máy chủ.'],
  ['Nhóm khảo sát thói quen đi xe buýt.', 'Phiếu hỏi ghi tuyến đường và giờ khởi hành.', 'Kết quả được tổng hợp theo tuyến.'],
  ['Thư viện lập danh mục sách cũ.', 'Người phụ trách kiểm tra tác giả và năm xuất bản.', 'Sách hư hỏng được ghi vào sổ riêng.'],
  ['Nhóm thử nghiệm chức năng đăng nhập.', 'Mỗi ca kiểm thử có đầu vào và kết quả mong đợi.', 'Lỗi được ghi kèm bước tái hiện.'],
  ['Hợp tác xã theo dõi chất lượng nước.', 'Mẫu được lấy tại đầu nguồn và cuối nguồn.', 'Biên bản ghi điều kiện thời tiết.'],
  ['Nhóm chuẩn bị buổi giới thiệu sản phẩm.', 'Tài liệu trình bày vấn đề và cách sử dụng.', 'Người tham dự có thể đặt câu hỏi sau demo.'],
  ['Tổ biên tập rà soát bài viết.', 'Các nguồn trích dẫn được kiểm tra độc lập.', 'Tác giả duyệt bản cuối trước khi công bố.'],
  ['Phòng thí nghiệm lưu lịch sử thiết bị.', 'Kỹ thuật viên ghi từng lần hiệu chuẩn.', 'Thiết bị lỗi được tách khỏi hệ thống.'],
  ['Nhóm thiết kế bảng hướng dẫn.', 'Biểu tượng đi kèm chú thích tiếng Việt.', 'Bản in được thử với người sử dụng.'],
  ['Dự án xây dựng kho học liệu.', 'Giảng viên kiểm tra quyền sử dụng tài liệu.', 'Mỗi mục có mô tả và đường dẫn gốc.'],
  ['Nhóm ghi nhận nhu cầu tiếp cận.', 'Phiên phỏng vấn có người hỗ trợ khi cần.', 'Bản ghi được ẩn thông tin nhận diện.'],
  ['Bảo tàng cập nhật hồ sơ hiện vật.', 'Nguồn gốc hiện vật được đối chiếu với sổ lưu.', 'Các giả thuyết được ghi riêng với dữ kiện.'],
  ['Đội hỗ trợ tiếp nhận yêu cầu.', 'Mỗi yêu cầu có mức ưu tiên và người xử lý.', 'Khách hàng xác nhận khi vấn đề được giải quyết.'],
  ['Trung tâm theo dõi lớp học.', 'Giáo viên ghi nhận tiến độ theo tuần.', 'Báo cáo dành một mục cho khó khăn của học viên.'],
  ['Nhóm xây dựng lịch chăm sóc cây.', 'Mỗi khu vực có loại đất và lượng nước riêng.', 'Người phụ trách kiểm tra tình trạng lá.'],
  ['Ban tổ chức chuẩn bị hội thảo.', 'Diễn giả gửi bản tóm tắt trước chương trình.', 'Tài liệu phát hành có ghi phiên bản.'],
  ['Đơn vị vận hành kiểm tra bản sao lưu.', 'Dữ liệu phục hồi được đối chiếu với mốc đã lưu.', 'Kết quả kiểm tra được ghi trong biên bản.'],
  ['Nhóm nghiên cứu lập bản đồ tiếng ồn.', 'Điểm đo được chọn theo loại đường.', 'Báo cáo nêu rõ giới hạn của phép đo.'],
  ['Tổ dân phố ghi nhận kiến nghị.', 'Mỗi kiến nghị được chuyển đến người phụ trách.', 'Tiến độ giải quyết được thông báo định kỳ.'],
];

export function applyOperations(base: DocumentContent, operations: Operation[]) {
  const blocks = structuredClone(base.content!);
  for (const op of operations) {
    if (op.index < 0 || op.index > blocks.length) throw new Error('Invalid operation index');
    if (op.kind !== 'INSERT' && JSON.stringify(blocks[op.index]) !== JSON.stringify(op.before)) throw new Error('Invalid before image');
    if (op.kind === 'INSERT') blocks.splice(op.index, 0, op.after!);
    else if (op.kind === 'DELETE') blocks.splice(op.index, 1);
    else blocks[op.index] = op.after!;
  }
  return doc(blocks);
}

export function generateSamples(): Sample[] {
  return families.flatMap((texts, family) => {
    const base = doc(texts.map(p)), blocks = base.content!;
    const insert: Operation = { kind: 'INSERT', index: 1, after: p('Ghi chú bổ sung: ' + texts[0]) };
    const update: Operation = { kind: 'UPDATE', index: 0, before: blocks[0], after: p(texts[0] + ' Hai thành viên đối chiếu độc lập.') };
    const targetUpdate: Operation = { kind: 'UPDATE', index: 2, before: blocks[2], after: p(texts[2] + ' Người phụ trách lưu biên bản xác nhận.') };
    const remove: Operation = { kind: 'DELETE', index: 1, before: blocks[1] };
    const formatted = structuredClone(blocks[0]!); formatted.content![0]!.marks = [{ type: 'bold' }];
    const specs: { category: string; source: Operation[]; target: Operation[]; expected: DocumentContent[] | null }[] = [
      { category: 'source_insert', source: [insert], target: [], expected: [blocks[0]!, insert.after!, blocks[1]!, blocks[2]!] },
      { category: 'source_update', source: [update], target: [], expected: [update.after!, blocks[1]!, blocks[2]!] },
      { category: 'source_delete', source: [remove], target: [], expected: [blocks[0]!, blocks[2]!] },
      { category: 'independent', source: [insert], target: [targetUpdate], expected: [blocks[0]!, insert.after!, blocks[1]!, targetUpdate.after!] },
      { category: 'identical', source: [update], target: [update], expected: [update.after!, blocks[1]!, blocks[2]!] },
      { category: 'format', source: [{ ...update, after: formatted }], target: [targetUpdate], expected: [formatted, blocks[1]!, targetUpdate.after!] },
      { category: 'delete_update', source: [remove], target: [{ kind: 'UPDATE', index: 1, before: blocks[1], after: p(texts[1] + ' Cần giữ minh chứng.') }], expected: null },
      { category: 'numeric_conflict', source: [{ ...update, after: p(texts[0] + ' Giới hạn là 20 người.') }], target: [{ ...update, after: p(texts[0] + ' Giới hạn là 50 người.') }], expected: null },
    ];
    return specs.map(spec => ({ schemaVersion: 1, id: `CMB-${family}-${spec.category}`, documentFamily: `doc-${family}`,
      scenarioFamily: `scenario-${family}`, template: `template-${family}`,
      split: family < 12 ? 'train' : family < 14 ? 'calibration' : family < 16 ? 'validation' : 'holdout',
      category: spec.category, origin: 'synthetic', humanReviewed: false, language: 'vi',
      base, source: applyOperations(base, spec.source), target: applyOperations(base, spec.target),
      sourceOperations: spec.source, targetOperations: spec.target,
      acceptableResults: spec.expected ? [doc(spec.expected)] : [], expectedDecision: spec.expected ? 'COMPOSE' : 'REVIEW_REQUIRED',
    } as Sample));
  });
}

export function materialize(row: Sample) {
  const base = createYDoc(row.base), source = new Y.Doc(), target = new Y.Doc();
  Y.applyUpdate(source, Y.encodeStateAsUpdate(base)); Y.applyUpdate(target, Y.encodeStateAsUpdate(base));
  function apply(doc: Y.Doc, operations: Operation[]) {
    for (const op of operations) {
      const fragment = doc.getXmlFragment('content');
      if (op.kind === 'UPDATE') patchMergeBlocks(doc, [[op.index, op.after!]]);
      else if (op.kind === 'DELETE') fragment.delete(op.index, 1);
      else {
        const temporary = createYDoc({ type: 'doc', content: [op.after!] });
        try { fragment.insert(op.index, [temporary.getXmlFragment('content').get(0).clone()]); }
        finally { temporary.destroy(); }
      }
    }
  }
  try {
    apply(source, row.sourceOperations); apply(target, row.targetOperations);
    if (JSON.stringify(validateContent(readContent(source))) !== JSON.stringify(row.source) || JSON.stringify(validateContent(readContent(target))) !== JSON.stringify(row.target)) throw new Error('CRDT operation replay mismatch');
    return { base: snapshotMergeState(Y.encodeStateAsUpdate(base)), source: snapshotMergeState(Y.encodeStateAsUpdate(source)), target: snapshotMergeState(Y.encodeStateAsUpdate(target)) };
  } finally { base.destroy(); source.destroy(); target.destroy(); }
}

export function validateSamples(rows: Sample[]) {
  const ids = new Set<string>(), signatures = new Set<string>();
  const groups = new Map<string, string>();
  for (const row of rows) {
    if (row.schemaVersion !== 1 || row.origin !== 'synthetic' || row.humanReviewed !== false || !['train', 'calibration', 'validation', 'holdout'].includes(row.split) || !row.id || !row.documentFamily || !row.scenarioFamily || !row.template) throw new Error('Invalid sample schema');
    if (ids.has(row.id)) throw new Error('Duplicate ID'); ids.add(row.id);
    const signature = hash(JSON.stringify([row.base, row.source, row.target]));
    if (signatures.has(signature)) throw new Error('Duplicate input'); signatures.add(signature);
    for (const field of ['documentFamily', 'scenarioFamily', 'template'] as const) {
      const key = field + ':' + row[field], split = groups.get(key);
      if (split && split !== row.split) throw new Error('Group leakage'); groups.set(key, row.split);
    }
    for (const value of [row.base, row.source, row.target, ...row.acceptableResults]) validateContent(value);
    if (JSON.stringify(applyOperations(row.base, row.sourceOperations)) !== JSON.stringify(row.source) || JSON.stringify(applyOperations(row.base, row.targetOperations)) !== JSON.stringify(row.target)) throw new Error('Operation mismatch');
    if ((row.expectedDecision === 'COMPOSE') !== Boolean(row.acceptableResults.length)) throw new Error('Invalid oracle label');
    materialize(row);
  }
  return { total: rows.length, humanReviewed: 0, origin: 'synthetic', categories: Object.fromEntries([...new Set(rows.map(row => row.category))].map(category => [category, rows.filter(row => row.category === category).length])), splits: Object.fromEntries(['train', 'calibration', 'validation', 'holdout'].map(split => [split, rows.filter(row => row.split === split).length])) };
}

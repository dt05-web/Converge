import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { HttpError } from './security.js';

const worker = fileURLToPath(new URL('../moc1/worker.py', import.meta.url));
const resultSchema = z.object({
  suggestion: z.string().trim().max(24_000).nullable(),
  reason: z.string().trim().min(1).max(800),
  evidence: z.array(z.string().min(1).max(1200)).max(8),
  orderPreviews: z.object({ sourceFirst: z.string().min(1).max(16_000), targetFirst: z.string().min(1).max(16_000) }).optional(),
}).strict();
const maxOutput = 128 * 1024;
let running = 0;

function execute(python: string, input: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['-B', worker], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        OPENBLAS_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
      },
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 10_000);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutput) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => { /* The exit status handles a closed pipe. */ });
    child.on('error', () => {
      clearTimeout(timer);
      reject(new HttpError(503, 'Máy chủ chưa chạy được Python cho Mốc 1.'));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) reject(new HttpError(504, 'Mốc 1 xử lý quá lâu. Bạn có thể duyệt hoặc chỉnh tay.'));
      else if (size > maxOutput) reject(new HttpError(502, 'Kết quả Mốc 1 vượt giới hạn.'));
      else if (code !== 0) reject(new HttpError(503, 'Mốc 1 chưa chạy được. Kiểm tra Python, NumPy và tệp mô hình.'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input, 'utf8');
  });
}

export async function suggestWithMoc1(
  python: string,
  input: { base: string; source: string; target: string },
  scope: 'paragraph' | 'document',
) {
  if (running >= 2) throw new HttpError(429, 'Mốc 1 đang xử lý yêu cầu khác. Hãy thử lại sau.');
  running++;
  try {
    const output = await execute(python, JSON.stringify(input));
    const result = resultSchema.parse(JSON.parse(output.toString('utf8')));
    if (scope === 'document') return result;
    const { reason, evidence } = result;
    const suggestion = result.suggestion?.replace(/[\r\n]+/gu, ' ');
    if (suggestion && suggestion.length > 2400) {
      return { suggestion: null, reason: 'Bản đề xuất dài hơn giới hạn của một đoạn. Hãy đối chiếu ba bản để chỉnh tay.', evidence };
    }
    return { suggestion: suggestion || null, reason, evidence };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'Chưa nhận được đề xuất hợp lệ từ Mốc 1.');
  } finally {
    running--;
  }
}

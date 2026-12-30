"use client";
import { useId, useRef, useState } from "react";
import * as Y from "yjs";
import { decodeBase64, encodeBase64 } from "@converge/shared";
import { CheckCircle2, Download, FlaskConical, Play, RotateCcw } from "lucide-react";
import { downloadFile, type User } from "@/lib/api";
import { useAuth } from "@/lib/use-auth";
import { Shell } from "@/components/shell";
import { TrainingLabEntry } from "@/components/training-lab";
import { Loading, Notice } from "@/components/ui";

import { FieldError, integerFieldError } from "@/components/field-validation";

type Scenario = "partition" | "reorder";
type TraceEvent = { kind: "edit" | "deliver"; from: number; to: number; update: string; label: string };
type RunRecord = { version: 1; scenario: Scenario; clients: number; seed: number; operations: number; initialState: string; events: TraceEvent[]; expectedTokens: string[]; results: { converged: boolean; preserved: number; expected: number; texts: string[]; transmittedBytes: number } };
type ReplicaView = { name: string; text: string; disconnected: boolean };
const clientName = (index: number) => `Máy ${String.fromCharCode(65 + index)}`;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 45));
function randomGenerator(seed: number) { let state = seed >>> 0; return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; }; }

function LabWorkspace({ user }: { user: User }) {
  const [scenario, setScenario] = useState<Scenario>("partition");
  const [clients, setClients] = useState(3);
  const [seed, setSeed] = useState("42");
  const [operations, setOperations] = useState("3");
  const [busy, setBusy] = useState(false);
  const [replicas, setReplicas] = useState<ReplicaView[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [result, setResult] = useState<RunRecord | null>(null);
  const [error, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const fieldId = useId();
  const validation = {
    scenario: scenario === "partition" || scenario === "reorder" ? "" : "Chọn một kịch bản hợp lệ.",
    clients: [2, 3, 5].includes(clients) ? "" : "Chọn 2, 3 hoặc 5 bản sao.",
    operations: integerFieldError(operations, "Số đoạn chèn mỗi máy", 1, 5),
    seed: integerFieldError(seed, "Seed xáo trộn", 0, 2147483647),
  };
  const fieldErrors = attempted ? validation : { scenario: "", clients: "", operations: "", seed: "" };
  const logRef = useRef<HTMLDivElement>(null);
  function log(message: string) { setLogs(current => [...current, message]); requestAnimationFrame(() => { logRef.current?.scrollTo(0, logRef.current.scrollHeight); }); }
  function renderReplicas(docs: Y.Doc[], partitioned = -1) { setReplicas(docs.map((doc, index) => ({ name: clientName(index), text: doc.getText("lab").toString(), disconnected: index === partitioned }))); }
  async function run(replay?: RunRecord) {
    if (busy) return;
    if (!replay) {
      setAttempted(true);
      if (Object.values(validation).some(Boolean)) return;
    }
    setBusy(true); setError(""); setLogs([]); setResult(null);
    const docs: Y.Doc[] = [];
    try {
      const count = replay?.clients || clients;
      const runSeed = replay?.seed ?? Number(seed);
      const runScenario = replay?.scenario || scenario;
      const runOperations = replay?.operations ?? Number(operations);
      for (let index = 0; index < count; index++) docs.push(new Y.Doc());
      let initialState: string;
      if (replay) initialState = replay.initialState;
      else { const initial = new Y.Doc(); initial.getText("lab").insert(0, "Bản nháp chung.\n"); initialState = encodeBase64(Y.encodeStateAsUpdate(initial)); initial.destroy(); }
      for (const doc of docs) Y.applyUpdate(doc, decodeBase64(initialState));
      const events: TraceEvent[] = [];
      const expectedTokens: string[] = replay ? replay.expectedTokens : [];
      let transmittedBytes = 0;
      renderReplicas(docs); log(`${replay ? "PHÁT LẠI" : "BẮT ĐẦU"} · ${count} bản sao · seed ${runSeed}`);
      async function applyEvent(event: TraceEvent) {
        Y.applyUpdate(docs[event.to], decodeBase64(event.update));
        events.push(event);
        if (event.kind === "deliver") transmittedBytes += decodeBase64(event.update).byteLength;
        log(`${String(events.length).padStart(3, "0")} ${event.label}`);
        renderReplicas(docs, !replay && runScenario === "partition" ? count - 1 : -1);
        await pause();
      }
      if (replay) { for (const event of replay.events) await applyEvent(event); }
      else {
        const random = randomGenerator(runSeed);
        const updates: { from: number; update: string }[] = [];
        const partitioned = runScenario === "partition" ? count - 1 : -1;
        if (partitioned >= 0) log(`NGẮT KẾT NỐI · ${clientName(partitioned)} tiếp tục chỉnh sửa độc lập.`);
        for (let round = 0; round < runOperations; round++) {
          for (let from = 0; from < count; from++) {
            const token = `[${String.fromCharCode(65 + from)}-${round + 1}]`;
            expectedTokens.push(token);
            let bytes: Uint8Array | undefined;
            const capture = (update: Uint8Array) => { bytes = update; };
            docs[from].on("update", capture);
            const text = docs[from].getText("lab");
            text.insert(text.length, ` ${token}`);
            docs[from].off("update", capture);
            if (!bytes) throw new Error("Không ghi nhận được cập nhật thử nghiệm.");
            const update = encodeBase64(bytes);
            updates.push({ from, update });
            const event: TraceEvent = { kind: "edit", from, to: from, update, label: `${clientName(from)} chèn ${token}` };
            events.push(event); log(`${String(events.length).padStart(3, "0")} ${event.label}`); renderReplicas(docs, partitioned); await pause();
            if (runScenario === "partition" && from !== partitioned) {
              for (let to = 0; to < count; to++) if (to !== from && to !== partitioned) await applyEvent({ kind: "deliver", from, to, update, label: `${clientName(from)} → ${clientName(to)}` });
            }
          }
        }
        if (runScenario === "reorder") {
          log("TRUYỀN LẠI · Đảo thứ tự cập nhật theo seed; gửi lặp một phần cập nhật.");
          const shuffled = [...updates];
          for (let index = shuffled.length - 1; index > 0; index--) { const other = Math.floor(random() * (index + 1)); [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]]; }
          for (const update of shuffled) for (let to = 0; to < count; to++) if (to !== update.from) {
            await applyEvent({ kind: "deliver", from: update.from, to, update: update.update, label: `${clientName(update.from)} → ${clientName(to)} · thứ tự giả lập` });
            if (random() < .35) await applyEvent({ kind: "deliver", from: update.from, to, update: update.update, label: `${clientName(update.from)} → ${clientName(to)} · cập nhật lặp` });
          }
        } else {
          log(`KẾT NỐI LẠI · ${clientName(partitioned)} trao đổi trạng thái còn thiếu.`);
          for (let from = 0; from < count; from++) for (let to = 0; to < count; to++) if (to !== from) {
            const delta = Y.encodeStateAsUpdate(docs[from], Y.encodeStateVector(docs[to]));
            await applyEvent({ kind: "deliver", from, to, update: encodeBase64(delta), label: `${clientName(from)} → ${clientName(to)} · trao đổi phần thiếu` });
          }
        }
      }
      renderReplicas(docs);
      const texts = docs.map(doc => doc.getText("lab").toString());
      const converged = texts.every(text => text === texts[0]);
      const preserved = expectedTokens.filter(token => texts.every(text => text.includes(token))).length;
      const record: RunRecord = { version: 1, scenario: runScenario, clients: count, seed: runSeed, operations: runOperations, initialState, events, expectedTokens, results: { converged, preserved, expected: expectedTokens.length, texts, transmittedBytes } };
      setResult(record);
      log(`KẾT THÚC · Hội tụ: ${converged ? "có" : "không"} · Bảo toàn ${preserved}/${expectedTokens.length} đoạn chèn độc lập.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Không chạy được mô phỏng."); }
    finally { for (const doc of docs) doc.destroy(); setBusy(false); }
  }
  return <Shell user={user}><main className="lab-page"><TrainingLabEntry /><div className="page-intro"><div><h1>Phòng thí nghiệm</h1><p>Theo dõi các bản sao hội tụ qua những tình huống gián đoạn.</p></div><FlaskConical size={35} strokeWidth={1.2} color="#8da783" /></div><Notice tone="info">Mô phỏng Yjs chạy riêng trong trình duyệt, không thay đổi tài liệu và không gây sự cố cho dịch vụ thật. Kết quả này kiểm tra hội tụ nội dung; không phải phép đo độ trễ hay tải máy chủ production.</Notice>{error && <Notice>{error}</Notice>}<div className="lab-grid"><div><section className="lab-panel"><h2>Mô phỏng hội tụ CRDT</h2><p>Mỗi máy mô phỏng có một Y.Doc độc lập. Cập nhật được ghi lại dưới dạng nhị phân để có thể phát lại chính xác.</p><div className="lab-controls"><button className="button primary small" disabled={busy} onClick={() => void run()}><Play size={15} />{busy ? "Đang chạy…" : "Chạy kịch bản"}</button><button className="button secondary small" disabled={busy || !result} onClick={() => result && void run(result)}><RotateCcw size={15} />Phát lại</button><button className="button ghost small" disabled={busy || !result} onClick={() => result && downloadFile(`converge-lab-${result.seed}.json`, JSON.stringify(result, null, 2), "application/json")}><Download size={15} />Xuất JSON</button></div>{replicas.length ? <div className="replica-grid">{replicas.map(replica => <article className="replica-card" key={replica.name}><header><strong>{replica.name}</strong><span className={`badge ${replica.disconnected ? "badge-orange" : "badge-green"}`}>{replica.disconnected ? "Tách mạng" : "Bản sao"}</span></header><pre>{replica.text}</pre></article>)}</div> : <div className="compact-empty"><FlaskConical size={29} /><h3>Sẵn sàng cho lần chạy đầu tiên</h3><p>Chọn một kịch bản và nhấn “Chạy kịch bản”.</p></div>}{result && <><div className="lab-run-status"><CheckCircle2 size={16} />Đã hoàn thành phép thử trên {result.clients} bản sao.</div><div className="lab-metrics"><div className="lab-metric"><span>Nội dung hội tụ</span><strong>{result.results.converged ? "Có" : "Không"}</strong></div><div className="lab-metric"><span>Đoạn chèn được giữ</span><strong>{result.results.preserved}/{result.results.expected}</strong></div><div className="lab-metric"><span>Payload đã truyền</span><strong>{(result.results.transmittedBytes / 1024).toFixed(1)} KB</strong></div></div></>}</section><section className="lab-panel" style={{ marginTop: 20 }}><h2>Nhật ký lần chạy</h2><p>Ghi nhận thao tác chèn, thứ tự chuyển cập nhật và kết quả cuối.</p><div className="lab-log" ref={logRef} role="log" aria-label="Nhật ký mô phỏng">{logs.length ? logs.map((line, index) => <div key={index}>{line}</div>) : "Chưa có sự kiện. Nhật ký sẽ xuất hiện khi bắt đầu chạy."}</div></section></div><aside className="lab-panel lab-config"><h2>Cấu hình phép thử</h2>
    <label>Kịch bản
      <select aria-label="Kịch bản" value={scenario} onChange={event => setScenario(event.target.value as Scenario)} disabled={busy}
        aria-invalid={Boolean(fieldErrors.scenario)} aria-describedby={fieldErrors.scenario ? `${fieldId}-scenario` : undefined}>
        <option value="partition">Tách mạng &amp; kết nối lại</option><option value="reorder">Đảo thứ tự &amp; gửi lặp</option>
      </select>
      <FieldError id={`${fieldId}-scenario`} message={fieldErrors.scenario} />
    </label>
    <label>Số bản sao
      <select aria-label="Số bản sao" value={clients} onChange={event => setClients(Number(event.target.value))} disabled={busy}
        aria-invalid={Boolean(fieldErrors.clients)} aria-describedby={fieldErrors.clients ? `${fieldId}-clients` : undefined}>
        {[2, 3, 5].map(count => <option key={count} value={count}>{count} bản sao</option>)}
      </select>
      <FieldError id={`${fieldId}-clients`} message={fieldErrors.clients} />
    </label>
    <label>Số đoạn chèn mỗi máy
      <input aria-label="Số đoạn chèn mỗi máy" inputMode="numeric" value={operations} onChange={event => setOperations(event.target.value)}
        disabled={busy} aria-invalid={Boolean(fieldErrors.operations)} aria-describedby={fieldErrors.operations ? `${fieldId}-operations` : undefined} />
      <FieldError id={`${fieldId}-operations`} message={fieldErrors.operations} />
    </label>
    <label>Seed xáo trộn
      <input aria-label="Seed xáo trộn" inputMode="numeric" value={seed} onChange={event => setSeed(event.target.value)}
        disabled={busy} aria-invalid={Boolean(fieldErrors.seed)} aria-describedby={fieldErrors.seed ? `${fieldId}-seed` : undefined} />
      <FieldError id={`${fieldId}-seed`} message={fieldErrors.seed} />
    </label><p>Phát lại dùng đúng dữ liệu cập nhật của lần chạy trước. Seed điều khiển thứ tự truyền trong kịch bản đảo thứ tự.</p><div className="lab-method"><h3>Điều kiện đánh giá</h3><p>Hội tụ khi văn bản của tất cả bản sao giống nhau sau khi nhận đủ cập nhật. Bảo toàn được kiểm tra bằng các đoạn chèn có định danh riêng, không có thao tác xóa có chủ đích.</p><p>Payload chỉ tính dữ liệu cập nhật Yjs được truyền trong mô phỏng; không gồm WebSocket, bắt tay, mã hóa hoặc lưu lượng nền.</p></div></aside></div></main></Shell>;
}

export default function LabPage() {
  const { user, loading, error } = useAuth();
  if (loading) return <Loading />;
  if (!user) return error ? <main className="standalone-error"><Notice>{error}</Notice></main> : <Loading label="Đang chuyển đến trang đăng nhập…" />;
  return <LabWorkspace user={user} />;
}

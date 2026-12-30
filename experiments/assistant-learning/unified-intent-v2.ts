import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {fitLogistic,predictLogit,calibrate,sigmoid,type Logistic,type Example} from '../arsm/learning.js';
import {routeTasks} from '../../apps/server/src/assistant/router.js';
const root=fileURLToPath(new URL('./',import.meta.url));
const corpus={
  "GENERAL": [
    "Bạn khỏe không?",
    "Xin chào trợ lý!",
    "Cảm ơn nhé",
    "Giải thích sự khác nhau giữa TCP và UDP",
    "Python là gì?",
    "Mình nên học lập trình từ đâu?",
    "Tại sao trời có mưa?",
    "Bạn có thể giúp mình những gì?",
    "Không cần đọc bản thảo, nói về cách quản lý thời gian",
    "Chỉ hỏi kiến thức chung: mạng LAN hoạt động ra sao",
    "Chào buổi sáng!",
    "Cho ví dụ về đệ quy trong lập trình",
    "Hello, bạn làm được gì?",
    "Khái niệm cơ sở dữ liệu quan hệ là gì?",
    "chao ban",
    "Hôm nay mình muốn tìm hiểu về Docker",
    "Không cần dùng tài liệu: cho mình biết thuật toán sắp xếp hoạt động thế nào",
    "Cảm ơn vì đã giúp mình"
  ],
  "READ": [
    "Trong tài liệu này tác giả chọn phương pháp nào?",
    "Cho mình xem đoạn nêu phạm vi nghiên cứu",
    "Tóm tắt chương mở đầu",
    "Liệt kê ý chính của bản thảo",
    "Theo báo cáo, thời gian thử nghiệm bao lâu?",
    "Đọc phần kết luận và nói ngắn gọn nội dung",
    "Tìm vị trí mô tả quyền của quản trị viên",
    "Chương ba có nhắc đến giới hạn nào?",
    "Trích nguyên văn định nghĩa trong mục 2",
    "Tài liệu ghi những kết quả nào về hiệu năng?",
    "Đọc nội dung trên rồi cho biết mục đích chính",
    "Rút ra các luận điểm của toàn bài",
    "Trong phần phương pháp có những bước gì?",
    "Gom ý chính của tài liệu thành bản tóm lược",
    "Ở đâu bản thảo nêu đối tượng khảo sát?",
    "Kết quả đo trong bảng này là bao nhiêu?",
    "tom tat chuong nay giup minh",
    "Dựa trên phần thiết kế, giải pháp gồm những thành phần nào?"
  ],
  "EDIT": [
    "Viết lại câu đã bôi đen cho dễ hiểu",
    "Chỉnh đoạn này theo giọng văn học thuật",
    "Sửa chính tả và dấu câu vùng chọn",
    "Rút gọn đoạn văn nhưng giữ số liệu",
    "Dịch phần vừa chọn sang tiếng Anh",
    "Viết tiếp một câu sau đoạn hiện tại",
    "Mở rộng lời giải thích này từ dữ kiện có sẵn",
    "Đổi thời hạn trong vùng chọn thành 14 ngày",
    "Bỏ các khoảng trắng lặp trong đoạn",
    "Diễn đạt câu cuối tự nhiên hơn",
    "Chuyển ngữ đoạn được chọn sang tiếng Việt",
    "Làm câu này bớt rườm rà",
    "Trau chuốt phần mở đầu đang bôi đen",
    "Nối tiếp đoạn dang dở bằng một câu",
    "viet lai doan nay cho hay hon",
    "Thay cụm từ trong đoạn chọn bằng cách diễn đạt trang trọng hơn",
    "Rà ngữ pháp rồi sửa trực tiếp câu được chọn",
    "Giữ nguyên ý nhưng làm đoạn hiện tại súc tích"
  ],
  "DRAFT": [
    "Tạo bản nháp lời cảm ơn",
    "Soạn một bài giới thiệu dự án từ ghi chú",
    "Lập dàn ý cho báo cáo thực tập",
    "Gợi ý tên cho chương nghiên cứu",
    "Tạo bảng tổng hợp yêu cầu từ nội dung",
    "Viết một bản đề cương mới để tham khảo",
    "Đề xuất tiêu đề phù hợp với chủ đề này",
    "Cho tôi một mẫu email gửi nhóm",
    "Phác thảo kế hoạch khảo sát",
    "Soạn bản mẫu biên bản họp chưa điền dữ liệu",
    "Cho một khung báo cáo nghiệm thu để sao chép",
    "Tạo danh sách đề mục dự kiến",
    "Tạo một bảng Markdown từ các dữ kiện được cung cấp",
    "Đặt tên cho bài tiểu luận",
    "lap dan y bai bao cao",
    "Viết một bản nháp phần lý do chọn đề tài, chưa sửa tài liệu",
    "Đề xuất vài tiêu đề cho nghiên cứu này",
    "Soạn mẫu kế hoạch triển khai để tôi tham khảo"
  ],
  "ANALYZE": [
    "Tìm mâu thuẫn giữa hai chương",
    "Kiểm tra xem kết luận có đủ bằng chứng không",
    "Rà soát tài liệu để tìm lỗi logic",
    "Phân tích sự nhất quán của các số liệu",
    "Chỉ ra đoạn nào thiếu dẫn chứng",
    "So sánh quy định ở các mục có xung đột không",
    "Đánh giá bố cục lập luận của báo cáo",
    "Phát hiện số liệu sai chủ thể trong bản thảo",
    "Kiểm tra liên kết giữa yêu cầu và ca thử",
    "Tìm nội dung lặp lại mà chưa cần sửa",
    "Các kết luận có vượt quá phạm vi thực nghiệm không?",
    "Rà soát điều kiện áp dụng giữa các phần",
    "Đọc bài rồi đánh giá chỗ cần bổ sung bằng chứng",
    "Tìm quy định trái nhau trong tài liệu",
    "kiem tra mau thuan so lieu giua cac chuong",
    "Có lập luận nào trong bài chưa được chứng minh không?",
    "Chỉ ra chỗ nhầm lẫn giữa thiết kế và kết quả thực tế",
    "Đối chiếu các chương xem cùng một thuật ngữ có được dùng nhất quán"
  ],
  "MERGE": [
    "Hỗ trợ hợp nhất hai nhánh tài liệu",
    "Gộp thay đổi độc lập từ bản nguồn và đích",
    "Đề xuất cách xử lý xung đột nhánh phụ",
    "Cả hai bản cùng sửa một đoạn, hãy phân tích merge",
    "So sánh bản gốc với hai phiên bản cạnh tranh",
    "Giữ cả hai bổ sung khi hợp nhất nếu an toàn",
    "Nhánh A và B có thay đổi trái nhau, cần lựa chọn",
    "Xem các phương án gộp nhánh mà không tự áp dụng",
    "Rà soát nội dung bị mất sau khi merge",
    "Tạo đề xuất hợp nhất từ base source target",
    "Giải quyết xung đột giữa hai phiên bản tài liệu",
    "Hai người offline sửa cùng đoạn, nên gộp nhánh ra sao?",
    "Cho phương án hòa giải thay đổi của hai nhánh",
    "Kiểm tra bản hợp nhất có giữ đủ chỉnh sửa không",
    "hop nhat nhanh phu vao nhanh chinh",
    "Hai thành viên thay cùng một câu theo hai cách, đề xuất bản gộp",
    "Xem xét khác biệt giữa bản nguồn và đích trước khi gộp",
    "Cần duyệt phương án merge khi hai nhánh đều sửa số liệu"
  ],
  "CLARIFY": [
    "Làm đi",
    "Cái đó",
    "Sửa giúp",
    "Thế nào?",
    "Tiếp tục",
    "Cái này sao?",
    "Chỉnh cho đúng",
    "Làm tốt hơn",
    "Xử lý",
    "Bạn hiểu ý tôi không?",
    "Như vậy được chưa?",
    "Tôi muốn khác",
    "Cần thay đổi",
    "Làm lại cái kia",
    "lam tiep",
    "Sửa chỗ đó đi",
    "Chọn cái thứ hai",
    "Giúp tôi với"
  ]
} as const;

type Intent=keyof typeof corpus;
type Split='train'|'development'|'calibration'|'test';
const intents=Object.keys(corpus) as Intent[];
const rows=intents.flatMap(intent=>corpus[intent].map((request,i)=>({id:intent+'-'+(i+1),family:intent+'-'+(i+1),request,intent,split:(i<10?'train':i<12?'development':i<14?'calibration':'test') as Split,origin:'synthetic-authored-intent-contract',humanReviewed:false})));
type Row=typeof rows[number];
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/gu,'d').trim();
if(new Set(rows.map(r=>norm(r.request))).size!==rows.length)throw Error('Duplicate request');
const directory=resolve(root,'runs','unified-intent-v2-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(directory,{recursive:true});
const save=async(name:string,data:unknown)=>writeFile(resolve(directory,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const split=(s:Split)=>rows.filter(r=>r.split===s);
// Snapshot the current UI's actual general-question heuristic, not the expected labels.
const panel=await readFile(resolve(root,'../../apps/web/src/components/assistant/assistant-panel.tsx'),'utf8');
const declaration=panel.split(/\r?\n/u).find(line=>line.startsWith('const generalRequest='));
if(!declaration)throw Error('Cannot locate baseline general request routing');
const general=(value:string)=>/^(?:(?:xin\s+)?chào(?:\s+bạn)?|hi|hello|cảm ơn(?:\s+bạn)?|thanks|thank you)[!.?\s]*$/iu.test(value.trim())||/kiến thức chung|không dựa (?:vào|trên) tài liệu/iu.test(value)||(!/tài liệu|bản thảo|đoạn|chương|mục|vùng chọn|ở trên|của tôi|của chúng ta/iu.test(value)&&/^(?:[\p{L}\d][\p{L}\d ._-]{0,45} là gì[?.!]?|giải thích khái niệm .+)$/iu.test(value.trim()));
const taskGroup:Record<string,Intent>={GENERAL_QUESTION:'GENERAL',QUESTION_ANSWERING:'READ',SUMMARIZATION:'READ',KEY_POINTS:'READ',REWRITE:'EDIT',PROOFREAD:'EDIT',EXPAND:'EDIT',SHORTEN:'EDIT',TRANSLATE:'EDIT',CONTINUE_WRITING:'EDIT',DRAFT:'DRAFT',TITLE_SUGGESTION:'DRAFT',OUTLINE:'DRAFT',TABLE_GENERATION:'DRAFT',DOCUMENT_ANALYSIS:'ANALYZE',CONSISTENCY_CHECK:'ANALYZE',MERGE_ASSISTANCE:'MERGE',UNKNOWN:'CLARIFY'};
function rules(text:string):Intent {if(general(text))return 'GENERAL';const groups=[...new Set(routeTasks(text).map(t=>taskGroup[t]??'CLARIFY'))];return groups.length===1?groups[0]!:'CLARIFY';}
function grams(text:string){const w=norm(text).match(/[\p{L}\d]+/gu)??[],s=' '+w.join(' ')+' ';const out=[...w.map(t=>'w:'+t),...w.slice(1).map((t,i)=>'b:'+w[i]+' '+t)];for(const k of [3,4,5])for(let i=0;i+k<=s.length;i++)out.push('c:'+s.slice(i,i+k));return new Set(out);}
const train=split('train'),dev=split('development'),cal=split('calibration');
const df=new Map<string,number>();for(const r of train)for(const term of grams(r.request))df.set(term,(df.get(term)??0)+1);
const vocab=[...df].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,600).map(([t])=>t);
const idf=vocab.map(t=>Math.log(1+train.length/(df.get(t)??1)));
type Model={kind:'lexical'|'hybrid';heads:Record<string,Logistic>;temperatures:Record<string,number>;epochs:number;margin:number;vocabulary:string[];idf:number[];productionPromotion:false};
function vector(request:string,model:Pick<Model,'kind'|'vocabulary'|'idf'>){const words=grams(request),x=model.vocabulary.map((t,i)=>words.has(t)?model.idf[i]!:0);const scale=Math.sqrt(x.reduce((sum,v)=>sum+v*v,0))||1;const normalized=x.map(v=>v/scale*5);return model.kind==='hybrid'?[...normalized,...intents.map(t=>Number(rules(request)===t)*2)]:normalized;}
function scores(model:Model,text:string){const x=vector(text,model);return intents.map(intent=>({intent,score:sigmoid(predictLogit(model.heads[intent]!,x)/model.temperatures[intent]!)})).sort((a,b)=>b.score-a.score);}
function predict(model:Model,text:string){const ranked=scores(model,text);return ranked[0]!.score-ranked[1]!.score<model.margin?'CLARIFY':ranked[0]!.intent;}
function metrics(subset:Row[],fn:(t:string)=>Intent){const predictions=subset.map(r=>({id:r.id,request:r.request,expected:r.intent,predicted:fn(r.request)})),correct=predictions.filter(r=>r.expected===r.predicted).length;const perClass=Object.fromEntries(intents.map(intent=>{const tp=predictions.filter(r=>r.expected===intent&&r.predicted===intent).length,fp=predictions.filter(r=>r.expected!==intent&&r.predicted===intent).length,fn=predictions.filter(r=>r.expected===intent&&r.predicted!==intent).length;return[intent,{tp,fp,fn,f1:2*tp/Math.max(1,2*tp+fp+fn)}]}));return{cases:subset.length,correct,accuracy:correct/subset.length,macroF1:Object.values(perClass).reduce((sum,r)=>sum+r.f1,0)/intents.length,unsafeIntentFalsePositives:predictions.filter(r=>['EDIT','MERGE'].includes(r.predicted)&&r.predicted!==r.expected).length,clarifications:predictions.filter(r=>r.predicted==='CLARIFY').length,perClass,errors:predictions.filter(r=>r.expected!==r.predicted),predictions};}
const quality=(m:ReturnType<typeof metrics>)=>m.accuracy-.5*m.unsafeIntentFalsePositives/m.cases;
await save('dataset.json',rows);
await save('locked-protocol.json',{dataHash:hash(rows),splitCounts:Object.fromEntries((['train','development','calibration','test'] as Split[]).map(s=>[s,split(s).length])),labels:intents,baseline:'current routeTasks + current UI heuristic, mapped to coarse single intents; mixed groups mapped CLARIFY',baselineSource:declaration,featurePolicy:'fit word/character vocabulary on train only; optional rule score features; no labels, ids or split features',trials:['lexical','hybrid'].flatMap(kind=>[100,220].map(epochs=>({kind,epochs}))),selection:'maximize development accuracy minus 0.5*wrong EDIT/MERGE rate; tie-break macro F1 then fewer epochs; margin selected on calibration only',margins:[0,.04,.08,.12,.2],humanReviewed:0,productionPromotion:false,limitations:'single-turn coarse intents, no LLM fine-tuning, synthetic authorship and small test; not semantic gold'});
const started=performance.now(),trials:{model:Model;development:ReturnType<typeof metrics>;losses:Record<string,unknown>}[]=[];
for(const kind of ['lexical','hybrid'] as const)for(const epochs of [100,220]){const model:Model={kind,epochs,heads:{},temperatures:{},margin:0,vocabulary:vocab,idf,productionPromotion:false};const losses:Record<string,unknown>={};for(const intent of intents){const examples=(subset:Row[]):Example[]=>subset.map(r=>({x:vector(r.request,model),y:Number(r.intent===intent),family:r.family,category:intent,sampleId:r.id}));const raw=examples(train),pos=raw.filter(r=>r.y===1),neg=raw.filter(r=>!r.y),balanced=[...neg,...Array.from({length:Math.round(neg.length/pos.length)},()=>pos).flat()];const fit=fitLogistic(balanced,epochs,.15,.008);model.heads[intent]=fit.model;model.temperatures[intent]=1;losses[intent]=fit.losses;}trials.push({model,development:metrics(dev,t=>predict(model,t)),losses});}
trials.sort((a,b)=>quality(b.development)-quality(a.development)||b.development.macroF1-a.development.macroF1||a.model.epochs-b.model.epochs);
const best=trials[0]!,model=best.model;for(const intent of intents)model.temperatures[intent]=calibrate(model.heads[intent]!,cal.map(r=>({x:vector(r.request,model),y:Number(r.intent===intent),family:r.family,category:intent,sampleId:r.id}))).temperature;
const margins=[0,.04,.08,.12,.2].map(margin=>({margin,metrics:metrics(cal,t=>predict({...model,margin},t))})).sort((a,b)=>quality(b.metrics)-quality(a.metrics)||b.metrics.macroF1-a.metrics.macroF1||a.margin-b.margin);
model.margin=margins[0]!.margin;await save('selection-before-test.json',{kind:model.kind,epochs:model.epochs,margin:model.margin,development:best.development,calibration:margins,modelHash:hash(model)});
await save('models.json',model);
const test=split('test'),baseline=metrics(test,rules),learned=metrics(test,t=>predict(model,t));
const report={version:'unified-intent-v2',dataHash:hash(rows),modelHash:hash(model),fitMs:Math.round(performance.now()-started),features:vocab.length,learnedParameters:Object.values(model.heads).reduce((s,m)=>s+m.weights.length,0),trials:trials.map(t=>({kind:t.model.kind,epochs:t.model.epochs,development:t.development,losses:t.losses})),selected:{kind:model.kind,epochs:model.epochs,margin:model.margin},test:{baseline,learned},humanReviewed:0,productionPromotion:false,decision:'RESEARCH_ONLY: no automatic edit or merge, do not replace current router solely from this synthetic test',nextReview:learned.errors};
await save('report.json',report);
console.log(JSON.stringify({directory,splitCounts:Object.fromEntries((['train','development','calibration','test'] as Split[]).map(s=>[s,split(s).length])),selected:report.selected,fitMs:report.fitMs,features:report.features,learnedParameters:report.learnedParameters,baseline:{correct:baseline.correct,total:baseline.cases,macroF1:baseline.macroF1,unsafe:baseline.unsafeIntentFalsePositives},learned:{correct:learned.correct,total:learned.cases,macroF1:learned.macroF1,unsafe:learned.unsafeIntentFalsePositives},errors:learned.errors,modelHash:report.modelHash},null,2));

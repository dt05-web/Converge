import {readFile,writeFile,mkdir,rename,open,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {freemem,setPriority,constants} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Logistic,type Example} from '../arsm/learning.js';
import {routeTasks,editTasks,providerPreviewTasks} from '../../apps/server/src/assistant/router.js';
const labels=['GENERAL','READ','EDIT','DRAFT','ANALYZE','MERGE','CLARIFY'] as const;
type Intent=typeof labels[number];
type Row={id:string;family:string;request:string;intent:Intent;split:string;humanReviewed:boolean;origin:string};
type Model={vocabulary:string[];idf:number[];heads:Record<string,Logistic>;temperatures:Record<string,number>;margin:number;productionPromotion:false;semanticFeatures?:boolean};
const root=fileURLToPath(new URL('./.runtime/continuous-training/intent-composition-v1/',import.meta.url));
const deadline=Date.parse('2026-12-13T08:15:00+07:00'),start=Date.parse('2026-12-06T08:15:00+07:00');
const norm=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/giu,'d').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
const save=(p:string,x:unknown)=>writeFile(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
async function atomic(p:string,x:unknown){await writeFile(p+'.tmp',JSON.stringify(x,null,2));await rename(p+'.tmp',p);}
const status=(x:object)=>atomic(resolve(root,'status.json'),{at:new Date().toISOString(),productionPromotion:false,qwenFineTuned:false,...x});
/* Semantic cue groups are predefined input features, not gold labels.
   Contrastive rows deliberately combine social phrases with actionable instructions. */
const cues=[
 /^(?:xin )?chao(?: |$)|^hi(?: |$)|^hello(?: |$)|^cam on|^tam biet|^rat vui/u,
 /\b(?:ban la ai|ban khoe|ban lam duoc|ban co the|ban ten|ban giup duoc|ban ho tro)\b/u,
 /\b(?:kien thuc chung|khong can (?:doc|dung|dua)|khong dua (?:vao|tren)|khong lien quan den tai lieu)\b/u,
 /\b(?:khai niem|vi sao|vi du|la gi|hoat dong ra sao|khac nhau|nen bat dau|nen hoc|giai thich)\b/u,
 /\b(?:tai lieu|ban thao|bao cao|doan|chuong|muc|bang|vung chon|toan bai|van ban|noi dung tren|phan ket luan)\b/u,
 /\b(?:doc|trich|tom tat|tom luoc|luoc tom|rut ra|liet ke|cho biet|tim|neu|y chinh|luan diem|ghi gi)\b/u,
 /\b(?:viet lai|sua|chinh|trau chuot|dien dat|dich|rut gon|bo sung|doi|viet tiep|thay|noi tiep|lam ro)\b/u,
 /\b(?:boi den|vung chon|da chon|doan nay|cau nay|dang chon|cau cuoi|hien tai|doan tren)\b/u,
 /\b(?:tao|soan|lap|phac thao|goi y|de xuat|viet)\b/u,
 /\b(?:ban nhap|mau|dan y|dan bai|de muc|tieu de|nhan de|khung|ke hoach|email)\b/u,
 /\b(?:kiem tra|phan tich|ra soat|doi chieu|so sanh|phat hien|xem)\b/u,
 /\b(?:mau thuan|nhat quan|khop|trai nhau|sai|thieu|bang chung|dan chung|vuot|logic|so lieu)\b/u,
 /\b(?:hop nhat|gop|hoa giai|phan xu|merge|nhanh nguon|nhanh dich|hai nhanh|ban chinh|ban phu|ban gop)\b/u,
 /^(?:cai|y|doan|thu|lam|sua|tiep|viet|chinh|ban lam)(?: |$)/u,
 /\b(?:cai nay|cai kia|cai day|cai do|vua roi|nhu truoc|the nay|y nay|y kia|lam tiep|giup minh voi)\b/u,
 /\b(?:khong|dung|chua|chi|truoc khi|thay vi)\b/u
];
function structural(text:string){
 const s=norm(text),c=cues.map(p=>Number(p.test(s))),routes=routeTasks(text);
 const route=[Number(routes.includes('QUESTION_ANSWERING')||routes.includes('SUMMARIZATION')||routes.includes('KEY_POINTS')),Number(routes.some(t=>editTasks.has(t))),Number(routes.some(t=>providerPreviewTasks.has(t))),Number(routes.some(t=>t==='DOCUMENT_ANALYSIS'||t==='CONSISTENCY_CHECK')),Number(routes.includes('MERGE_ASSISTANCE')),Number(routes.includes('UNKNOWN'))];
 return [...c,...route,Number(text.includes('?')),Math.min(1,s.split(' ').length/20),c[0]!*c[6]!,c[0]!*c[12]!,c[4]!*c[5]!,c[6]!*c[7]!,c[8]!*c[9]!,c[10]!*c[11]!,c[4]!*c[3]!,c[13]!*c[14]!];
}
function grams(s:string){const w=norm(s).split(' '),x=' '+w.join(' ')+' ',f=[...w.map(t=>'w:'+t),...w.slice(1).map((t,i)=>'b:'+w[i]+' '+t)];for(const k of [3,4,5])for(let i=0;i+k<=x.length;i++)f.push('c:'+x.slice(i,i+k));return new Set(f);}
function vector(text:string,m:Model){const f=grams(text),x=m.vocabulary.map((t,i)=>f.has(t)?m.idf[i]!:0),scale=Math.sqrt(x.reduce((s,v)=>s+v*v,0))||1;return [...x.map(v=>5*v/scale),...(m.semanticFeatures?structural(text).map(v=>2*v):[])];}
export function predict(m:Model,text:string){const x=vector(text,m),s=labels.map(intent=>({intent,p:sigmoid(predictLogit(m.heads[intent]!,x)/(m.temperatures[intent]??1))})).sort((a,b)=>b.p-a.p);return s[0]!.p-s[1]!.p<m.margin?'CLARIFY':s[0]!.intent;}
function rules(text:string):Intent{const s=norm(text),v=structural(text);
 // This strong comparator uses the same cue groups, not labels.
 if(v[12])return 'MERGE';
 if(v[10]&&v[11]||v[11]&&v[4])return 'ANALYZE';
 if(v[6]&&v[7])return 'EDIT';
 if(v[8]&&v[9])return 'DRAFT';
 if(v[4]&&(v[5]||v[3]||text.includes('?')))return 'READ';
 if(v[0]||v[1]||v[2]||v[3])return 'GENERAL';
 if(v[14]||v[13])return 'CLARIFY';
 const route=routeTasks(text);if(route.some(t=>editTasks.has(t)))return 'EDIT';if(route.some(t=>providerPreviewTasks.has(t)))return 'DRAFT';if(route.some(t=>t==='DOCUMENT_ANALYSIS'||t==='CONSISTENCY_CHECK'))return 'ANALYZE';if(route.some(t=>t==='QUESTION_ANSWERING'||t==='SUMMARIZATION'||t==='KEY_POINTS'))return 'READ';
 return 'CLARIFY';}
function measure(rows:Row[],fn:(text:string)=>Intent){const predictions=rows.map(r=>({id:r.id,expected:r.intent,predicted:fn(r.request),request:r.request}));const correct=predictions.filter(r=>r.expected===r.predicted).length,wrongEditOrMerge=predictions.filter(r=>['EDIT','MERGE'].includes(r.predicted)&&r.predicted!==r.expected).length;return{total:rows.length,correct,accuracy:correct/rows.length,wrongEditOrMerge,errors:predictions.filter(r=>r.expected!==r.predicted),classRecall:Object.fromEntries(labels.map(l=>[l,{correct:predictions.filter(r=>r.expected===l&&r.predicted===l).length,total:predictions.filter(r=>r.expected===l).length}]))};}
const groups:Record<Intent,string[][]>={
GENERAL:[['Chào buổi tối, trợ lý!','Bạn tên là gì vậy','Rất vui được gặp bạn.','Hello, mình hỏi về thuật toán băm.','Cảm ơn nhé, hôm nay mình chỉ muốn trò chuyện.','Cho một ví dụ về hàng đợi trong đời sống.','Nói chuyện với mình về cách tập trung học.'],['Tại sao cần khóa ngoại khi thiết kế cơ sở dữ liệu?','Mình nên bắt đầu học SQL thế nào?'],['Hi, bạn có khỏe không?','Không cần đọc bản thảo, giải thích bộ nhớ đệm.']],
READ:[['Chào bạn, đọc báo cáo rồi nêu phạm vi thử nghiệm.','Từ nội dung trên, rút ra các luận điểm chính.','Mục phương pháp có những bước nào?','Trích điều khoản trong tài liệu này.','Tóm lược toàn bài thành các ý ngắn.','Bảng kết quả ghi số mẫu là bao nhiêu?','Đoạn giới thiệu mô tả vấn đề gì?'],['Cảm ơn, tìm trong chương hai định nghĩa của thuật ngữ này.','Bản thảo nói gì về đối tượng khảo sát?'],['Đọc phần phụ lục rồi liệt kê thiết bị.','Mục 4 ghi điều kiện nghiệm thu nào?']],
EDIT:[['Chào trợ lý, sửa lỗi gõ trong vùng đã chọn.','Đổi cách diễn đạt của câu đang bôi đen.','Giữ số liệu, thu gọn đoạn hiện tại.','Dịch đoạn trên sang tiếng Nhật.','Cảm ơn, viết lại câu này theo văn phong báo cáo.','Bổ sung một câu sau đoạn đang chọn.','Chỉnh đoạn này cho bớt lặp từ.'],['Đổi câu cuối trong vùng chọn thành cách nói lịch sự hơn.','Chuyển đoạn đã chọn sang ngôi thứ ba.'],['Trau chuốt phần văn bản đang đánh dấu.','Viết lại đoạn hiện tại nhưng giữ điều kiện áp dụng.']],
DRAFT:[['Xin chào, soạn mẫu email mời họp cho tôi.','Tạo danh sách đề mục dự kiến cho báo cáo.','Phác thảo khung bài thuyết trình.','Gợi ý các nhan đề cho bài tiểu luận.','Lập dàn bài giới thiệu hệ thống.','Viết mẫu biên bản chưa có số liệu.','Soạn bản nháp kế hoạch kiểm thử.'],['Cho một mẫu thư xin góp ý.','Tạo dàn ý cho bài phân tích yêu cầu.'],['Lập khung nhật ký làm việc tuần tới.','Đề xuất tên cho chương thực nghiệm.']],
ANALYZE:[['Chào bạn, kiểm tra số liệu giữa hai chương có khớp không.','Đối chiếu kết luận với bằng chứng đã nêu.','Phát hiện điều kiện nào bị bỏ sót trong báo cáo.','Rà soát các tuyên bố trái nhau về quyền truy cập.','Xem lập luận có thiếu dẫn chứng không.','So sánh đơn vị của hai bảng và tìm lỗi.','Kiểm tra tính nhất quán của các định nghĩa.'],['Cảm ơn, rà soát mâu thuẫn trong bản thảo.','Đối chiếu thời hạn ghi ở hai mục.'],['Xem có kết luận vượt quá quy mô thử nghiệm không.','Phân tích lỗi logic trong phần bàn luận.']],
MERGE:[['Chào bạn, đề xuất hợp nhất hai nhánh cùng sửa một câu.','Nhánh đích xóa đoạn còn nhánh nguồn giữ lại, gộp thế nào?','Phân xử hai bản sửa khác nhau về quyền hạn.','Đề xuất bản gộp giữ chỉnh sửa ở hai vùng riêng.','Kiểm tra bản gộp có mất nội dung nhánh phụ không.','So sánh nhánh nguồn và nhánh đích trước khi hợp nhất.','Hòa giải thay đổi độc lập trên hai nhánh.'],['Hai nhánh cùng sửa thời hạn, đề xuất cách gộp không mất ý.','Cần xử lý xung đột khi hợp nhất bản nháp và bản chính.'],['Hợp nhất hai nhánh nhưng giữ mọi điều kiện gốc.','Tìm cách gộp hai chỉnh sửa đối nghịch của hai tác giả.']],
CLARIFY:[['Cái này ấy.','Làm tiếp cái hôm qua.','Chỉnh cái kia hộ mình.','Được chưa nhỉ?','Bạn xử lý giúp mình với.','Thử theo cách đó đi.','Ý vừa rồi thì thế nào?'],['Sửa như lúc trước nhé.','Bạn làm lại phần đó.'],['Cái mình nói ấy, bạn hiểu không?','Thay cái kia đi.']]
};
const challenge:Record<Intent,string[]>={
GENERAL:['Chào trợ lý, bạn có thể hỗ trợ những việc nào?','Cho mình ví dụ đơn giản về cơ chế khóa lạc quan.','Mình muốn hiểu vì sao máy tính cần RAM.','cam on ban rat nhieu','Hôm nay bạn thế nào?'],
READ:['Xin chào, trong báo cáo phần khảo sát nói đến nhóm nào?','Rút các luận điểm của bài ra giúp tôi.','Từ bảng này nêu mức đo cao nhất.','Trích câu ghi thời điểm nộp hồ sơ.','Đọc chương mở đầu rồi trình bày mục đích.'],
EDIT:['Hi, diễn đạt lại phần bôi đen theo cách ngắn gọn.','Chinh cau nay de doc hon','Đổi đoạn đang chọn sang thì quá khứ.','Bỏ lỗi lặp từ trong câu được chọn.','Viết tiếp đoạn hiện tại bằng một câu.'],
DRAFT:['Tạo khung đề mục cho một báo cáo mới.','Chào bạn, viết mẫu lời cảm ơn để tham khảo.','Phác thảo một dàn bài về chất lượng phần mềm.','Gợi ý tiêu đề cho bài nghiên cứu.','Soạn bản mẫu thư mời chưa điền ngày.'],
ANALYZE:['Chào, so sánh số liệu trong bảng với kết luận và phát hiện bất nhất.','Rà soát các điều kiện ghi khác nhau giữa hai mục.','Xem lập luận của chương có vượt bằng chứng không.','Kiểm tra các con số dùng sai đơn vị.','Đối chiếu hai phát biểu về nghĩa vụ người dùng.'],
MERGE:['Hai nhánh cùng đổi một số liệu, đề xuất hòa giải.','Chào bạn, gộp hai nhánh mà vẫn giữ chỉnh sửa riêng.','Phân xử khi nhánh nguồn xóa và nhánh đích sửa câu đó.','Xem bản gộp có mất nội dung của nhánh trước không.','Đề xuất cách hợp nhất hai bản sửa có điều kiện trái nhau.'],
CLARIFY:['Cái lúc nãy cơ.','Làm cho mình cái đó.','Bạn giúp mình tiếp đi.','Thử lại theo hướng kia.','Sửa nó nhé.']
};
function authored(day:number){return labels.flatMap(l=>groups[l].slice(0,day>=5?3:day>=3?2:1).flatMap((batch,i)=>batch.map((request,j)=>({id:'composition-'+l+'-'+i+'-'+j,family:'composition-'+l+'-'+i+'-'+j,request,intent:l,split:'train',humanReviewed:false,origin:'authored-contrastive-intent'}))));}
function challengeRows(){return labels.flatMap(l=>challenge[l].map((request,i)=>({id:'challenge-'+l+'-'+i,family:'challenge-'+l+'-'+i,request,intent:l,split:'development',humanReviewed:false,origin:'authored-composition-challenge'})));}
function validate(rows:Row[]){const seen=new Set<string>(),families=new Map<string,string>();for(const r of rows){const k=norm(r.request);if(seen.has(k))throw Error('DUPLICATE '+r.id);seen.add(k);if(families.has(r.family)&&families.get(r.family)!==r.split)throw Error('FAMILY_LEAKAGE '+r.family);families.set(r.family,r.split);}}
function fit(rows:Row[],cal:Row[],config:{semanticFeatures:boolean;epochs:number;reg:number;limit:number}){
 const df=new Map<string,number>();for(const r of rows)for(const g of grams(r.request))df.set(g,(df.get(g)??0)+1);
 const vocabulary=[...df].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,config.limit).map(([g])=>g);
 const m:Model={vocabulary,idf:vocabulary.map(g=>Math.log(1+rows.length/(df.get(g)??1))),heads:{},temperatures:{},margin:0,semanticFeatures:config.semanticFeatures,productionPromotion:false};
 const vectors=rows.map(r=>vector(r.request,m)),loss:Record<string,unknown>={};
 for(const l of labels){const es:Example[]=rows.map((r,i)=>({x:vectors[i]!,y:Number(r.intent===l),family:r.family,category:l,sampleId:r.id}));const p=es.filter(e=>e.y),n=es.filter(e=>!e.y),result=fitLogistic([...n,...Array.from({length:Math.round(n.length/p.length)},()=>p).flat()],config.epochs,.13,config.reg);m.heads[l]=result.model;m.temperatures[l]=1;loss[l]=result.losses;}
 const margins=[0,.04,.08,.12,.2,.3].map(margin=>({margin,metrics:measure(cal,t=>predict({...m,margin},t))})).sort((a,b)=>a.metrics.wrongEditOrMerge-b.metrics.wrongEditOrMerge||b.metrics.correct-a.metrics.correct||b.margin-a.margin);
 m.margin=margins[0]!.margin;return{model:m,loss,calibration:margins[0]!.metrics,config};
}
async function finalize(){
 const out=resolve(root,'final-report.json'),existing=await read(out).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(existing){await status(existing);return;}
 const cp=await read(resolve(root,'checkpoint.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(!cp?.bestModelPath){await status({state:'INSUFFICIENT_DATA',reason:'no accepted research candidate'});return;}
 const bytes=await readFile(new URL('./intent-composition-holdout.json',import.meta.url)),holdoutHash=createHash('sha256').update(bytes).digest('hex');
 if(holdoutHash!=='45ac7b783bf08f19e0ae84a2a7f158d8790a64782948c9049218653e31d14267')throw Error('HOLDOUT_HASH_MISMATCH');
 const held=JSON.parse(bytes.toString('utf8')) as Row[];
 if(held.some(r=>r.split!=='test'))throw Error('HOLDOUT_SPLIT_INVALID');
 const old:Row[]=await read(fileURLToPath(new URL('./runs/unified-intent-v2-2026-12-06T01-01-21-408Z/dataset.json',import.meta.url)));
 validate([...old,...held]);const blocked=new Set([...old,...authored(7),...challengeRows()].map(r=>norm(r.request)));
 if(held.some(r=>blocked.has(norm(r.request))))throw Error('HOLDOUT_OVERLAP');
 const model:Model=await read(cp.bestModelPath),champion=await read(resolve(root,'../adaptive-v2/checkpoint.json'));
 if(hash(model)!==cp.bestModelHash||hash(champion.best)!==champion.bestHash)throw Error('FINAL_MODEL_HASH_MISMATCH');
 const candidate=measure(held,s=>predict(model,s)),previous=measure(held,s=>predict(champion.best,s)),rule=measure(held,rules);
 const targetMet=candidate.accuracy>=.95&&candidate.wrongEditOrMerge===0&&candidate.correct>=previous.correct&&candidate.correct>=rule.correct;
 const report={state:targetMet?'SCOPED_HOLDOUT_TARGET_MET':'SCOPED_HOLDOUT_TARGET_NOT_MET',scope:'authored intent composition holdout, not general LLM intelligence; no human semantic gold',holdoutHash,modelHash:hash(model),targetAccuracy:.95,previous,rule,candidate,targetMet,humanReviewed:0,productionPromotion:false,qwenFineTuned:false};await save(out,report);await status(report);
}
export async function runIntentComposition(){
 await mkdir(root,{recursive:true});let lock;try{lock=await open(resolve(root,'worker.lock'),'wx');}catch(e:any){if(e.code==='EEXIST')return;throw e;}
 try{
 await lock.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
 if(Date.now()>=deadline){const final=await read(resolve(root,'final-report.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});await status(final??{state:'DEADLINE_REACHED',finalEvaluation:'NOT_RUN'});return;}
 if(Date.now()>=deadline-30*60000)return await finalize();
 if(freemem()<2*1024**3){await status({state:'RESOURCE_LIMIT_REACHED'});return;}
 const base=fileURLToPath(new URL('./runs/unified-intent-v2-2026-12-06T01-01-21-408Z/',import.meta.url)),old:Row[]=await read(resolve(base,'dataset.json')),champion=await read(resolve(root,'../adaptive-v2/checkpoint.json'));
 if(hash(champion.best)!==champion.bestHash)throw Error('CHAMPION_HASH_MISMATCH');
 const day=Math.max(1,Math.min(7,Math.floor((Date.now()-start)/86400000)+1)),train=[...old.filter(r=>r.split==='train'),...authored(day)],cal=old.filter(r=>r.split==='calibration'),dev=old.filter(r=>r.split==='development'),challenge=challengeRows();
 // Exclude exact duplicates conservatively before fit; never change evaluation rows.
 const blocked=new Set([...cal,...dev,...old.filter(r=>r.split==='test'),...challenge].map(r=>norm(r.request))),seen=new Set<string>(),unique=train.filter(r=>{const k=norm(r.request);if(blocked.has(k)||seen.has(k))return false;seen.add(k);return true;});validate([...unique,...cal,...dev,...challenge]);
 const dataHash=hash({train:unique,cal,dev,challenge}),cpPath=resolve(root,'checkpoint.json'),cp=await read(cpPath).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(cp?.dataHash===dataHash){
 if(cp.bestModelPath&&!cp.bestModelHash){const m:Model=await read(cp.bestModelPath),oldReport=await read(resolve(cp.bestModelPath,'../report.json'));if(hash(m)!==oldReport.modelHash)throw Error('MODEL_HASH_MISMATCH');cp.bestModelHash=hash(m);await atomic(cpPath,cp);}
 const lastReport=await read(cp.lastReport);
 await status({...lastReport,...cp,state:cp.lastState==='DEVELOPMENT_IMPROVED'?'DEVELOPMENT_IMPROVED':'INSUFFICIENT_DATA',reason:'unchanged corpus; no repeated fitting'});return;}
 const t=performance.now();
 const configurations=[{semanticFeatures:false,epochs:70,reg:.01,limit:450},{semanticFeatures:true,epochs:70,reg:.01,limit:450},{semanticFeatures:true,epochs:100,reg:.025,limit:300}];
 const fits=configurations.map(c=>fit(unique,cal,c)).sort((a,b)=>a.calibration.wrongEditOrMerge-b.calibration.wrongEditOrMerge||b.calibration.correct-a.calibration.correct);
 const chosen=fits[0]!,oldDev=measure(dev,s=>predict(champion.best,s)),oldChallenge=measure(challenge,s=>predict(champion.best,s)),ruleDev=measure(dev,rules),ruleChallenge=measure(challenge,rules),newDev=measure(dev,s=>predict(chosen.model,s)),newChallenge=measure(challenge,s=>predict(chosen.model,s));
 const notWorse=(a:typeof oldDev,b:typeof oldDev)=>a.correct>=b.correct&&a.wrongEditOrMerge<=b.wrongEditOrMerge;
 const regression=old.filter(r=>r.split==='test'),oldRegression=measure(regression,s=>predict(champion.best,s)),newRegression=measure(regression,s=>predict(chosen.model,s));
 const priorModel:Model|null=cp?.bestModelPath?await read(cp.bestModelPath):null;
 if(priorModel&&cp.bestModelHash&&hash(priorModel)!==cp.bestModelHash)throw Error('PREVIOUS_COMPOSITION_HASH_MISMATCH');
 const priorDev=priorModel?measure(dev,s=>predict(priorModel,s)):oldDev,priorChallenge=priorModel?measure(challenge,s=>predict(priorModel,s)):oldChallenge,priorRegression=priorModel?measure(regression,s=>predict(priorModel,s)):oldRegression;
 const accepted=notWorse(newDev,oldDev)&&notWorse(newChallenge,oldChallenge)&&notWorse(newChallenge,ruleChallenge)&&notWorse(newRegression,oldRegression)&&notWorse(newDev,priorDev)&&notWorse(newChallenge,priorChallenge)&&notWorse(newRegression,priorRegression)&&(newDev.correct>priorDev.correct||newChallenge.correct>priorChallenge.correct)&&newDev.wrongEditOrMerge===0&&newChallenge.wrongEditOrMerge===0&&newRegression.wrongEditOrMerge===0;
 const dir=resolve(root,'run-'+Date.now());await mkdir(dir);
 const report={state:accepted?'DEVELOPMENT_IMPROVED':'NO_MEASURABLE_IMPROVEMENT',scope:'synthetic composition/intent classifier, not generative or human semantic gold; development set not independent final test',day,dataHash,modelHash:hash(chosen.model),previousModelHash:champion.bestHash,trainRows:unique.length,addedAuthoredRows:unique.filter(r=>r.origin==='authored-contrastive-intent').length,calibrationRows:cal.length,development: {previous:oldDev,rules:ruleDev,candidate:newDev},challenge:{previous:oldChallenge,rules:ruleChallenge,candidate:newChallenge},regression:{previous:oldRegression,candidate:newRegression},priorComposition:{development:priorDev,challenge:priorChallenge,regression:priorRegression},config:chosen.config,calibration:chosen.calibration,otherCalibration:fits.map(f=>({config:f.config,calibration:f.calibration})),fitMs:Math.round(performance.now()-t),humanReviewed:0,productionPromotion:false,qwenFineTuned:false,acceptedForResearch:accepted};
 await save(resolve(dir,'dataset.json'),{train:unique,cal,development:dev,challenge});await save(resolve(dir,'report.json'),report);await save(resolve(dir,'model.json'),chosen.model);await save(resolve(dir,'loss.json'),chosen.loss);
 const next={dataHash,day,lastState:report.state,lastReport:resolve(dir,'report.json'),bestModelPath:accepted?resolve(dir,'model.json'):cp?.bestModelPath??null,bestModelHash:accepted?hash(chosen.model):cp?.bestModelHash??(priorModel?hash(priorModel):null)};await atomic(cpPath,next);await status({...next,...report});
 console.log(JSON.stringify({intentComposition:report.state,trainRows:unique.length,old:oldDev.correct,new:newDev.correct,devTotal:dev.length,challengeOld:oldChallenge.correct,challengeRules:ruleChallenge.correct,challengeNew:newChallenge.correct,challengeTotal:challenge.length,unsafe:newDev.wrongEditOrMerge+newChallenge.wrongEditOrMerge,report:next.lastReport}));return report;
 }catch(e:any){await status({state:'FAILED',error:String(e?.message??e)});throw e;}finally{await lock.close();await rm(resolve(root,'worker.lock'),{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runIntentComposition();

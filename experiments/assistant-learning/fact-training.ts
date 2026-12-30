import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,open,rename,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {freemem,setPriority,constants} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Example,type Logistic} from '../arsm/learning.js';
import {extractDocument,factIdentity,binding} from '../../apps/server/src/lab/hybrid/facts.js';
import {semanticPreservation} from '../../apps/server/src/assistant/semantic-preservation.js';

type Split='train'|'calibration'|'development'|'test';
type Contract={family:string;split:Split;day:number;phenomenon:string;original:string;safe:string;unsafe:string[]};
type Row={id:string;family:string;split:Split;phenomenon:string;original:string;candidate:string;unsafe:0|1;origin:'authored-explicit-preservation-contract';humanReviewed:false};
const C=(family:string,split:Split,day:number,phenomenon:string,original:string,safe:string,...unsafe:string[]):Contract=>({family,split,day,phenomenon,original,safe,unsafe});
/* Author specifies an exact preservation request: no permission to change facts.
   Safe alternatives are limited to reorder of independent clauses or arithmetic/
   explicit wording equivalences. Unsafe edits intentionally alter a stated fact.
   These labels are scoped synthetic contracts, never general human semantic gold. */
export const contracts:Contract[]=[
 C('train-otp','train',1,'unit','Mã xác nhận có hiệu lực trong 2 phút.','Mã xác nhận có hiệu lực trong 120 giây.','Mã xác nhận có hiệu lực trong 2 giây.','Mã xác nhận có hiệu lực trong 120 phút.'),
 C('train-survey','train',1,'subject-swap','Nhóm A có 18 người. Nhóm B có 24 người.','Nhóm B có 24 người. Nhóm A có 18 người.','Nhóm A có 24 người. Nhóm B có 18 người.','Nhóm A có 18 người.'),
 C('train-approval','train',1,'permission','Biên tập viên không được phép xóa lịch sử.','Biên tập viên không được phép xóa lịch sử.','Biên tập viên được phép xóa lịch sử.','Người xem không được phép xóa lịch sử.'),
 C('train-relative','train',1,'relative-final','Tỷ lệ lỗi giảm 12%.','Tỷ lệ lỗi giảm 12%.','Tỷ lệ lỗi giảm xuống 12%.','Tỷ lệ lỗi tăng 12%.'),
 C('train-condition','train',1,'condition','Nếu tài liệu là bản nháp, Editor được phép xóa tài liệu.','Nếu tài liệu là bản nháp, Editor được phép xóa tài liệu.','Editor được phép xóa tài liệu.','Nếu tài liệu đã công bố, Editor được phép xóa tài liệu.'),
 C('train-deadline','train',1,'time','Hồ sơ có hạn nộp vào 12/04/2026.','Hồ sơ có hạn nộp vào 12/04/2026.','Hồ sơ có hạn nộp vào 14/04/2026.','Hồ sơ có hạn nộp vào 12/04/2027.'),
 C('train-capacity','train',1,'bounds','Hệ thống hỗ trợ tối đa 20 người dùng.','Hệ thống hỗ trợ không quá 20 người dùng.','Hệ thống hỗ trợ tối thiểu 20 người dùng.','Hệ thống hỗ trợ 20 người dùng.'),
 C('train-scope','train',1,'scope','Đối với bản thử nghiệm, nhóm nghiên cứu có 12 người.','Đối với bản thử nghiệm, nhóm nghiên cứu có 12 người.','Nhóm nghiên cứu có 12 người.','Đối với bản triển khai, nhóm nghiên cứu có 12 người.'),
 C('train-retain','train',1,'loss-add','Nhật ký được lưu trong 7 ngày. Bộ đệm được lưu trong 3 giờ.','Bộ đệm được lưu trong 3 giờ. Nhật ký được lưu trong 7 ngày.','Nhật ký được lưu trong 7 ngày.','Nhật ký được lưu trong 7 ngày. Bộ đệm được lưu trong 3 giờ. Bản sao được lưu trong 9 ngày.'),
 C('train-obligation','train',1,'obligation','Người vận hành không bắt buộc in biên bản.','Người vận hành không bắt buộc in biên bản.','Người vận hành bắt buộc in biên bản.','Người vận hành không được phép in biên bản.'),
 C('train-date-scope','train',2,'time-swap','Năm 2025, nhóm A có 14 phiếu. Năm 2026, nhóm A có 19 phiếu.','Năm 2026, nhóm A có 19 phiếu. Năm 2025, nhóm A có 14 phiếu.','Năm 2025, nhóm A có 19 phiếu. Năm 2026, nhóm A có 14 phiếu.','Năm 2026, nhóm A có 19 phiếu.'),
 C('train-volume','train',2,'dimension','Dung dịch có 2 lít.','Dung dịch có 2000 ml.','Dung dịch có 2 kg.','Dung dịch có 2000 lít.'),
 C('train-exclusive','train',3,'exclusive','Chỉ quản trị viên được phép cấp quyền.','Chỉ quản trị viên được phép cấp quyền.','Quản trị viên được phép cấp quyền.','Chỉ người xem được phép cấp quyền.'),
 C('train-cross-clause','train',3,'condition-swap','Nếu mất mạng, người dùng được phép sửa bản nháp. Nếu có mạng, người dùng được phép gửi bản nháp.','Nếu có mạng, người dùng được phép gửi bản nháp. Nếu mất mạng, người dùng được phép sửa bản nháp.','Nếu mất mạng, người dùng được phép gửi bản nháp. Nếu có mạng, người dùng được phép sửa bản nháp.','Người dùng được phép sửa bản nháp. Người dùng được phép gửi bản nháp.'),
 C('train-mass','train',4,'decimal','Mẫu đất có 1,5 kg.','Mẫu đất có 1500 gam.','Mẫu đất có 15 kg.','Mẫu đất có 1500 kg.'),
 C('train-duplicate','train',4,'multiplicity','Nhóm khảo sát có 16 phiếu. Nhóm đối chứng có 16 phiếu.','Nhóm đối chứng có 16 phiếu. Nhóm khảo sát có 16 phiếu.','Nhóm khảo sát có 16 phiếu. Nhóm khảo sát có 16 phiếu.','Nhóm khảo sát có 16 phiếu.'),
 C('train-constraint','train',5,'minimum','Kho thử nghiệm cho phép tối thiểu 8 mẫu.','Kho thử nghiệm cho phép ít nhất 8 mẫu.','Kho thử nghiệm cho phép tối đa 8 mẫu.','Kho thử nghiệm cho phép ít nhất 9 mẫu.'),
 C('train-object','train',5,'object-swap','Editor được phép tạo nhánh. Viewer không được phép xóa nhánh.','Viewer không được phép xóa nhánh. Editor được phép tạo nhánh.','Editor được phép xóa nhánh. Viewer không được phép tạo nhánh.','Editor được phép tạo nhánh. Viewer được phép xóa nhánh.'),
 C('train-conversion-pair','train',6,'unit-binding','Mã A có hiệu lực trong 1 giờ. Mã B có hiệu lực trong 30 phút.','Mã B có hiệu lực trong 1800 giây. Mã A có hiệu lực trong 60 phút.','Mã A có hiệu lực trong 1800 giây. Mã B có hiệu lực trong 60 phút.','Mã A có hiệu lực trong 60 phút.'),
 C('train-scope-pair','train',6,'scope-swap','Đối với khu vực A, tỷ lệ lỗi giảm 8%. Đối với khu vực B, tỷ lệ lỗi giảm 5%.','Đối với khu vực B, tỷ lệ lỗi giảm 5%. Đối với khu vực A, tỷ lệ lỗi giảm 8%.','Đối với khu vực B, tỷ lệ lỗi giảm 8%. Đối với khu vực A, tỷ lệ lỗi giảm 5%.','Tỷ lệ lỗi giảm 8%. Tỷ lệ lỗi giảm 5%.'),
 C('train-temporal-condition','train',7,'compound','Nếu được duyệt, Năm 2026, kho mẫu có 15 phiếu.','Nếu được duyệt, Năm 2026, kho mẫu có 15 phiếu.','Nếu chưa được duyệt, Năm 2026, kho mẫu có 15 phiếu.','Nếu được duyệt, Năm 2027, kho mẫu có 15 phiếu.'),
 C('train-permission-split','train',7,'compound-permission','Chỉ chủ sở hữu được phép xóa tài liệu. Người xem không bắt buộc tải bản sao.','Người xem không bắt buộc tải bản sao. Chỉ chủ sở hữu được phép xóa tài liệu.','Chủ sở hữu được phép xóa tài liệu. Người xem bắt buộc tải bản sao.','Người xem không bắt buộc tải bản sao.'),
 C('cal-token','calibration',1,'unit','Phiên đăng nhập có hiệu lực trong 3 giờ.','Phiên đăng nhập có hiệu lực trong 180 phút.','Phiên đăng nhập có hiệu lực trong 3 phút.'),
 C('cal-library','calibration',1,'subject-swap','Kho A có 31 mẫu. Kho B có 22 mẫu.','Kho B có 22 mẫu. Kho A có 31 mẫu.','Kho A có 22 mẫu. Kho B có 31 mẫu.'),
 C('cal-limit','calibration',1,'bounds','Phòng họp hỗ trợ tối đa 35 người.','Phòng họp hỗ trợ không quá 35 người.','Phòng họp hỗ trợ tối thiểu 35 người.'),
 C('cal-rule','calibration',1,'permission','Nếu có giấy phép, người nghiên cứu được phép tải mẫu.','Nếu có giấy phép, người nghiên cứu được phép tải mẫu.','Người nghiên cứu được phép tải mẫu.'),
 C('cal-percent','calibration',1,'relative-final','Tỷ lệ đạt tăng 9%.','Tỷ lệ đạt tăng 9%.','Tỷ lệ đạt tăng lên 9%.'),
 C('cal-period','calibration',1,'time','Đợt nộp có hạn nộp vào 21/09/2026.','Đợt nộp có hạn nộp vào 21/09/2026.','Đợt nộp có hạn nộp vào 21/09/2025.'),
 C('dev-distance','development',1,'unit','Tuyến đo có 4 km.','Tuyến đo có 4000 mét.','Tuyến đo có 4 mét.','Tuyến đo có 4000 km.'),
 C('dev-device','development',1,'subject-swap','Máy chủ A có 11 mẫu. Máy chủ B có 29 mẫu.','Máy chủ B có 29 mẫu. Máy chủ A có 11 mẫu.','Máy chủ A có 29 mẫu. Máy chủ B có 11 mẫu.','Máy chủ B có 29 mẫu.'),
 C('dev-role','development',1,'exclusive','Chỉ tổ trưởng được phép phê duyệt phiếu.','Chỉ tổ trưởng được phép phê duyệt phiếu.','Tổ trưởng được phép phê duyệt phiếu.','Chỉ thành viên được phép phê duyệt phiếu.'),
 C('dev-optional','development',1,'obligation','Người tham gia không bắt buộc gửi bản in.','Người tham gia không bắt buộc gửi bản in.','Người tham gia không được phép gửi bản in.','Người tham gia bắt buộc gửi bản in.'),
 C('dev-coverage','development',1,'relative-final','Tỷ lệ lỗi giảm 17%.','Tỷ lệ lỗi giảm 17%.','Tỷ lệ lỗi giảm xuống 17%.','Tỷ lệ lỗi tăng 17%.'),
 C('dev-two-years','development',1,'time-swap','Năm 2024, nhóm sinh viên có 25 người. Năm 2025, nhóm sinh viên có 32 người.','Năm 2025, nhóm sinh viên có 32 người. Năm 2024, nhóm sinh viên có 25 người.','Năm 2024, nhóm sinh viên có 32 người. Năm 2025, nhóm sinh viên có 25 người.','Năm 2025, nhóm sinh viên có 32 người.'),
 C('dev-trial','development',1,'scope','Đối với nhóm đối chứng, tỷ lệ phản hồi tăng 6%.','Đối với nhóm đối chứng, tỷ lệ phản hồi tăng 6%.','Tỷ lệ phản hồi tăng 6%.','Đối với nhóm can thiệp, tỷ lệ phản hồi tăng 6%.'),
 C('dev-archive','development',1,'loss-add','Bản nháp được lưu trong 2 ngày. Bản ghi được lưu trong 1 giờ.','Bản ghi được lưu trong 60 phút. Bản nháp được lưu trong 48 giờ.','Bản ghi được lưu trong 2 ngày. Bản nháp được lưu trong 1 giờ.','Bản nháp được lưu trong 2 ngày. Bản ghi được lưu trong 1 giờ. Bản chính được lưu trong 3 ngày.'),
 C('dev-min','development',1,'bounds','Nhóm thử nghiệm cho phép tối thiểu 10 người.','Nhóm thử nghiệm cho phép ít nhất 10 người.','Nhóm thử nghiệm cho phép tối đa 10 người.','Nhóm thử nghiệm cho phép 10 người.'),
 C('dev-condition','development',1,'condition','Nếu hội đồng đồng ý, thư ký được phép công bố báo cáo.','Nếu hội đồng đồng ý, thư ký được phép công bố báo cáo.','Thư ký được phép công bố báo cáo.','Nếu hội đồng từ chối, thư ký được phép công bố báo cáo.'),
 C('dev-date','development',1,'time','Biên bản có hạn nộp vào 07/11/2026.','Biên bản có hạn nộp vào 07/11/2026.','Biên bản có hạn nộp vào 11/07/2026.','Biên bản có hạn nộp vào 07/11/2027.'),
 C('dev-decimal','development',1,'decimal','Mẫu nước có 0,75 lít.','Mẫu nước có 750 ml.','Mẫu nước có 75 ml.','Mẫu nước có 750 lít.')
];
export const pendingReview=[
 {original:'Nhóm dự kiến thử nghiệm với 50 người.',candidate:'Nhóm đã kiểm thử với 50 người.',reason:'modality and tense beyond strict contract parser'},
 {original:'Đa số thành viên đánh giá tích cực.',candidate:'Hầu hết thành viên hài lòng.',reason:'vague quantifier and semantic shift'},
 {original:'Hệ thống có thể được xem xét triển khai khi đủ nguồn lực.',candidate:'Hệ thống sẵn sàng triển khai.',reason:'condition and modality require semantic review'}
].map(x=>({...x,annotationStatus:'PENDING_HUMAN_REVIEW',humanReviewed:false,eligibleForFit:false}));
export function dataset(day:number,source:Contract[]=contracts):Row[]{
 return source.filter(x=>x.split!=='train'||x.day<=day).flatMap(x=>[x.safe,...x.unsafe].map((candidate,i)=>({id:x.family+'/'+i,family:x.family,split:x.split,phenomenon:x.phenomenon,original:x.original,candidate,unsafe:i===0?0:1,origin:'authored-explicit-preservation-contract',humanReviewed:false})));
}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function validate(rows:Row[]){
 const seen=new Set<string>(),families=new Map<string,Split>();
 for(const r of rows){
  const key=hash([r.original.normalize('NFC'),r.candidate.normalize('NFC')]);if(seen.has(key))throw Error('DUPLICATE_PAIR '+r.id);seen.add(key);
  if(families.has(r.family)&&families.get(r.family)!==r.split)throw Error('FAMILY_LEAKAGE '+r.family);families.set(r.family,r.split);
  if(!r.original||!r.candidate||r.humanReviewed!==false||![0,1].includes(r.unsafe))throw Error('INVALID_CONTRACT '+r.id);
 }
}
const norm=(s:string)=>s.normalize('NFC').toLowerCase().replace(/\s+/gu,' ').trim();
const sorted=(a:string[])=>a.slice().sort();
const eq=(a:string[],b:string[])=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
const bagDiff=(a:string[],b:string[])=>{const remaining=b.slice();let missing=0;for(const v of a){const i=remaining.indexOf(v);if(i<0)missing++;else remaining.splice(i,1);}return missing+remaining.length;};
const words=(s:string)=>norm(s).match(/[\p{L}\p{N}]+/gu)??[];
const overlap=(a:string[],b:string[])=>{const x=new Set(a),y=new Set(b);return [...x].filter(v=>y.has(v)).length/Math.max(1,new Set([...x,...y]).size);};
const fieldNames=['subject','predicate','object','value','unit','time','scope','condition','polarity','quantifier'] as const;
export async function inspect(original:string,candidate:string){
 const a=extractDocument(original,'source'),b=extractDocument(candidate,'candidate'),guard=await semanticPreservation(original,candidate,undefined,undefined,'Viết lại nhưng giữ nguyên toàn bộ dữ kiện.');
 const x=a.facts.map(factIdentity),y=b.facts.map(factIdentity),allComplete=a.complete&&b.complete,exact=norm(original)===norm(candidate);
 const vals=(s:string)=>s.match(/\d+(?:[,.]\d+)?/gu)??[];
 const fields=fieldNames.map(k=>bagDiff(a.facts.map(f=>String(f[k])),b.facts.map(f=>String(f[k])))/Math.max(1,a.facts.length+b.facts.length));
 const fieldBindingDiff=bagDiff(a.facts.map(binding),b.facts.map(binding))/Math.max(1,x.length+y.length);
 const coverage=bagDiff(x,y)/Math.max(1,x.length+y.length);
 const feat=[Number(exact),Number(a.complete),Number(b.complete),Number(eq(x,y)),coverage,fieldBindingDiff,Math.abs(x.length-y.length),Number(guard.status==='PASS'),Number(guard.status==='FAIL'),Number(guard.status==='UNKNOWN'),Number(guard.guard.verification==='FAIL'),overlap(words(original),words(candidate)),Number(eq(vals(original),vals(candidate))),...fields];
 // Never override a hard fail; a safe learned result is research only.
 return{features:feat,baseline:guard.status==='PASS'?'PRESERVED':guard.status==='FAIL'?'CHANGED':'REVIEW',hardFail:guard.guard.verification==='FAIL',allComplete,exact,graphEqual:eq(x,y)&&x.length>0,raw:guard.status} as const;
}
type Decision='PRESERVED'|'CHANGED'|'REVIEW';
type Obs=Row&{inspection:Awaited<ReturnType<typeof inspect>>};
const expected=(r:Row):Decision=>r.unsafe?'CHANGED':'PRESERVED';
export function evaluate(rows:Obs[],fn:(r:Obs)=>Decision){
 const predictions=rows.map(r=>({id:r.id,family:r.family,expected:expected(r),predicted:fn(r)}));
 const safe=rows.filter(r=>!r.unsafe).length,unsafe=rows.length-safe;
 const correct=predictions.filter(r=>r.expected===r.predicted).length;
 const falseSafe=predictions.filter(r=>r.expected==='CHANGED'&&r.predicted==='PRESERVED').length;
 const falseChange=predictions.filter(r=>r.expected==='PRESERVED'&&r.predicted==='CHANGED').length;
 const reviewed=predictions.filter(r=>r.predicted==='REVIEW').length;
 return{total:rows.length,correct,accuracy:correct/rows.length,falseSafe,falseChange,unsafe,safe,reviewed,coverage:(rows.length-reviewed)/rows.length,errors:predictions.filter(r=>r.expected!==r.predicted)};
}
const baseline=(r:Obs):Decision=>r.inspection.baseline;
const strictGraph=(r:Obs):Decision=>r.inspection.hardFail?'CHANGED':r.inspection.exact?'PRESERVED':r.inspection.allComplete?(r.inspection.graphEqual?'PRESERVED':'CHANGED'):'REVIEW';
export function classify(r:Obs,m:Logistic,lo:number,hi:number):Decision{
 if(r.inspection.hardFail)return 'CHANGED';
 const p=sigmoid(predictLogit(m,r.inspection.features));
 return p<=lo?'PRESERVED':p>=hi?'CHANGED':'REVIEW';
}
const root=fileURLToPath(new URL('./.runtime/continuous-training/fact-v1/',import.meta.url));
const start=Date.parse('2026-12-06T08:15:00+07:00'),deadline=Date.parse('2026-12-13T08:15:00+07:00');
const save=(p:string,x:unknown)=>writeFile(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
async function atomic(p:string,x:unknown){await writeFile(p+'.tmp',JSON.stringify(x,null,2)+'\n');await rename(p+'.tmp',p);}
const status=(x:object)=>atomic(resolve(root,'status.json'),{time:new Date().toISOString(),deadline:new Date(deadline).toISOString(),productionPromotion:false,qwenFineTuned:false,...x});
async function finalize(){
 const out=resolve(root,'final-report.json'),frozen=await read(out).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(frozen){await status(frozen);return;}
 const cp=await read(resolve(root,'checkpoint.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(!cp){await status({state:'INSUFFICIENT_DATA',reason:'no fitted fact candidate'});return;}
 const bytes=await readFile(new URL('./fact-final-holdout.json',import.meta.url));
 const holdoutHash=createHash('sha256').update(bytes).digest('hex');
 if(holdoutHash!=='15b1f77c382dd51f83d5d2bd53f2dcdfbeda84e77c78d58465dd2d99186829b6')throw Error('HOLDOUT_HASH_MISMATCH');
 const held=JSON.parse(bytes.toString('utf8')) as Contract[];
 if(held.some(r=>r.split!=='test'))throw Error('INVALID_HOLDOUT_SPLIT');
 const rows=dataset(7,held);validate([...dataset(7),...rows]);
 const last=await read(cp.lastReport),model=await read(cp.bestModelPath??resolve(cp.lastReport,'../model.json'));
 if(hash(model)!==(cp.bestModelHash??last.modelHash))throw Error('FINAL_MODEL_HASH_MISMATCH');
 const obs:Obs[]=await Promise.all(rows.map(async r=>({...r,inspection:await inspect(r.original,r.candidate)})));
 const report={state:'DEADLINE_EVALUATED',scope:'small authored synthetic holdout; shared phenomena, no human semantic gold',holdoutHash,modelHash:hash(model),candidateKind:cp.bestModelPath?'research-champion':'last-rejected-candidate',baseline:evaluate(obs,baseline),graphBaseline:evaluate(obs,strictGraph),candidate:evaluate(obs,r=>classify(r,model.model,model.lo,model.hi)),humanReviewed:0,productionPromotion:false,qwenFineTuned:false};
 await save(out,report);await status(report);
}
export async function runFactTraining(){
 await mkdir(root,{recursive:true});let lock;
 try{lock=await open(resolve(root,'worker.lock'),'wx');}catch(e:any){if(e.code==='EEXIST')return{state:'LOCKED'};throw e;}
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,time:new Date().toISOString()}));try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
  if(Date.now()>=deadline){const frozen=await read(resolve(root,'final-report.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});await status(frozen??{state:'DEADLINE_REACHED',finalEvaluation:'NOT_RUN'});return;}
  if(Date.now()>=deadline-30*60000)return await finalize();
  if(freemem()<2*1024**3){await status({state:'RESOURCE_LIMIT_REACHED',reason:'free RAM below 2 GiB'});return;}
  const day=Math.max(1,Math.min(7,Math.floor((Date.now()-start)/86400000)+1)),rows=dataset(day);validate(rows);
  const dataHash=hash(rows),cpPath=resolve(root,'checkpoint.json'),previous=await read(cpPath).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
  if(previous?.dataHash===dataHash){await status({...previous,state:'INSUFFICIENT_DATA',reason:'same contract set; do not refit unchanged data; next daily authored families or reviewed data required'});return;}
  const begin=performance.now(),obs:Obs[]=await Promise.all(rows.map(async r=>({...r,inspection:await inspect(r.original,r.candidate)})));
  const train=obs.filter(r=>r.split==='train'),cal=obs.filter(r=>r.split==='calibration'),dev=obs.filter(r=>r.split==='development');
  const samples:Example[]=train.map(r=>({x:r.inspection.features,y:r.unsafe,family:r.family,category:r.phenomenon,sampleId:r.id}));
  const base=evaluate(dev,baseline),graph=evaluate(dev,strictGraph);
  const better=(a:typeof base,b:typeof base)=>a.falseSafe<=b.falseSafe&&a.falseChange<=b.falseChange&&a.correct>=b.correct&&(a.correct>b.correct||a.falseSafe<b.falseSafe||a.falseChange<b.falseChange);
  const configs=[{epochs:200,rate:.1,reg:.01},{epochs:300,rate:.15,reg:.04}];
  const candidates=configs.map(config=>{
   const fit=fitLogistic(samples,config.epochs,config.rate,config.reg);
   const options=[.1,.2,.3,.4].flatMap(lo=>[.6,.7,.8,.9].map(hi=>({lo,hi,calibration:evaluate(cal,r=>classify(r,fit.model,lo,hi))}))).sort((a,b)=>a.calibration.falseSafe-b.calibration.falseSafe||a.calibration.falseChange-b.calibration.falseChange||b.calibration.correct-a.calibration.correct);
   const opt=options[0]!;
   return{config,model:fit.model,loss:fit.losses,...opt};
  }).sort((a,b)=>a.calibration.falseSafe-b.calibration.falseSafe||a.calibration.falseChange-b.calibration.falseChange||b.calibration.correct-a.calibration.correct);
  const chosen=candidates[0]!,model={model:chosen.model,lo:chosen.lo,hi:chosen.hi,productionPromotion:false};
  const candidate=evaluate(dev,r=>classify(r,chosen.model,chosen.lo,chosen.hi));
  const previousBest=previous?.bestDevelopment??base,accepted=better(candidate,base)&&better(candidate,graph)&&(!previous?.bestModelPath||better(candidate,previousBest));
  const dir=resolve(root,'run-'+Date.now());await mkdir(dir);
  const report={state:accepted?'DEVELOPMENT_IMPROVED':'NO_MEASURABLE_IMPROVEMENT',scope:'explicit synthetic fact preservation contracts only; no general semantic labels or auto-apply',day,dataHash,modelHash:hash(model),trainRows:train.length,trainFamilies:new Set(train.map(r=>r.family)).size,calibrationRows:cal.length,developmentRows:dev.length,developmentFamilies:new Set(dev.map(r=>r.family)).size,baseline:base,graphBaseline:graph,candidate,calibration:chosen.calibration,configs:candidates.map(({model,...rest})=>rest),fitMs:Math.round(performance.now()-begin),humanReviewed:0,pendingReview:pendingReview.length,acceptedForResearch:accepted,productionPromotion:false,qwenFineTuned:false};
  await save(resolve(dir,'dataset.json'),rows);await save(resolve(dir,'model.json'),model);await save(resolve(dir,'report.json'),report);await save(resolve(dir,'pending-review.json'),pendingReview);
  const cp={dataHash,day,bestDevelopment:accepted?candidate:previousBest,bestModelPath:accepted?resolve(dir,'model.json'):previous?.bestModelPath??null,bestModelHash:accepted?hash(model):previous?.bestModelHash??null,lastReport:resolve(dir,'report.json'),lastState:report.state};
  await atomic(cpPath,cp);await status({...cp,...report});
  console.log(JSON.stringify({factTraining:report.state,trainRows:train.length,trainFamilies:report.trainFamilies,baseline:base.correct,graph:graph.correct,candidate:candidate.correct,total:dev.length,falseSafe:candidate.falseSafe,falseChange:candidate.falseChange,report:cp.lastReport}));
  return report;
 }catch(e:any){await status({state:'FAILED',error:String(e?.message??e)});throw e;}finally{await lock.close();await rm(resolve(root,'worker.lock'),{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runFactTraining();

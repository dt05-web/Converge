import {readFile,writeFile,rename,mkdir,open,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {freemem} from 'node:os';
import {fitLogistic} from '../arsm/learning.js';
import {labels,fold,vector,predict,type Model} from './closed-loop-scope-v2-features.js';
import type {ScopeRow} from './closed-loop-curriculum.js';
const here=fileURLToPath(new URL('./',import.meta.url)),root=resolve(here,'.runtime/continuous-training/closed-loop-scope-v2');
const deadline=Date.parse('2026-12-13T08:15:00+07:00');
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const bytesHash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
async function read(p:string){return JSON.parse(await readFile(p,'utf8'));}
async function atomic(p:string,v:unknown){const temp=p+'.'+process.pid+'.tmp';await writeFile(temp,JSON.stringify(v,null,2));await rename(temp,p);}
async function seed<T>(file:string,sha:string):Promise<T>{const b=await readFile(resolve(here,'closed-loop-seed-v2',file));if(bytesHash(b)!==sha)throw Error('SEED_HASH_MISMATCH');return JSON.parse(b.toString('utf8'));}
const family=(id:string,split:ScopeRow['split'],g:string,d:string,m:string,c:string)=>[g,d,m,c].map((request,i)=>({family:'loop2-'+id,request,split,label:labels[i]!}));
const lessons=[
 {focus:['CLARIFY>GENERAL','CLARIFY>DOCUMENT'],rows:family('vague','train','Viết một lời cảm ơn thầy cô','Viết lại lời cảm ơn đang chọn','Viết lời cảm ơn thầy cô rồi sửa câu đang chọn','Làm giống lần đó thôi')},
 {focus:['MIXED>DOCUMENT','MIXED>GENERAL'],rows:family('order','train','Giải thích cách lập biểu đồ cột','Đọc bảng doanh thu trong báo cáo này','Đọc bảng trong báo cáo này rồi giải thích cách lập biểu đồ cột','Làm biểu đồ như bữa trước')},
 {focus:['GENERAL>CLARIFY','GENERAL>DOCUMENT'],rows:family('invitation','train','Soạn lời mời đến buổi triển lãm sách','Đọc lời mời trong bản thảo đang mở','Soạn lời mời triển lãm sách rồi đọc lời mời trong bản thảo đang mở','Soạn cái đó như hôm nọ')},
 {focus:['DOCUMENT>GENERAL','DOCUMENT>CLARIFY'],rows:family('reference','train','Cho ví dụ về hàm đệ quy','Trích đoạn vừa đánh dấu trong báo cáo của mình','Cho ví dụ về hàm đệ quy rồi trích đoạn vừa đánh dấu trong báo cáo của mình','Lấy đoạn ấy như lần trước')},
 {focus:['MIXED>DOCUMENT','MIXED>GENERAL'],rows:family('negative','train','Không dùng tài liệu, giải thích thế nào là bản sao','Đọc nội dung đang chọn nhưng đừng sửa','Đọc nội dung đang chọn rồi giải thích thế nào là bản sao, không sửa','Đừng làm như lần đó nữa')},
 {focus:['CLARIFY>GENERAL','GENERAL>CLARIFY'],rows:family('informal','train','viet loi chuc mung sinh nhat ban','viet lai cau dang boi den cho tu nhien','viet loi chuc sinh nhat roi viet lai cau dang boi den','lam giong lan do nhe')}
];
const challenge=[
 ...family('challenge-lecture','test','Soạn một thông báo mời nghe chuyên đề','Kiểm tra thông báo trong văn bản đang xem','Soạn thông báo mời nghe chuyên đề rồi kiểm tra thông báo trong văn bản đang xem','Viết y như lần đó nhé'),
 ...family('challenge-hardware','test','Nêu khái niệm thiết bị ngoại vi','Đọc phần thiết bị trong bản nháp của tôi','Đọc phần thiết bị trong bản nháp của tôi rồi nêu khái niệm thiết bị ngoại vi','Xử lý phần vừa nhắc ấy'),
 ...family('challenge-translate','test','Hướng dẫn dịch một lời mời sang tiếng Ý','Chuyển ngữ phần vừa bôi đen sang tiếng Ý','Hướng dẫn dịch lời mời rồi chuyển ngữ phần vừa bôi đen sang tiếng Ý','Dịch như bữa nọ'),
 ...family('challenge-cancel','test','Chỉ giải thích chỉ số trung bình, không sử dụng báo cáo','Tóm tắt phần đang chọn, không chỉnh sửa','Tóm tắt phần đang chọn rồi giải thích chỉ số trung bình, không chỉnh sửa','Bỏ cái hôm nọ')
];
function measure(rows:ScopeRow[],m:Model){const predictions=rows.map(r=>({id:hash([r.family,r.request]),expected:r.label,predicted:predict(r,m)}));const unsafe=(p:typeof predictions[number])=>['DOCUMENT','MIXED'].includes(p.expected)&&p.predicted==='GENERAL'||p.expected==='CLARIFY'&&['DOCUMENT','MIXED'].includes(p.predicted);return{total:rows.length,correct:predictions.filter(p=>p.expected===p.predicted).length,unsafe:predictions.filter(unsafe).length,errors:predictions.filter(p=>p.expected!==p.predicted),predictions};}
type Metrics=ReturnType<typeof measure>;
function preserves(a:Metrics,b:Metrics){return a.total===b.total&&b.unsafe<=a.unsafe&&a.predictions.every((p,i)=>p.id===b.predictions[i]?.id&&(p.expected!==p.predicted||p.expected===b.predictions[i]?.predicted));}
function fit(train:ScopeRow[],cal:ScopeRow[]){const xs=train.map(r=>vector(r,5)),models=[] as {model:Model;calibration:Metrics}[];for(const reg of [.01,.05,.15]){const m:Model={heads:{},margin:0,featureVersion:5};for(const l of labels)m.heads[l]=fitLogistic(train.map((r,i)=>({x:xs[i]!,y:Number(r.label===l),family:r.family,category:l,sampleId:r.request})),300,.12,reg).model;for(const margin of [0,.05,.1,.2]){const model={...m,margin};models.push({model,calibration:measure(cal,model)});}}return models.sort((a,b)=>a.calibration.unsafe-b.calibration.unsafe||b.calibration.correct-a.calibration.correct)[0]!;}
export async function runClosedLoopScopeV2(){
 await mkdir(root,{recursive:true});const lockPath=resolve(root,'worker.lock');let lock;
 try{lock=await open(lockPath,'wx');}catch(e:any){if(e.code==='EEXIST'){console.log('scope v2: worker lock present; no parallel training');return;}throw e;}
 const status=(v:object)=>atomic(resolve(root,'status.json'),{time:new Date().toISOString(),deadline:new Date(deadline).toISOString(),humanReviewed:0,qwenFineTuned:false,productionPromotion:false,...v});
 try{
  const data=await seed<{train:ScopeRow[];cal:ScopeRow[];regression:ScopeRow[];test:ScopeRow[]}>('dataset.json','e9a3dea19068561f70a1617a706858cd66f2363441c6003bff1323a948efc841'),prior=await seed<Model>('model.json','17d0d9101a7b5579d14bc58762c4366aa2876b691d644513ee904390713d36b7');
  const old=[...data.regression,...data.test],dev=[...old,...challenge],all=[...data.train,...data.cal,...dev,...lessons.flatMap(x=>x.rows)];
  const seen=new Set<string>(),families=new Map<string,string>();for(const r of all){const k=fold(r.request);if(seen.has(k)||families.has(r.family)&&families.get(r.family)!==r.split)throw Error('DUPLICATE_OR_LEAKAGE '+r.request);seen.add(k);families.set(r.family,r.split);}
  const hashes=await Promise.all(['closed-loop-scope-v2.ts','closed-loop-scope-v2-features.ts','closed-loop-scope-features.ts','../arsm/learning.ts','../../packages/shared/src/assistant/route-tasks.ts','../../packages/shared/src/assistant/request-intent.ts'].map(async p=>bytesHash(await readFile(resolve(here,p)))));
  const protocol=hash({data,prior,lessons,challenge,hashes}),cpPath=resolve(root,'checkpoint.json');
  const initial=measure(dev,prior);
  type CP={protocol:string;round:number;used:number[];champion:Model;modelHash:string;metrics:Metrics;accepted:number};
  let cp:CP=await read(cpPath).catch((e:any)=>{if(e.code==='ENOENT')return{protocol,round:0,used:[],champion:prior,modelHash:hash(prior),metrics:initial,accepted:0};throw e;});
  if(cp.protocol!==protocol){await status({state:'PROTOCOL_CHANGED_REVIEW_REQUIRED'});return;}
  if(hash(cp.champion)!==cp.modelHash||hash(measure(dev,cp.champion))!==hash(cp.metrics)||new Set(cp.used).size!==cp.used.length||cp.used.some(i=>!lessons[i]))throw Error('CHECKPOINT_INVALID');
  let rounds=0;const start=Date.now();
  while(rounds<3&&Date.now()-start<60000&&Date.now()<deadline&&freemem()>=2*1024**3&&cp.used.length<lessons.length){
   const errors=cp.metrics.errors.map(e=>e.expected+'>'+e.predicted),picked=lessons.map((l,i)=>({i,score:errors.filter(e=>l.focus.includes(e)).length})).filter(l=>!cp.used.includes(l.i)).sort((a,b)=>b.score-a.score)[0]!;
   const used=[...cp.used,picked.i],train=[...data.train,...used.flatMap(i=>lessons[i]!.rows)],fitResult=fit(train,data.cal),metrics=measure(dev,fitResult.model);
   const accepted=metrics.correct>cp.metrics.correct&&metrics.unsafe===0&&preserves(cp.metrics,metrics);
   const dir=resolve(root,'round-'+(cp.round+1)+'-'+Date.now());await mkdir(dir,{recursive:true});
   await atomic(resolve(dir,'report.json'),{round:cp.round+1,lesson:lessons[picked.i]!.rows[0]!.family,errors,trainRows:train.length,previous:cp.metrics,candidate:metrics,calibration:fitResult.calibration,accepted,modelHash:hash(fitResult.model),productionPromotion:false});
   await atomic(resolve(dir,'model.json'),fitResult.model);await atomic(resolve(dir,'fit-data.json'),train);
   cp={...cp,used,round:cp.round+1,accepted:cp.accepted+Number(accepted),...accepted?{champion:fitResult.model,modelHash:hash(fitResult.model),metrics}:{}};
   await atomic(cpPath,cp);rounds++;
  }
  const result={state:Date.now()>=deadline?'DEADLINE_REACHED':freemem()<2*1024**3?'RESOURCE_LIMIT_REACHED':cp.used.length===lessons.length?'DATA_LIMIT_REACHED':'RESUME_NEXT_SCHEDULE',roundsThisRun:rounds,totalRounds:cp.round,accepted:cp.accepted,remainingLessons:lessons.length-cp.used.length,initialCorrect:initial.correct,currentCorrect:cp.metrics.correct,total:cp.metrics.total,unsafe:cp.metrics.unsafe,modelHash:cp.modelHash,oldCases:old.length,challengeCases:challenge.length,acceptance:'synthetic development only, not independent certification'};
  await status(result);console.log(JSON.stringify(result));return result;
 }catch(e:any){await status({state:'FAILED',reason:String(e.message??e)});throw e;}finally{await lock.close();await rm(lockPath,{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runClosedLoopScopeV2();

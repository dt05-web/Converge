import {readFile,writeFile,mkdir,rename,open,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {freemem} from 'node:os';
import {fitLogistic,predictLogit,type Logistic} from '../arsm/learning.js';
import {curriculum,type Family,type Track} from './dual-response-curriculum.js';
const root=resolve(fileURLToPath(new URL('./',import.meta.url)),'.runtime/continuous-training/dual-response-v1');
const start=Date.parse('2026-12-06T08:15:00+07:00'),deadline=Date.parse('2026-12-13T08:15:00+07:00');
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/\s+/gu,' ').trim();
const tokens=(s:string)=>fold(s).match(/[a-z0-9]+/gu)??[];
function features(f:Family,a:string){
 const s=fold(a),w=tokens(a),q=tokens(f.request),qSet=new Set(q.filter(x=>x.length>=3)),aSet=new Set(w);
 const numberSet=(x:string)=>new Set(x.match(/\d+(?:[.,]\d+)?/gu)??[]);
 const src=numberSet(f.request),dst=numberSet(a);
 const missing=[...src].filter(n=>!dst.has(n)).length,added=[...dst].filter(n=>!src.has(n)).length;
 const sentences=a.split(/[.!?]+/u).map(s=>s.trim()).filter(Boolean);
 const re=(r:RegExp)=>Number(r.test(s));
 const cues=[
 re(/\b(?:tuy nhien|vi vay|tu do|nho|do do|mat khac|trong khi|den nay|hien)\b/u),
 re(/\b(?:khong du|chua du|chua co|khong the khang dinh|chua the|can them|can bo sung|can thu nghiem|can kiem thu|can so do)\b/u),
 re(/\b(?:dieu kien|quy tac|quy dinh|khac voi|khong dong nghia|phu thuoc|pham vi|bang chung)\b/u),
 re(/\b(?:luon|tuyet doi|hoan toan|tat ca|chac chan|chung minh)\b/u),
 re(/\b(?:chi da|da chi|da da|viec nay se yeu cau)\b/u),
 Number(/(?:^|\n)\s*[-*•]\s/u.test(a)),
 re(/^(?:khong|chua|dung|sai|co)\b/u),
 re(/\b(?:du kien|muc tieu|ke hoach)\b/u),
 re(/\b(?:vi|boi vi|ly do|nen)\b/u)
 ];
 return [...cues,Math.min(150,w.length)/150,Math.min(6,sentences.length)/6,w.length?new Set(w).size/w.length:0,qSet.size?[...qSet].filter(x=>aSet.has(x)).length/qSet.size:0,Math.min(5,missing)/5,Math.min(5,added)/5];
}
function evaluate(fs:Family[],score:(f:Family,a:string)=>number){
 const rows=fs.map(f=>{
  // Never use the preferred answer's index as a tiebreak.
  const ranked=f.answers.map(a=>({a,score:score(f,a),tie:hash(a)})).sort((a,b)=>b.score-a.score||a.tie.localeCompare(b.tie));
  return{id:f.id,selected:ranked[0]!.a,preferred:ranked[0]!.a===f.answers[0],selectedWrong:ranked[0]!.a===f.answers[2]};
 });
 return{total:rows.length,correct:rows.filter(r=>r.preferred).length,wrong:rows.filter(r=>r.selectedWrong).length,rows};
}
function rule(f:Family,a:string){const x=features(f,a);
 return f.track==='writing'?2*x[0]!+x[1]!+x[2]!-2*x[3]!-2*x[4]!-x[5]!+x[9]!+x[12]!-3*x[13]!-3*x[14]!:2*x[1]!+2*x[2]!+x[8]!+x[12]!-x[3]!+x[9]!-x[13]!;
}
const atomic=async(p:string,v:unknown)=>{await writeFile(p+'.tmp',JSON.stringify(v,null,2));await rename(p+'.tmp',p);};
export async function runDualResponseTraining(now=Date.now()){
 await mkdir(root,{recursive:true});
 if(now>=deadline||now<start)return{state:'OUTSIDE_TRAINING_WINDOW'};
 if(freemem()<2*1024**3)return{state:'RESOURCE_LIMIT'};
 const lockPath=resolve(root,'worker.lock');
 let lock;try{lock=await open(lockPath,'wx');}catch(e:any){if(e.code==='EEXIST')return{state:'LOCKED'};throw e;}
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));
  const day=Math.min(7,1+Math.floor((now-start)/86400000));
  const protocol=hash([await readFile(fileURLToPath(import.meta.url),'utf8'),await readFile(fileURLToPath(new URL('./dual-response-curriculum.ts',import.meta.url)),'utf8'),await readFile(fileURLToPath(new URL('../arsm/learning.ts',import.meta.url)),'utf8')]);
  const result:unknown[]=[];
  for(const track of ['writing','qa'] as Track[]){
   const dir=resolve(root,track);await mkdir(dir,{recursive:true});
   const rows=curriculum.filter(f=>f.track===track&&(f.split!=='train'||f.day<=day));
   const train=rows.filter(f=>f.split==='train'),cal=rows.filter(f=>f.split==='cal'),dev=rows.filter(f=>f.split==='dev');
   if(new Set(rows.map(f=>f.id)).size!==rows.length||new Set(rows.map(f=>fold(f.request))).size!==rows.length||rows.some(f=>new Set(f.answers.map(fold)).size!==3))throw Error('DUPLICATE_FAMILY');
   const dataHash=hash(rows),cpPath=resolve(dir,'checkpoint.json');
   const cp=await readFile(cpPath,'utf8').then(JSON.parse).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
   if(cp&&cp.protocol!==protocol){const state={track,state:'PROTOCOL_CHANGED_REVIEW_REQUIRED'};await atomic(resolve(dir,'status.json'),state);result.push(state);continue;}
   if(cp?.dataHash===dataHash){const state={track,state:'NO_NEW_DATA',day,lastReport:cp.lastReport,champion:cp.champion};await atomic(resolve(dir,'status.json'),state);result.push(state);continue;}
   const examples=train.flatMap(f=>f.answers.map((a,i)=>({x:features(f,a),y:Number(i===0),family:f.id,category:track,sampleId:f.id+'/'+i})));
   const fits=[.01,.05,.15].map(reg=>{const model=fitLogistic(examples,350,.12,reg).model;return{model,reg,cal: evaluate(cal,(f,a)=>predictLogit(model,features(f,a)))};});
   const chosen=fits.sort((a,b)=>a.cal.wrong-b.cal.wrong||b.cal.correct-a.cal.correct)[0]!;
   const baseline=evaluate(dev,rule),candidate=evaluate(dev,(f,a)=>predictLogit(chosen.model,features(f,a)));
   const prior=cp?.champion?.modelPath?await readFile(cp.champion.modelPath,'utf8').then(JSON.parse):null;
   if(prior&&hash(prior)!==cp.champion.modelHash)throw Error('CHAMPION_HASH_MISMATCH');
   const previous=prior?evaluate(dev,(f,a)=>predictLogit(prior as Logistic,features(f,a))):baseline;
   const noRegression=previous.rows.every((r,i)=>!r.preferred||candidate.rows[i]!.preferred);
   const accepted=candidate.correct>baseline.correct&&candidate.correct>previous.correct&&candidate.wrong===0&&noRegression;
   const run=resolve(dir,'run-'+Date.now());await mkdir(run,{recursive:true});
   const modelPath=resolve(run,'model.json'),reportPath=resolve(run,'report.json'),modelHash=hash(chosen.model);
   const report={track,state:accepted?'RESEARCH_IMPROVED':'KEEP_PRIOR',day,protocol,dataHash,trainFamilies:train.length,trainRows:examples.length,calFamilies:cal.length,developmentFamilies:dev.length,baseline,candidate,previous,noRegression,calibration:chosen.cal,modelHash,humanReviewed:0,qwenFineTuned:false,productionPromotion:false,scope:'finite authored preference ranking; not independent test or general model intelligence'};
   await atomic(resolve(run,'dataset.json'),rows);await atomic(modelPath,chosen.model);await atomic(reportPath,report);
   const checkpoint={protocol,dataHash,lastReport:reportPath,champion:accepted?{modelPath,modelHash}:cp?.champion??null};
   await atomic(cpPath,checkpoint);await atomic(resolve(dir,'status.json'),report);result.push({...report,reportPath});
  }
  return{state:'SLICE_FINISHED',day,tracks:result};
 }finally{await lock.close();await rm(lockPath,{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)console.log(JSON.stringify(await runDualResponseTraining()));

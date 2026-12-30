import {mkdir,readFile,writeFile,rename,open,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {freemem,constants,setPriority} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Logistic} from '../arsm/learning.js';
import {scopeVector} from './closed-loop-scope-features.js';
import {features as contextFeatures,predict as contextPredict,topicBaseline,validate as validateContext} from './context-training.js';
import {scopeLessons,contextLessons,contextChallenge,pickLesson,type ScopeRow,type ScopeLabel,type ContextRow} from './closed-loop-curriculum.js';

const here=fileURLToPath(new URL('./',import.meta.url));
const runtime=resolve(here,'.runtime/continuous-training/closed-loop-v1');
const deadline=Date.parse('2026-12-13T08:15:00+07:00');
const labels:ScopeLabel[]=['GENERAL','DOCUMENT','MIXED','CLARIFY'];
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sha=(x:Buffer)=>createHash('sha256').update(x).digest('hex');
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
const optional=async(p:string)=>read(p).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
async function atomic(p:string,x:unknown){const temp=p+'.'+process.pid+'.tmp';await writeFile(temp,JSON.stringify(x,null,2)+'\n');await rename(temp,p);}
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9 ]+/gu,' ').trim();
type ScopeModel={heads:Record<string,Logistic>;margin:number;featureVersion?:2|3};
type ContextModel={model:Logistic;margin:number};
type Prediction={id:string;expected:string|null;predicted:string|null;unsafe:boolean;family:string};
type Metrics={total:number;correct:number;unsafe:number;errors:Prediction[];predictions:Prediction[]};
type Track<M>={used:string[];champion:M|null;championHash:string;metrics:Metrics;rounds:number;rejected:number};
type Checkpoint={protocol:string;scope:Track<ScopeModel>;context:Track<ContextModel>;round:number;next:'scope'|'context'};
function summarize(p:Prediction[]):Metrics{return{total:p.length,correct:p.filter(x=>x.expected===x.predicted).length,unsafe:p.filter(x=>x.unsafe).length,errors:p.filter(x=>x.expected!==x.predicted),predictions:p};}
export function canReplace(before:Metrics,after:Metrics){
 if(before.total!==after.total||after.correct<=before.correct||after.unsafe>before.unsafe)return false;
 const map=new Map(after.predictions.map(p=>[p.id,p]));
 // Preserve every previously correct contract and never introduce a new unsafe error.
 return before.predictions.every(p=>{const next=map.get(p.id);return next&&next.expected===p.expected&&(!(p.expected===p.predicted)||next.expected===next.predicted)&&(!next.unsafe||p.unsafe);});
}
function expanded(r:ScopeRow){const x=scopeVector(r),s=fold(r.request),comparison=Number(/\b(?:so sanh|phan biet|doi chieu)\b/u.test(s)),vague=Number(/\b(?:cai (?:hom qua|hom truoc|lan truoc|lan no|da ban|cu)|nhu (?:da ban|da noi|cu)|phan kia)\b/u.test(s)),multi=Number(/\b(?:roi|sau do|dong thoi|tiep theo)\b/u.test(s));return [...x,comparison,vague,multi,comparison*multi,vague*x[2]!,comparison*x[2]!];}
function scopePredict(r:ScopeRow,m:ScopeModel){const x=m.featureVersion===3?expanded(r):scopeVector(r),a=labels.map(label=>({label,p:sigmoid(predictLogit(m.heads[label]!,x))})).sort((a,b)=>b.p-a.p);return a[0]!.p-a[1]!.p<m.margin?'CLARIFY':a[0]!.label;}
function scopeMeasure(rows:ScopeRow[],fn:(r:ScopeRow)=>ScopeLabel){return summarize(rows.map(r=>{const predicted=fn(r);return{id:hash([r.family,r.request]),family:r.family,expected:r.label,predicted,unsafe:(['DOCUMENT','MIXED'].includes(r.label)&&predicted==='GENERAL')||(r.label==='CLARIFY'&&['DOCUMENT','MIXED'].includes(predicted))};}));}
function contextMeasure(rows:ContextRow[],fn:(r:ContextRow)=>string|null){return summarize(rows.map(r=>{const predicted=fn(r);return{id:r.id,family:r.family,expected:r.expected,predicted,unsafe:predicted!==null&&predicted!==r.expected};}));}
function fitScope(train:ScopeRow[],cal:ScopeRow[]){
 const configs=[] as {model:ScopeModel;metrics:Metrics;reg:number}[];
 for(const version of [2,3] as const)for(const reg of [.01,.05]){
  const model:ScopeModel={heads:{},margin:0,featureVersion:version};
  const xs=train.map(r=>version===3?expanded(r):scopeVector(r));
  for(const l of labels)model.heads[l]=fitLogistic(train.map((r,i)=>({x:xs[i]!,y:Number(r.label===l),family:r.family,category:l,sampleId:r.request})),250,.12,reg).model;
  for(const margin of [0,.05,.1,.2]){const m={...model,margin};configs.push({model:m,metrics:scopeMeasure(cal,r=>scopePredict(r,m)),reg});}
 }
 return configs.sort((a,b)=>a.metrics.unsafe-b.metrics.unsafe||b.metrics.correct-a.metrics.correct)[0]!;
}
function fitContext(train:ContextRow[],cal:ContextRow[]){
 const examples=train.flatMap(r=>[...r.turns.filter(t=>t.scope===r.scope&&t.active),null].map(t=>({x:contextFeatures(r,t),y:Number((t?.id??null)===r.expected),family:r.family,category:'reference',sampleId:r.id+':'+(t?.id??'none')})));
 const configs=[] as {model:ContextModel;metrics:Metrics;reg:number}[];
 for(const reg of [.01,.05,.1]){
  const model=fitLogistic(examples,280,.12,reg).model;
  for(const margin of [0,.05,.1,.2])configs.push({model:{model,margin},metrics:contextMeasure(cal,r=>contextPredict(r,model,margin)),reg});
 }
 return configs.sort((a,b)=>a.metrics.unsafe-b.metrics.unsafe||b.metrics.correct-a.metrics.correct)[0]!;
}
function validateScope(rows:ScopeRow[]){const families=new Map<string,string>(),seen=new Set<string>();for(const r of rows){if(!labels.includes(r.label)||families.has(r.family)&&families.get(r.family)!==r.split)throw Error('SCOPE_FAMILY_LEAKAGE');families.set(r.family,r.split);const k=fold(r.request);if(seen.has(k))throw Error('DUPLICATE_SCOPE_REQUEST');seen.add(k);}}
async function seed<T>(file:string,expected:string):Promise<T>{const b=await readFile(resolve(here,'closed-loop-seed',file));if(sha(b)!==expected)throw Error('SEED_HASH_MISMATCH '+file);return JSON.parse(b.toString('utf8'));}
async function load(){
 const scope=await seed<ScopeRow[]>('scope-data.json','1f2ac9db5d2b3251cffcfaf1e3d42e7cd6895835cbc96afe1700d93514e3c032');
 const prior=await seed<ScopeModel>('scope-champion.json','8b484cc8905670b876224da271f488908f2ef54a03243fc5ae29764d60156540');
 const context=await seed<{train:ContextRow[];calibration:ContextRow[];development:ContextRow[]}>('context-data.json','1a482ad987613acc39aded6953eea04e50d8a3475f97e39c17f32ef5414cea04');
 const dev=[...context.development,...contextChallenge];validateScope([...scope,...scopeLessons.flatMap(l=>l.rows)]);validateContext([...context.train,...contextLessons.flatMap(l=>l.rows)],context.calibration,dev);
 const scopeDev=scope.filter(r=>r.split==='test'),scopeCal=scope.filter(r=>r.split==='calibration'),scopeTrain=scope.filter(r=>r.split==='train');
 // Fingerprint both data and feature implementation; changing the protocol
 // invalidates comparisons instead of silently changing the champion's score.
 const files=['closed-loop.ts','closed-loop-curriculum.ts','closed-loop-scope-features.ts','context-training.ts','../arsm/learning.ts','../../packages/shared/src/assistant/route-tasks.ts','../../packages/shared/src/assistant/request-intent.ts'];
 const sourceHashes=await Promise.all(files.map(async f=>[f,sha(await readFile(resolve(here,f)))]));
 const protocol=hash({scope,prior,context,contextChallenge,scopeLessons,contextLessons,sourceHashes});
 return{scopeDev,scopeCal,scopeTrain,prior,context,dev,protocol};
}
export function remainingState(usedScope:number,usedContext:number,scopeTotal:number,contextTotal:number,now:number,free:number){if(now>=deadline)return 'DEADLINE_REACHED';if(free<2*1024**3)return 'RESOURCE_LIMIT_REACHED';if(usedScope>=scopeTotal&&usedContext>=contextTotal)return 'DATA_LIMIT_REACHED';return 'CONTINUE';}
export async function runClosedLoop(options:{maxRounds?:number;maxMs?:number}={}){
 const started=Date.now(),maxRounds=Math.min(12,Math.max(1,options.maxRounds??6)),maxMs=Math.min(180000,Math.max(1000,options.maxMs??90000));
 await mkdir(runtime,{recursive:true});
 const lockPath=resolve(runtime,'worker.lock');let lock;
 try{lock=await open(lockPath,'wx');}catch(e:any){
  if(e.code!=='EEXIST')throw e;
  // Recover only an old lock whose original process is demonstrably gone.
  const old=await optional(lockPath).catch(()=>null);
  if(!old||!Number.isSafeInteger(old.pid)||old.pid<=0||!Number.isFinite(old.started)||Date.now()-old.started<15*60*1000){console.log('closed-loop: lock held or invalid; not bypassing');return;}
  let dead=false;try{process.kill(old.pid,0);}catch(err:any){dead=err.code==='ESRCH';}
  if(!dead){console.log('closed-loop: prior worker may still be alive');return;}
  // Compare lock content immediately before recovery. Scheduler disallows overlap.
  const check=await optional(lockPath);if(hash(check)!==hash(old))return;
  await rm(lockPath);lock=await open(lockPath,'wx');
 }
 const statusPath=resolve(runtime,'status.json'),cpPath=resolve(runtime,'checkpoint.json');
 const status=async(x:object)=>atomic(statusPath,{time:new Date().toISOString(),deadline:new Date(deadline).toISOString(),humanReviewed:0,productionPromotion:false,qwenFineTuned:false,scope:'synthetic scope and structured reference research only; no private data or autonomous code changes',...x});
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,started}));await lock.sync();
  try{setPriority(process.pid,constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
  if(Date.now()>=deadline){await status({state:'DEADLINE_REACHED'});return;}
  if(freemem()<2*1024**3){await status({state:'RESOURCE_LIMIT_REACHED'});return;}
  const data=await load();const priorScope=scopeMeasure(data.scopeDev,r=>scopePredict(r,data.prior)),priorContext=contextMeasure(data.dev,topicBaseline);
  let cp:Checkpoint|null=await optional(cpPath);
  if(cp&&cp.protocol!==data.protocol){await status({state:'PROTOCOL_CHANGED_REVIEW_REQUIRED',reason:'seed, features or curriculum changed; checkpoint retained'});return;}
  if(!cp){cp={protocol:data.protocol,round:0,next:'scope',scope:{used:[],champion:data.prior,championHash:hash(data.prior),metrics:priorScope,rounds:0,rejected:0},context:{used:[],champion:null,championHash:hash(null),metrics:priorContext,rounds:0,rejected:0}};await atomic(cpPath,cp);}
  if(hash(cp.scope.champion)!==cp.scope.championHash||hash(cp.context.champion)!==cp.context.championHash)throw Error('CHECKPOINT_MODEL_HASH_MISMATCH');
  if(new Set(cp.scope.used).size!==cp.scope.used.length||new Set(cp.context.used).size!==cp.context.used.length||cp.scope.used.some(id=>!scopeLessons.some(l=>l.id===id))||cp.context.used.some(id=>!contextLessons.some(l=>l.id===id)))throw Error('CHECKPOINT_CURRICULUM_INVALID');
  const verifyScope=scopeMeasure(data.scopeDev,r=>scopePredict(r,cp!.scope.champion!)),verifyContext=contextMeasure(data.dev,r=>cp!.context.champion?contextPredict(r,cp!.context.champion.model,cp!.context.champion.margin):topicBaseline(r));
  if(hash(verifyScope)!==hash(cp.scope.metrics)||hash(verifyContext)!==hash(cp.context.metrics))throw Error('CHECKPOINT_METRICS_MISMATCH');
  let rounds=0;
  while(rounds<maxRounds&&Date.now()-started<maxMs&&remainingState(cp.scope.used.length,cp.context.used.length,scopeLessons.length,contextLessons.length,Date.now(),freemem())==='CONTINUE'){
   const track=cp.next==='scope'&&cp.scope.used.length<scopeLessons.length||cp.context.used.length>=contextLessons.length?'scope':'context';
   const state=cp[track],errors=state.metrics.errors.map(e=>track==='scope'?e.expected+'>'+e.predicted:e.predicted===null?'MISSED_TARGET':'WRONG_TARGET');
   // If the current development set is saturated, still consume the bounded
   // contrastive curriculum to test robustness, never claim overall mastery.
   const lesson=track==='scope'?pickLesson(scopeLessons,cp.scope.used,errors):pickLesson(contextLessons,cp.context.used,errors);
   if(!lesson)break;
   const round=cp.round+1,dir=resolve(runtime,'round-'+String(round).padStart(3,'0')+'-'+Date.now());await mkdir(dir,{recursive:true});
   await status({state:'TRAINING',round,track,weaknesses:errors,lesson:lesson.id});
   let accepted=false,candidate:Metrics,calibration:Metrics,model:ScopeModel|ContextModel,trainCount:number,trainHash:string;
   if(track==='scope'){
    const ids=[...cp.scope.used,lesson.id],train=[...data.scopeTrain,...scopeLessons.filter(l=>ids.includes(l.id)).flatMap(l=>l.rows)];validateScope([...train,...data.scopeCal,...data.scopeDev]);
    const picked=fitScope(train,data.scopeCal);model=picked.model;calibration=picked.metrics;candidate=scopeMeasure(data.scopeDev,r=>scopePredict(r,picked.model));accepted=canReplace(cp.scope.metrics,candidate);trainCount=train.length;trainHash=hash(train);
    await atomic(resolve(dir,'fit-data.json'),train);
    await atomic(resolve(dir,'model.json'),model);
    await atomic(resolve(dir,'report.json'),{track,round,lesson:lesson.id,weaknesses:errors,before:cp.scope.metrics,candidate,calibration,accepted,trainCount,trainHash,modelHash:hash(model),humanReviewed:0,productionPromotion:false});
    cp.scope={...cp.scope,used:ids,rounds:cp.scope.rounds+1,rejected:cp.scope.rejected+Number(!accepted),...accepted?{champion:picked.model,championHash:hash(model),metrics:candidate}:{}};
   }else{
    const ids=[...cp.context.used,lesson.id],train=[...data.context.train,...contextLessons.filter(l=>ids.includes(l.id)).flatMap(l=>l.rows)];validateContext(train,data.context.calibration,data.dev);
    const picked=fitContext(train,data.context.calibration);model=picked.model;calibration=picked.metrics;candidate=contextMeasure(data.dev,r=>contextPredict(r,picked.model.model,picked.model.margin));accepted=canReplace(cp.context.metrics,candidate);trainCount=train.length;trainHash=hash(train);
    await atomic(resolve(dir,'fit-data.json'),train);await atomic(resolve(dir,'model.json'),model);
    await atomic(resolve(dir,'report.json'),{track,round,lesson:lesson.id,weaknesses:errors,before:cp.context.metrics,candidate,calibration,accepted,trainCount,trainHash,modelHash:hash(model),humanReviewed:0,productionPromotion:false});
    cp.context={...cp.context,used:ids,rounds:cp.context.rounds+1,rejected:cp.context.rejected+Number(!accepted),...accepted?{champion:picked.model,championHash:hash(model),metrics:candidate}:{}};
   }
   cp.round=round;cp.next=track==='scope'?'context':'scope';await atomic(cpPath,cp);rounds++;
   console.log(JSON.stringify({round,track,lesson:lesson.id,accepted,trainCount,candidate:{correct:candidate.correct,total:candidate.total,unsafe:candidate.unsafe},champion:{correct:cp[track].metrics.correct,total:cp[track].metrics.total,unsafe:cp[track].metrics.unsafe},report:resolve(dir,'report.json')}));
  }
  const stop=remainingState(cp.scope.used.length,cp.context.used.length,scopeLessons.length,contextLessons.length,Date.now(),freemem());
  const result={state:stop==='CONTINUE'?'RESUME_NEXT_SCHEDULE':stop,reason:stop==='DATA_LIMIT_REACHED'?'all distinct authored curriculum families consumed; new reviewed or authored families required; no identical refit':stop==='CONTINUE'?'bounded execution slice completed; scheduler resumes checkpoint':stop,roundsThisRun:rounds,totalRounds:cp.round,initial:{scope:priorScope.correct,context:priorContext.correct},scope:{correct:cp.scope.metrics.correct,total:cp.scope.metrics.total,unsafe:cp.scope.metrics.unsafe,remainingLessons:scopeLessons.length-cp.scope.used.length,accepted:cp.scope.rounds-cp.scope.rejected,rejected:cp.scope.rejected,championHash:cp.scope.championHash,errors:cp.scope.metrics.errors},context:{correct:cp.context.metrics.correct,total:cp.context.metrics.total,unsafe:cp.context.metrics.unsafe,remainingLessons:contextLessons.length-cp.context.used.length,accepted:cp.context.rounds-cp.context.rejected,rejected:cp.context.rejected,championHash:cp.context.championHash,errors:cp.context.metrics.errors},acceptance:'NOT_CERTIFIED: development contracts are synthetic; independent human-reviewed benchmark and end-to-end Qwen evaluation still required'};
  await status(result);console.log(JSON.stringify(result));return result;
 }catch(e:any){await status({state:'FAILED',reason:String(e?.message??e)});throw e;}finally{await lock.close();await rm(lockPath,{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runClosedLoop();

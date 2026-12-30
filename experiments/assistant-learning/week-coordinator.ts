import {mkdir,readFile,writeFile,rename,open,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {freemem} from 'node:os';
import {activeMilestone,milestones,weekEnd,type Job} from './week-plan.js';
const repo=fileURLToPath(new URL('../../',import.meta.url));
const root=resolve(repo,'experiments/assistant-learning/.runtime/continuous-training/week-all-phases-v1');
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
type Evidence={date:string;jobId:string;kind:Job['kind'];state:'CHECK_EXECUTED'|'FAILED'|'TIMEOUT'|'BLOCKED';attempt:number;exitCode:number|null;startedAt:string;elapsedMs:number;logPath:string;logHash:string;scope:string};
const atomic=async(path:string,data:unknown)=>{await writeFile(path+'.tmp',JSON.stringify(data,null,2));await rename(path+'.tmp',path);};
async function readJson<T>(path:string):Promise<T|null>{return readFile(path,'utf8').then(s=>JSON.parse(s) as T).catch(e=>{if(e.code==='ENOENT')return null;throw e;});}
async function runJob(job:Job,ms:number){
 // No shell, network tools, actual user documents or production service calls.
 // Existing test suites use fixtures; ARSM eligibility runs without bundle.
 return new Promise<{code:number|null;timedOut:boolean;log:string}>((done)=>{
  let log='',timedOut=false,settled=false;
  const child=spawn(process.execPath,job.args,{cwd:repo,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NO_COLOR:'1',FORCE_COLOR:'0',RUN_REAL_LOCAL_MERGE:'0'}});
  const append=(v:Buffer)=>{log+=v.toString('utf8');if(log.length>400000)log=log.slice(-400000);};
  child.stdout.on('data',append);child.stderr.on('data',append);
  const timer=setTimeout(()=>{timedOut=true;child.kill();},ms);
  const finish=(code:number|null)=>{if(settled)return;settled=true;clearTimeout(timer);done({code,timedOut,log});};
  child.on('error',e=>{append(Buffer.from(String(e)));finish(null);});
  child.on('close',finish);
 });
}
async function report(now:number){
 const rows=[];
 for(const m of milestones){
  const checks=[];
  for(const j of m.jobs){const e=await readJson<Evidence>(resolve(root,m.date,j.id+'.json'));checks.push({jobId:j.id,kind:j.kind,execution:e?.state??'NOT_RUN',evidence:e??null});}
  rows.push({date:m.date,phase:m.phase,goal:m.goal,training:m.training,checks,acceptanceCriteria:m.acceptance,acceptance:'NOT_ACCEPTED_UNTIL_INDEPENDENT_REVIEW'});
 }
 const snapshot={generatedAt:new Date(now).toISOString(),deadline:new Date(weekEnd).toISOString(),active:activeMilestone(now)?.phase??null,phases:rows,overall:'NOT_ACCEPTED',qwenFineTuned:false,productionPromotion:false,note:'Scheduled checks measure code execution only. Exit 0 is not proof of model quality or eligible training labels. Existing research tracks have independent reports. No human-reviewed evidence certified by this coordinator.'};
 await atomic(resolve(root,'week-status.json'),snapshot);
 return snapshot;
}
export async function runWeekCoordinator(now=Date.now()){
 await mkdir(root,{recursive:true});
 const m=activeMilestone(now);
 if(!m)return {state:'OUTSIDE_WINDOW'};
 const lockPath=resolve(root,'worker.lock');
 let lock;try{lock=await open(lockPath,'wx');}catch(e:any){if(e.code==='EEXIST')return{state:'LOCKED'};throw e;}
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));
  const dir=resolve(root,m.date);await mkdir(dir,{recursive:true});
  // One bounded job per scheduled invocation. A failure gets one additional
  // attempt that day; earlier logs are kept, no endless rerun of passing tests.
  for(const j of m.jobs){
   const previous=await readJson<Evidence>(resolve(dir,j.id+'.json'));
   if(previous?.state==='CHECK_EXECUTED'||(previous?.attempt??0)>=2)continue;
   if(freemem()<2*1024**3||weekEnd-Date.now()<10000)break;
   const started=Date.now(),attempt=(previous?.attempt??0)+1;
   const execution=await runJob(j,Math.min(j.timeoutMs,weekEnd-Date.now()-5000));
   const logPath=resolve(dir,j.id+'-attempt-'+attempt+'-'+started+'.log');
   await writeFile(logPath,execution.log);
   const evidence:Evidence={date:m.date,jobId:j.id,kind:j.kind,state:execution.timedOut?'TIMEOUT':execution.code===0?'CHECK_EXECUTED':'FAILED',attempt,exitCode:execution.code,startedAt:new Date(started).toISOString(),elapsedMs:Date.now()-started,logPath,logHash:sha(execution.log),scope:j.kind==='eligibility'?'Read report for label eligibility; CLI exit zero alone is not eligibility.':'Code verification; not independent semantic model acceptance.'};
   await atomic(resolve(dir,j.id+'.json'),evidence);
   await report(now);
   return {state:'JOB_RECORDED',phase:m.phase,evidence};
  }
  await report(now);
  return{state:m.jobs.length?'NO_PENDING_JOB_TODAY':'FINAL_STATUS_SNAPSHOT',phase:m.phase};
 }finally{await lock.close();await rm(lockPath,{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)console.log(JSON.stringify(await runWeekCoordinator()));

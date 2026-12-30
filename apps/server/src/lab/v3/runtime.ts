import { spawn,type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import type { RuntimeObservationResult,TrainingInput } from '@converge/shared';
import { analysisInputs } from '../hybrid/facts.js';
import { inputHash } from '../objective.js';
type Job={id:string;input:TrainingInput;copies:ReturnType<typeof analysisInputs>['copies'];representations:Record<string,string>;contextComplete:boolean;key:string;started:number;resolve:(value:RuntimeObservationResult)=>void;timer:ReturnType<typeof setTimeout>;cleanup:()=>void};
export type RuntimeOptions={enabled:boolean;python:string;repoDir:string;timeoutMs?:number;startupMs?:number;maxConcurrency?:number;maxQueue?:number;cacheCapacity?:number};
export class RuntimeSemanticService{
 private child:ChildProcessWithoutNullStreams|null=null;private starting:Promise<boolean>|null=null;private readyResolve:((ready:boolean)=>void)|null=null;private modelVersion:string|null=null;private buffer='';private queue:Job[]=[];private active=new Map<string,Job>();private cache=new Map<string,RuntimeObservationResult>();private closed=false;
 readonly metrics={workerStarts:0,modelLoads:0,requests:0,cacheHits:0,inferences:0,cpuMs:0,workerPid:null as number|null};
 constructor(private readonly options:RuntimeOptions){}
 private response(status:RuntimeObservationResult['status'],hash:string,complete:boolean,reason:string|null,started:number):RuntimeObservationResult{return{status,observations:[],modelVersion:this.modelVersion,representationHash:hash,cacheHit:false,truncated:false,contextComplete:complete,latencyMs:performance.now()-started,reason};}
 private settle(job:Job,result:RuntimeObservationResult){clearTimeout(job.timer);job.cleanup();this.active.delete(job.id);this.queue=this.queue.filter(item=>item.id!==job.id);job.resolve(result);}
 private stop(status:RuntimeObservationResult['status'],reason:string,requestedId?:string){const child=this.child;this.child=null;this.modelVersion=null;this.starting=null;this.readyResolve?.(false);this.readyResolve=null;this.buffer='';for(const job of [...this.active.values(),...this.queue])this.settle(job,this.response(requestedId&&job.id!==requestedId?'UNAVAILABLE':status,job.key,job.contextComplete,reason,job.started));child?.kill();}
 private async warm():Promise<boolean>{
  if(this.modelVersion&&this.child)return true;if(this.starting)return this.starting;
  this.starting=new Promise<boolean>(ready=>{this.readyResolve=ready;let startup:ReturnType<typeof setTimeout>;
    const child=spawn(this.options.python,['-u','-B',resolve(this.options.repoDir,'apps/server/src/lab/v3/runtime-worker.py'),this.options.repoDir],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,PYTHONIOENCODING:'utf-8',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}});this.child=child;this.metrics.workerStarts++;this.metrics.workerPid=child.pid??null;child.stdout.setEncoding('utf8');
    startup=setTimeout(()=>{if(this.child===child)this.stop('UNAVAILABLE','MODEL_STARTUP_TIMEOUT');},this.options.startupMs??30000);
    child.stdin.on('error',()=>{});child.stderr.on('data',()=>{});
    child.stdout.on('data',chunk=>{if(this.child!==child)return;this.buffer+=chunk.toString('utf8');if(this.buffer.length>2_000_000){this.stop('UNAVAILABLE','WORKER_OUTPUT_LIMIT');return;}let at;while((at=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);try{const result=JSON.parse(line);if(result.type==='ready'){clearTimeout(startup);this.modelVersion=result.modelVersion;this.metrics.modelLoads++;this.readyResolve?.(true);this.readyResolve=null;this.starting=null;void this.drain();}else if(result.type==='unavailable'){clearTimeout(startup);this.stop('UNAVAILABLE',result.reason);}else if(result.id){const job=this.active.get(result.id);if(!job)continue;if(result.type!=='result'){this.settle(job,this.response('UNAVAILABLE','',job.contextComplete,'LOCAL_INFERENCE_FAILED',job.started));}else{this.metrics.inferences=result.inferences;this.metrics.cpuMs+=result.cpuMs??0;const value:RuntimeObservationResult={status:'READY',observations:result.observations,modelVersion:this.modelVersion,representationHash:job.key,cacheHit:false,truncated:result.truncated,contextComplete:job.contextComplete,latencyMs:performance.now()-job.started,reason:null};this.cache.set(job.key,value);while(this.cache.size>(this.options.cacheCapacity??64))this.cache.delete(this.cache.keys().next().value!);this.settle(job,value);}void this.drain();}}catch{this.stop('UNAVAILABLE','INVALID_WORKER_PROTOCOL');}}});
    child.on('error',()=>{clearTimeout(startup);if(this.child===child)this.stop('UNAVAILABLE','LOCAL_PYTHON_UNAVAILABLE');});child.on('exit',()=>{clearTimeout(startup);if(this.child===child)this.stop('UNAVAILABLE','LOCAL_WORKER_EXITED');});
  });return this.starting;
 }
 private async drain(){if(!this.child||!this.modelVersion||this.closed)return;const available=Math.max(0,Math.min(4,this.options.maxConcurrency??2)-this.active.size),batch=this.queue.splice(0,available);for(const job of batch)this.active.set(job.id,job);if(batch.length)this.child.stdin.write(JSON.stringify({batch:batch.map(({id,input,copies,representations,contextComplete})=>({id,input,inputHash:inputHash(input),copies,representations,contextComplete}))})+'\n');}
 async infer(input:TrainingInput,{signal,contextComplete=true}:{signal?:AbortSignal;contextComplete?:boolean}={}):Promise<RuntimeObservationResult>{
  const started=performance.now();this.metrics.requests++;
  if(!this.options.enabled||this.closed)return this.response('DISABLED','',contextComplete,'LOCAL_RUNTIME_DISABLED',started);
  if(signal?.aborted)return this.response('CANCELLED','',contextComplete,'REQUEST_CANCELLED',started);
  if(Object.values(input).some(text=>text.length>6000))return this.response('UNAVAILABLE','',false,'REGION_LIMIT_6000_CHARACTERS',started);
  if(this.queue.length+this.active.size>=(this.options.maxQueue??8)+(this.options.maxConcurrency??2))return this.response('SATURATED','',contextComplete,'RUNTIME_QUEUE_LIMIT',started);
  let copies:ReturnType<typeof analysisInputs>['copies'];try{copies=analysisInputs(input).copies;}catch{return this.response('UNAVAILABLE','',false,'ANALYSIS_COMPLEXITY_LIMIT',started);}const representations=Object.fromEntries(Object.entries(copies).map(([key,value])=>[key,inputHash(value)]));
  let cancelWarm:()=>void=()=>{};
  const ready=await(signal?Promise.race([this.warm(),new Promise<boolean>(resolveReady=>{cancelWarm=()=>resolveReady(false);signal.addEventListener('abort',cancelWarm,{once:true});})]):this.warm());signal?.removeEventListener('abort',cancelWarm);
  if(!ready)return this.response(signal?.aborted?'CANCELLED':'UNAVAILABLE','',contextComplete,signal?.aborted?'REQUEST_CANCELLED':'LOCAL_MODEL_UNAVAILABLE',started);
  if(signal?.aborted)return this.response('CANCELLED','',contextComplete,'REQUEST_CANCELLED',started);
  if(this.queue.length+this.active.size>=(this.options.maxQueue??8)+(this.options.maxConcurrency??2))return this.response('SATURATED','',contextComplete,'RUNTIME_QUEUE_LIMIT',started);
  const key=createHash('sha256').update(JSON.stringify([this.modelVersion,representations,contextComplete,'max384-v1'])).digest('hex'),cached=this.cache.get(key);
  if(cached){this.metrics.cacheHits++;this.cache.delete(key);this.cache.set(key,cached);return{...cached,cacheHit:true,latencyMs:performance.now()-started};}
  return new Promise(resolveResult=>{const id=randomUUID();const cancel=()=>{if(this.active.has(id))this.stop('CANCELLED','ACTIVE_BATCH_CANCELLED',id);else this.settle(job,this.response('CANCELLED',key,contextComplete,'REQUEST_CANCELLED',started));};const job:Job={id,input,copies,representations,contextComplete,key,started,resolve:resolveResult,timer:setTimeout(()=>{if(this.active.has(id))this.stop('TIMEOUT','INFERENCE_TIMEOUT',id);else this.settle(job,this.response('TIMEOUT',key,contextComplete,'QUEUE_TIMEOUT',started));},this.options.timeoutMs??12000),cleanup:()=>signal?.removeEventListener('abort',cancel)};signal?.addEventListener('abort',cancel,{once:true});this.queue.push(job);void this.drain();});
 }
 close(){this.closed=true;this.stop('DISABLED','SERVICE_CLOSED');this.cache.clear();}
}

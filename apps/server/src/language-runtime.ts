import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Database} from './database.js';
import {currentUser,documentRole,requireWrite,HttpError} from './security.js';
import {assertApprovalUnlocked} from './approval.js';
const resultSchema=z.object({text:z.string().max(16000),model:z.string().optional(),seconds:z.number().optional(),language:z.string().optional(),inferenceMs:z.number().nonnegative()});
export type LanguageRuntime=ReturnType<typeof loadLanguageRuntime>;
export function loadLanguageRuntime(env:NodeJS.ProcessEnv=process.env){
 const root=env.CONVERGE_LANGUAGE_RUNTIME_DIR?.trim();if(!root)return undefined;
 const dir=resolve(root),models=join(dir,'models'),python=env.CONVERGE_LANGUAGE_RUNTIME_PYTHON?.trim()||join(dir,'venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
 const script=resolve(env.CONVERGE_LANGUAGE_RUNTIME_SCRIPT?.trim()||join(dir,'../../infra/scripts/language-runtime.py'));
 if(!existsSync(python)||!existsSync(script))return undefined;
 const speech=existsSync(join(models,'whisper-base/model.bin')),translation=['en_vi','vi_en'].every(pair=>existsSync(join(models,pair,'model/model.bin'))&&existsSync(join(models,pair,'sentencepiece.model')));
 let count=0;
 const run=async(body:Record<string,unknown>,signal:AbortSignal)=>{
  if(count>=2)throw new HttpError(429,'Máy chủ đang xử lý công cụ ngôn ngữ khác.');
  if(signal.aborted)throw new HttpError(499,'Đã hủy yêu cầu.');
  count++;
  try{return await new Promise<z.infer<typeof resultSchema>>((ok,fail)=>{
   const child=spawn(python,[script,models],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',OMP_NUM_THREADS:'4',PYTHONIOENCODING:'utf-8'}});
   let done=false,bytes=0;const chunks:Buffer[]=[];
   const finish=(error?:Error,result?:z.infer<typeof resultSchema>)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(error){child.kill();fail(error);}else ok(result!);};
   const abort=()=>finish(new HttpError(499,'Đã hủy yêu cầu.'));
   const timer=setTimeout(()=>finish(new HttpError(504,'Mô hình ngôn ngữ quá thời gian xử lý.')),90000);
   signal.addEventListener('abort',abort,{once:true});
   child.stdout.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>100000)finish(new HttpError(502,'Kết quả mô hình quá lớn.'));else chunks.push(chunk);});
   child.stderr.on('data',()=>{}); // Never log audio or translated source.
   child.on('error',()=>finish(new HttpError(503,'Không khởi động được mô hình ngôn ngữ.')));
   child.on('close',code=>{if(done)return;if(code!==0){finish(new HttpError(502,'Mô hình ngôn ngữ không xử lý được đầu vào.'));return;}try{finish(undefined,resultSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))));}catch{finish(new HttpError(502,'Kết quả mô hình không hợp lệ.'));}});
   child.stdin.on('error',()=>finish(new HttpError(502,'Không gửi được đầu vào mô hình.')));
   child.stdin.end(JSON.stringify(body));
  });}finally{count--;}
 };
 return {speech,translation,run};
}
export function registerSpeechRoutes(app:FastifyInstance,db:Database,runtime:LanguageRuntime){
 const route='/api/documents/:id/branches/:branchId/speech';
 const ids=z.object({id:z.uuid(),branchId:z.uuid()});
 async function guard(id:string,branchId:string,userId:string){
  requireWrite(await documentRole(db,id,userId));
  if(!(await db.query('SELECT id FROM branches WHERE id=$1 AND document_id=$2',[branchId,id])).rows.length)throw new HttpError(404,'Không tìm thấy nhánh.');
  await assertApprovalUnlocked(db,branchId);
 }
 app.get(route,async request=>{const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);await guard(id,branchId,user.id);return {available:runtime?.speech===true,maxSeconds:25};});
 app.post(route,{bodyLimit:1250000,config:{rateLimit:{max:12,timeWindow:'1 minute'}}},async(request,reply)=>{
  const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);
  const body=z.object({language:z.enum(['vi','en']),consent:z.literal(true),audio:z.string().min(100).max(1200000).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict().parse(request.body);
  await guard(id,branchId,user.id);if(!runtime?.speech)throw new HttpError(503,'Chưa cấu hình Whisper cục bộ.');
  const controller=new AbortController(),abort=()=>controller.abort();request.raw.once('aborted',abort);reply.raw.once('close',()=>{if(!reply.raw.writableEnded)abort();});
  try{const result=await runtime.run({task:'speech',language:body.language,audio:body.audio},controller.signal);
   await currentUser(db,request);await guard(id,branchId,user.id);return result;
  }finally{request.raw.removeListener('aborted',abort);}
 });
}

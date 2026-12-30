import {NextResponse} from 'next/server';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {defaultExpressionTiming,retrieveEmpirical,type EmpiricalRecord} from '../../../../../server/src/assistant/knowledge-temporal-evidence-research';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const enabled=()=>process.env.NODE_ENV==='development'&&process.env.CONVERGE_KNOWLEDGE_RESEARCH==='1';
const result=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request){
 if(!enabled())return result({error:'NOT_FOUND'},404);
 try{
  const text=await req.text();if(text.length>4000)return result({error:'REQUEST_TOO_LARGE'},413);
  const input=JSON.parse(text);
  if(!input||typeof input!=='object')return result({error:'INVALID_REQUEST'},400);
  if(input.kind==='documentation'){
   if(typeof input.claim!=='string'||input.claim.length>500||!input.claim.trim())return result({error:'INVALID_CLAIM'},400);
   const r=defaultExpressionTiming(input.claim);
   return result(r??{label:'INSUFFICIENT',reason:'OUTSIDE_BOUNDED_RULE',autoApply:false});
  }
  if(input.kind!=='measurement'||!['Python 3.13.14','Python 3.12'].includes(input.runtime)||!Number.isSafeInteger(input.value)||input.value<0||input.value>1000000)return result({error:'INVALID_QUERY'},400);
  // Only a fixed, non-private research artifact. Never accept a filesystem path,
  // code, document ID, or URL from the caller.
  const dir=resolve(process.cwd(),'../../experiments/assistant-learning/.runtime/phase1-empirical-probe-v1');
  const raw=await readFile(resolve(dir,'raw.json'),'utf8'),records=JSON.parse(await readFile(resolve(dir,'catalog.json'),'utf8')) as EmpiricalRecord[];
  const hash=createHash('sha256').update(raw).digest('hex'),actual=JSON.parse(raw);
  if(!Array.isArray(records)||records.length!==1||records.some(r=>r.artifactHash!==hash||r.runtime!==actual.runtime||r.value!==actual.afterCalls||r.experiment!=='defaults-01'||r.scope!=='single-definition-three-calls'||r.metric!=='evaluations'||r.unit!=='count'))return result({label:'INSUFFICIENT',reason:'INVALID_ARTIFACT',autoApply:false});
  return result(retrieveEmpirical({experiment:'defaults-01',runtime:input.runtime,scope:'single-definition-three-calls',metric:'evaluations',unit:'count',value:input.value},records));
 }catch{return result({label:'INSUFFICIENT',reason:'EVIDENCE_UNAVAILABLE_OR_INVALID_REQUEST',autoApply:false},400);}
}

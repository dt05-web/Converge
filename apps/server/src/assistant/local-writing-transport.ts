import type {AssistantProviderConfig} from './provider.js';
import type {WritingTransport} from './neural-writing.js';

/** Ollama emits one JSON object per line. Only the terminal object carries
 * the finish reason and usage. Never turn an interrupted stream into success. */
export async function readProseStream(reader:ReadableStreamDefaultReader<Uint8Array>,qwen:boolean,onText:(text:string)=>void){
 const decoder=new TextDecoder();
 let buffer='',size=0,content='',terminal:Record<string,unknown>|undefined;
 const consume=(line:string)=>{
  if(!line.trim())return;
  const item=JSON.parse(line);
  if(terminal||item.error)throw Error('PROVIDER_STREAM_ERROR');
  const delta=qwen?item.response:item.message?.content;
  if(typeof delta==='string'&&delta){
   content+=delta;
   onText(content);
  }
  if(item.done===true)terminal=item;
 };
 while(true){
  const {value,done}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>100000)throw Error('PROVIDER_OUTPUT_LIMIT');
  buffer+=decoder.decode(value,{stream:true});
  let end:number;
  while((end=buffer.indexOf('\n'))!==-1){consume(buffer.slice(0,end));buffer=buffer.slice(end+1);}
 }
 consume(buffer+decoder.decode());
 if(!terminal)throw Error('PROVIDER_INCOMPLETE');
 return {...terminal,...qwen?{response:content}:{message:{content}}};
}
/** Native JSON calls share the caller's inference slot and abort deadline. */
export function localWritingTransport(config:AssistantProviderConfig,transport:typeof fetch=fetch):WritingTransport{
 const url=new URL(config.endpoint);if(config.name!=='local'||config.runtime!=='ollama'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||!['http:','https:'].includes(url.protocol)||/:cloud(?:$|-)/iu.test(config.model))throw Error('LOCAL_MODEL_REQUIRED');
 let checked=false,qwen=false;
 return async(stage,signal)=>{
  if(!checked){const check=await transport(new URL('/api/show',url),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:config.model}),signal,redirect:'error'});if(!check.ok)throw Error('LOCAL_MODEL_UNAVAILABLE');const info=await check.json() as Record<string,unknown>;if(info.remote_model||info.remote_host||!info.model_info||!info.details)throw Error('LOCAL_MODEL_REQUIRED');qwen=/^qwen3(?::|-)/iu.test(config.model)&&(info.details as any).family==='qwen3';checked=true;}
  // Imported Qwen templates can ignore think:false. Render the official empty
  // thinking prefix per request, without changing the frozen model template.
  // Escape ChatML delimiters inside JSON data, preserving their decoded value.
  const userText=typeof stage.payload==='string'?stage.payload:JSON.stringify(stage.payload),data=userText.replaceAll('<','\\u003c').replaceAll('>','\\u003e');
  const prompt='<|im_start|>system\n'+stage.system+'<|im_end|>\n<|im_start|>user\n'+data+'<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n';
  const body={model:config.model,stream:Boolean(stage.onText),think:false,keep_alive:'10m',options:{temperature:stage.temperature??(qwen?0.7:0.2),...stage.repeatPenalty?{repeat_penalty:stage.repeatPenalty,repeat_last_n:192}:{},top_p:.8,top_k:20,min_p:0,seed:stage.seed??42,num_ctx:4096,num_predict:stage.maxTokens},...qwen?{raw:true,prompt}:{messages:[{role:'system',content:stage.system},{role:'user',content:userText}]},...stage.schema?{format:stage.schema}:{}};
  const response=await transport(new URL(qwen?'/api/generate':'/api/chat',url),{method:'POST',headers:{'Content-Type':'application/json',...config.apiKey?{Authorization:'Bearer '+config.apiKey}:{}},body:JSON.stringify(body),signal,redirect:'error'});if(!response.ok)throw Error(response.status===429?'PROVIDER_RATE_LIMIT':'PROVIDER_UNAVAILABLE');
  if(Number(response.headers.get('content-length')??0)>100000)throw Error('PROVIDER_OUTPUT_LIMIT');
  const reader=response.body?.getReader();if(!reader)throw Error('PROVIDER_EMPTY_OUTPUT');let raw='',size=0;const decoder=new TextDecoder();try{if(stage.onText)raw=JSON.stringify(await readProseStream(reader,qwen,stage.onText));else while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>100000){await reader.cancel();throw Error('PROVIDER_OUTPUT_LIMIT');}raw+=decoder.decode(chunk.value,{stream:true});}raw+=decoder.decode();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const json=JSON.parse(raw),content=qwen?json.response:json.message?.content;if(typeof content!=='string'||json.done!==true||json.done_reason!=='stop'&&!(stage.allowPartialProse&&!stage.schema&&json.done_reason==='length'))throw Object.assign(Error('PROVIDER_INCOMPLETE'),{failureEvidence:{finishReason:json.done_reason,content,promptTokens:json.prompt_eval_count,outputTokens:json.eval_count,thinkingCharacters:(json.thinking??json.message?.thinking)?.length??0}});
  return{value:stage.schema?JSON.parse(content):content,inputTokens:Number.isSafeInteger(json.prompt_eval_count)?json.prompt_eval_count:null,outputTokens:Number.isSafeInteger(json.eval_count)?json.eval_count:null};
 };
}

/** Decode only a top-level answer string from incomplete structured JSON.
 * The draft is display-only; the full JSON is validated separately at EOF. */
function stringEnd(raw:string,start:number):number{
 for(let i=start+1;i<raw.length;i++){if(raw[i]==='\\'){i++;continue;}if(raw[i]==='"')return i;}
 return -1;
}
function fieldStart(raw:string,field:string):number{
 let i=0;const whitespace=()=>{while(i<raw.length&&/\s/u.test(raw[i]!))i++;};
 whitespace();if(raw[i++]!=='{')return -1;
 while(i<raw.length){
  whitespace();if(raw[i]!=='"')return -1;const end=stringEnd(raw,i);if(end<0)return -1;
  let key:string;try{key=JSON.parse(raw.slice(i,end+1));}catch{return -1;}
  i=end+1;whitespace();if(raw[i++]!==':')return -1;whitespace();
  if(key===field)return raw[i]==='"'?i+1:-1;
  // Skip other values, including nested objects, without treating their keys as fields.
  let depth=0;
  for(;i<raw.length;i++){
   const c=raw[i];if(c==='"'){const end=stringEnd(raw,i);if(end<0)return -1;i=end;}
   else if(c==='{'||c==='[')depth++;
   else if(c==='}'||c===']'){if(depth===0)return -1;depth--;}
   else if(c===','&&depth===0){i++;break;}
  }
 }
 return -1;
}
export function partialAnswer(raw:string,field:'answer'|'proposedText'='answer'):string{
 const start=fieldStart(raw,field);if(start<0)return '';
 let result='';for(let i=start;i<raw.length;i++){
  const c=raw[i]!;if(c==='"')break;if(c!=='\\'){result+=c;continue;}
  const escaped=raw[++i];if(escaped===undefined)break;
  if(escaped==='u'){const code=raw.slice(i+1,i+5);if(!/^[\da-f]{4}$/iu.test(code))break;result+=String.fromCharCode(parseInt(code,16));i+=4;}
  else{const value:Record<string,string>={'"':'"','\\':'\\','/':'/','n':'\n','r':'\r','t':'\t','b':'\b','f':'\f'};if(!(escaped in value))throw Error('PROVIDER_INVALID_ESCAPE');result+=value[escaped];}
 }return result;
}
export function partialParagraphs(raw:string):string{
 // The planned-writing wire schema has only this one top-level property.
 const wrapped=raw,prefix=/^\s*\{\s*"paragraphs"\s*:\s*\[/u.exec(wrapped);if(!prefix)return '';
 const paragraphs:string[]=[];let i=prefix[0].length;
 while(i<wrapped.length){while(/\s/u.test(wrapped[i]??'')&&i<wrapped.length)i++;if(wrapped[i]!=='"')break;
  const end=stringEnd(wrapped,i);
  if(end<0){paragraphs.push(partialAnswer('{"answer":'+wrapped.slice(i)));break;}
  try{paragraphs.push(JSON.parse(wrapped.slice(i,end+1)));}catch{break;}
  i=end+1;while(/\s/u.test(wrapped[i]??'')&&i<wrapped.length)i++;if(wrapped[i]!==',')break;i++;
 }
 return paragraphs.join('\n\n');
}
export function partialWordParagraphs(raw:string):string{
 const prefix=/^\s*\{\s*"paragraphWords"\s*:\s*\[/u.exec(raw);if(!prefix)return '';
 const paragraphs:string[]=[];let i=prefix[0].length;
 while(i<raw.length){while(i<raw.length&&/\s/u.test(raw[i]!))i++;if(raw[i]!=='[')break;
  const start=i++;let end=-1;
  for(;i<raw.length;i++){if(raw[i]==='"'){const at=stringEnd(raw,i);if(at<0){i=raw.length;break;}i=at;}else if(raw[i]===']'){end=i+1;break;}}
  const values=partialParagraphs('{"paragraphs":'+raw.slice(start,end<0?raw.length:end));
  paragraphs.push(values.replaceAll('\n\n',' '));if(end<0)break;i=end;
  while(i<raw.length&&/\s/u.test(raw[i]!))i++;if(raw[i]!==',')break;i++;
 }
 return paragraphs.join('\n\n');
}
export async function readProviderStream(response:Response,kind:'openai'|'compatible'|'local',signal:AbortSignal,onDelta?:(text:string)=>void,field:'answer'|'proposedText'|'paragraphs'='answer'){
 const reader=response.body?.getReader();if(!reader)throw Error('PROVIDER_EMPTY_OUTPUT');
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 const started=performance.now(),decoder=new TextDecoder();let buffer='',text='',received=0,first:number|null=null,emitted='',finished=false,inputTokens:number|null=null,outputTokens:number|null=null;
 const token=(value:unknown)=>Number.isSafeInteger(value)?value as number:null;
 function frame(raw:string){
  const data=raw.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!data||data==='[DONE]')return;
  const item=JSON.parse(data);if(item.error||item.type==='error'||item.type==='response.failed')throw Error('PROVIDER_STREAM_ERROR');
  let delta:string|undefined;
  if(kind==='openai'){if(item.type==='response.output_text.delta')delta=item.delta;if(item.type==='response.completed'){finished=true;inputTokens=token(item.response?.usage?.input_tokens);outputTokens=token(item.response?.usage?.output_tokens);}if(item.type==='response.incomplete')throw Error('PROVIDER_INCOMPLETE');}
  else{const choice=item.choices?.[0];delta=choice?.delta?.content;if(choice?.finish_reason){if(choice.finish_reason!=='stop')throw Error('PROVIDER_INCOMPLETE');finished=true;}if(item.usage){inputTokens=token(item.usage.prompt_tokens);outputTokens=token(item.usage.completion_tokens);}}
  if(typeof delta==='string'&&delta){if(first===null)first=performance.now()-started;text+=delta;if(text.length>20000)throw Error('PROVIDER_OUTPUT_LIMIT');const answer=field==='paragraphs'?partialParagraphs(text):partialAnswer(text,field);if(answer.startsWith(emitted)&&answer.length>emitted.length){onDelta?.(answer.slice(emitted.length));emitted=answer;}}
 }
 try{while(true){if(signal.aborted)throw Error('ABORTED');const part=await reader.read();if(signal.aborted)throw Error('ABORTED');if(part.done)break;received+=part.value.byteLength;if(received>1_000_000)throw Error('PROVIDER_OUTPUT_LIMIT');buffer=(buffer+decoder.decode(part.value,{stream:true})).replaceAll('\r\n','\n');let end;while((end=buffer.indexOf('\n\n'))>=0){frame(buffer.slice(0,end));buffer=buffer.slice(end+2);}}buffer+=decoder.decode();if(buffer.trim())frame(buffer);if(signal.aborted)throw Error('ABORTED');if(!finished)throw Error('PROVIDER_INCOMPLETE');return{text,inputTokens,outputTokens,timeToFirstTokenMs:first};}
 finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
}

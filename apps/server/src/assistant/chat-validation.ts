export const foldChat=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim().replace(/\s+/gu,' ');
export const wantsJson=(request:string)=>/\b(?:chi|only|strict|valid|dung|tra ve|return|output) (?:a |mot |valid )?json\b/u.test(foldChat(request));

export function validateChatAnswer(request:string,answer:string){
 const normalized=(text:string)=>foldChat(text).replace(/[?.!]+$/u,'');
 if(!answer.trim())throw Error('PROVIDER_EMPTY_OUTPUT');
 if(normalized(request)===normalized(answer))throw Error('PROVIDER_ECHO');
 const lines=answer.split(/\n+/u).map(line=>line.trim()).filter(line=>line.length>40);
 if(lines.length>=3&&new Set(lines).size*2<lines.length)throw Error('PROVIDER_REPETITION');
 const query=foldChat(request);
 if(wantsJson(request)){
  try{JSON.parse(answer);}catch{throw Error('PROVIDER_FORMAT');}
 }
 if(/\b(?:code block|khoi ma|khoi code)\b/u.test(query)&&!/^(```|~~~)[^\n]*\n[\s\S]*?\n\1\s*$/mu.test(answer))throw Error('PROVIDER_FORMAT');
}

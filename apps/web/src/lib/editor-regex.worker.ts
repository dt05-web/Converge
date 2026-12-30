// Isolated evaluation: callers terminate this worker on timeout or stale input.
type Block={start:number;text:string};
self.onmessage=(event:MessageEvent<{blocks:Block[];pattern:string;matchCase:boolean}>)=>{
 try{
  const {blocks,pattern,matchCase}=event.data;
  const regex=new RegExp(pattern,matchCase?'gu':'giu');
  const matches:{from:number;to:number}[]=[];
  for(const block of blocks){
   regex.lastIndex=0;
   for(let m=regex.exec(block.text);m;m=regex.exec(block.text)){
    if(!m[0].length){
     const cp=block.text.codePointAt(regex.lastIndex);regex.lastIndex+=cp!==undefined&&cp>0xffff?2:1;continue;
    }
    if(!m[0].includes('\ufffc'))matches.push({from:block.start+m.index,to:block.start+m.index+m[0].length});
    if(matches.length>=2001)break;
   }
   if(matches.length>=2001)break;
  }
  self.postMessage({matches});
 }catch{self.postMessage({error:'Biểu thức chính quy không hợp lệ.'});}
};
export {};

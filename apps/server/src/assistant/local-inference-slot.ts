/** One actual inference per endpoint. At most two callers wait, for 10 s.
 * Aborted/timed-out entries are removed; releasing never resurrects a request. */
const slots=new Map<string,{busy:boolean;waiting:{grant:()=>void;cancel:(reason:string)=>void}[]}>();
export async function acquireLocalInference(endpoint:string,signal:AbortSignal):Promise<()=>void>{
 if(signal.aborted)throw Error('ABORTED');let state=slots.get(endpoint);if(!state){state={busy:false,waiting:[]};slots.set(endpoint,state);}const slot=state;
 const release=()=>{const next=slot.waiting.shift();if(next)next.grant();else{slot.busy=false;slots.delete(endpoint);}};
 if(!slot.busy){slot.busy=true;return release;}if(slot.waiting.length>=2)throw Error('PROVIDER_BUSY');
 await new Promise<void>((resolve,reject)=>{let settled=false;const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);const index=slot.waiting.indexOf(entry);if(index>=0)slot.waiting.splice(index,1);},entry={grant:()=>{if(settled)return;settled=true;cleanup();resolve();},cancel:(reason:string)=>{if(settled)return;settled=true;cleanup();reject(Error(reason));}},abort=()=>entry.cancel('ABORTED'),timer=setTimeout(()=>entry.cancel('PROVIDER_QUEUE_TIMEOUT'),10000);signal.addEventListener('abort',abort,{once:true});slot.waiting.push(entry);if(signal.aborted)abort();});
 if(signal.aborted){release();throw Error('ABORTED');}return release;
}

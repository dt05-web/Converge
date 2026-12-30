'use client';
import {useEffect,useRef,useState} from 'react';
import type {Editor} from '@tiptap/react';
import {TextSelection} from '@tiptap/pm/state';
import {api,errorMessage} from '@/lib/api';
import {Modal} from './ui';
type SpeechResult={isFinal:boolean;0:{transcript:string}};
type Recognition={lang:string;continuous:boolean;interimResults:boolean;start():void;stop():void;abort():void;onstart:(()=>void)|null;onend:(()=>void)|null;onerror:((e:{error:string})=>void)|null;onresult:((e:{resultIndex:number;results:ArrayLike<SpeechResult>})=>void)|null};
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
type Mode='browser'|'local';
type State='idle'|'starting'|'listening'|'stopping'|'processing';
const messages:Record<string,string>={'not-allowed':'Quyền microphone bị từ chối. Kiểm tra cài đặt quyền của trình duyệt.','service-not-allowed':'Dịch vụ nhận dạng không được phép.','audio-capture':'Không tìm thấy microphone hoặc microphone đang bận.','network':'Không kết nối được dịch vụ nhận dạng.','no-speech':'Không nhận được giọng nói.','language-not-supported':'Ngôn ngữ này không được dịch vụ hỗ trợ.','aborted':'Đã hủy phiên nhận dạng.'};
function microphoneError(error:unknown){
 const name=error instanceof DOMException?error.name:'';
 return name==='NotAllowedError'||name==='SecurityError'?messages['not-allowed']:name==='NotFoundError'||name==='NotReadableError'?messages['audio-capture']:errorMessage(error);
}
export function VoiceTyping({editor,editable,documentId,branchId,onClose}:{editor:Editor|null;editable:boolean;documentId:string;branchId:string;onClose:()=>void}){
 const [language,setLanguage]=useState('vi-VN'),[consent,setConsent]=useState(false),[state,setState]=useState<State>('idle'),[error,setError]=useState(''),[interim,setInterim]=useState('');
 const [local,setLocal]=useState(false),[mode,setMode]=useState<Mode>('browser');
 const route='/documents/'+documentId+'/branches/'+branchId+'/speech';
 const current=useRef<Recognition|null>(null),allowed=useRef(editable);allowed.current=editable;
 const anchor=useRef<number|null>(null),generation=useRef(0);
 const recording=useRef<{stop:()=>void;cancel:()=>void}|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),request=useRef<AbortController|null>(null);
 const Constructor=typeof window!=='undefined'?((window as SpeechWindow).SpeechRecognition??(window as SpeechWindow).webkitSpeechRecognition):undefined;
 const availableLocal=local&&typeof AudioContext!=='undefined'&&typeof navigator!=='undefined'&&!!navigator.mediaDevices?.getUserMedia;
 useEffect(()=>{let alive=true;void api<{available:boolean}>(route).then(r=>{if(alive){setLocal(r.available);if(r.available&&!Constructor)setMode('local');}}).catch(()=>{});return()=>{alive=false;};},[route,Constructor]);
 function release(){
  if(timer.current){clearTimeout(timer.current);timer.current=null;}
  for(const track of stream.current?.getTracks()??[])track.stop();stream.current=null;
 }
 function abort(){
  generation.current++;const rec=current.current;current.current=null;anchor.current=null;
  if(rec){rec.onstart=rec.onend=rec.onerror=rec.onresult=null;try{rec.abort();}catch{}}
  const recorder=recording.current;recording.current=null;
  if(recorder)recorder.cancel();
  request.current?.abort();request.current=null;release();
 }
 useEffect(()=>()=>abort(),[editor,route]);
 useEffect(()=>{if(!editable){abort();setState('idle');setInterim('');}},[editable]);
 useEffect(()=>{
  if(!editor)return;
  const map=({transaction}:any)=>{if(anchor.current!==null&&transaction.docChanged){const result=transaction.mapping.mapResult(anchor.current,1);if(result.deleted){abort();setState('idle');setError('Vị trí nhập đã bị xóa; bắt đầu lại tại con trỏ mới.');}else anchor.current=result.pos;}};
  editor.on('transaction',map);return()=>{editor.off('transaction',map);};
 },[editor]);
 function insert(text:string){
  if(!allowed.current||!editor||editor.isDestroyed||!editor.isEditable||anchor.current===null)return;
  const pos=anchor.current,at=editor.state.doc.resolve(pos);
  if(!at.parent.isTextblock){abort();setState('idle');setError('Con trỏ không nằm trong đoạn văn.');return;}
  const previous=pos>at.start()?editor.state.doc.textBetween(pos-1,pos):'';
  const next=pos<at.end()?editor.state.doc.textBetween(pos,pos+1):'';
  const inserted=(previous&&!/\s/.test(previous)&&!/^\p{P}/u.test(text)?' ':'')+text+(next&&/[\p{L}\p{M}\p{N}]/u.test(next)?' ':'');
  const tr=editor.state.tr.insertText(inserted,pos,pos);tr.setSelection(TextSelection.create(tr.doc,pos+inserted.length));
  editor.view.dispatch(tr);
 }
 async function startLocal(ticket:number){
  let context:AudioContext|undefined;
  try{
   // Capture mono 16 kHz PCM directly rather than re-encoding speech with
   // a lossy codec. 25 seconds of PCM16 is 800,000 bytes plus WAV header.
   context=new AudioContext({sampleRate:16000});
   await context.resume();
   if(context.sampleRate!==16000)throw Error('Thiết bị không hỗ trợ thu âm PCM 16 kHz.');
   if(ticket!==generation.current||!allowed.current){void context.close();return;}
   const media=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
   if(ticket!==generation.current||!allowed.current){media.getTracks().forEach(t=>t.stop());void context.close();return;}
   stream.current=media;
   const source=context.createMediaStreamSource(media),processor=context.createScriptProcessor(2048,1,1),sink=context.createGain();
   sink.gain.value=0;source.connect(processor);processor.connect(sink);sink.connect(context.destination);
   const samples=new Int16Array(400000);let length=0,closed=false;
   const close=()=>{if(closed)return;closed=true;processor.onaudioprocess=null;source.disconnect();processor.disconnect();sink.disconnect();void context!.close().catch(()=>{});release();};
   const finish=async()=>{
    if(closed)return;close();recording.current=null;
    if(ticket!==generation.current)return;
    setState('processing');
    try{
     if(length<3200)throw Error('Đoạn ghi âm quá ngắn.');
     const bytes=new Uint8Array(44+length*2),v=new DataView(bytes.buffer);
     const put=(offset:number,text:string)=>{for(let i=0;i<text.length;i++)bytes[offset+i]=text.charCodeAt(i);};
     put(0,'RIFF');v.setUint32(4,bytes.length-8,true);put(8,'WAVE');put(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);put(36,'data');v.setUint32(40,length*2,true);
     for(let i=0;i<length;i++)v.setInt16(44+i*2,samples[i]!,true);
     let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
     if(ticket!==generation.current)return;
     const control=new AbortController();request.current=control;
     const result=await api<{text:string;model?:string}>(route,{method:'POST',signal:control.signal,body:JSON.stringify({language:language==='vi-VN'?'vi':'en',consent:true,audio:btoa(binary)})});
     if(ticket!==generation.current||!allowed.current)return;
     if(result.text.trim())insert(result.text.trim().slice(0,10000));else setError('Không nhận được giọng nói.');
    }catch(e){if(ticket===generation.current)setError(errorMessage(e));}
    finally{if(ticket===generation.current){request.current=null;anchor.current=null;setState('idle');}}
   };
   recording.current={stop:()=>void finish(),cancel:close};
   processor.onaudioprocess=e=>{if(closed||ticket!==generation.current)return;const input=e.inputBuffer.getChannelData(0);for(let i=0;i<input.length&&length<samples.length;i++){const value=Math.max(-1,Math.min(1,input[i]!));samples[length++]=Math.round(value*(value<0?32768:32767));}if(length===samples.length){setState('stopping');void finish();}};
   setState('listening');timer.current=setTimeout(()=>{setState('stopping');void finish();},25000);
  }catch(e){if(context&&context.state!=='closed')void context.close().catch(()=>{});if(ticket===generation.current){abort();setError(microphoneError(e));setState('idle');}}
 }
 function start(){
  if(!consent||!allowed.current||!editor?.isEditable||state!=='idle'||current.current||recording.current)return;
  if(mode==='local'?!availableLocal:!Constructor)return;
  setError('');setInterim('');setState('starting');const ticket=++generation.current;
  anchor.current=editor.state.selection.to;
  if(mode==='local'){void startLocal(ticket);return;}
  const rec=new Constructor!();current.current=rec;
  rec.lang=language;rec.continuous=true;rec.interimResults=true;
  const valid=()=>current.current===rec&&generation.current===ticket;
  const seen=new Set<number>();
  rec.onstart=()=>{if(valid())setState('listening');};
  rec.onend=()=>{if(valid()){current.current=null;anchor.current=null;setState('idle');setInterim('');}};
  rec.onerror=e=>{if(valid()){abort();setError(messages[e.error]??'Nhận dạng giọng nói gặp lỗi.');setState('idle');setInterim('');}};
  rec.onresult=e=>{
   if(!valid()||!allowed.current||editor.isDestroyed||!editor.isEditable)return;
   const pending:string[]=[];
   for(let i=e.resultIndex;i<e.results.length;i++){const r=e.results[i];if(!r)continue;const text=r[0].transcript.trim().slice(0,10000);if(!text)continue;if(!r.isFinal){pending.push(text);continue;}if(seen.has(i))continue;seen.add(i);insert(text);}
   setInterim(pending.join(' '));
  };
  try{rec.start();}catch{abort();setError('Không thể bắt đầu nhận dạng giọng nói.');setState('idle');}
 }
 function stop(){
  if(state==='starting'||state==='processing'){abort();setState('idle');return;}
  if(mode==='local'){const rec=recording.current;if(rec){setState('stopping');try{rec.stop();}catch{abort();setState('idle');}}return;}
  if(!current.current)return;setState('stopping');try{current.current.stop();}catch{abort();setState('idle');}
 }
 return <Modal title="Nhập bằng giọng nói" subtitle="Chọn dịch vụ nhận dạng" onClose={()=>{abort();onClose();}}>
  <label className="language-controls">Phương thức nhận dạng <select aria-label="Phương thức nhận dạng" value={mode} disabled={state!=='idle'} onChange={e=>{setMode(e.target.value as Mode);setConsent(false);setError('');}}><option value="browser" disabled={!Constructor}>Dịch vụ trình duyệt</option><option value="local" disabled={!availableLocal}>Whisper trên máy chủ Converge</option></select></label>
  <p>{mode==='local'?'Chỉ thu âm sau khi đồng ý và nhấn Bắt đầu. Âm thanh tối đa 25 giây được gửi tới máy chủ Converge để nhận dạng Whisper, xử lý trong bộ nhớ, không lưu tệp âm thanh hoặc gửi tới nhà cung cấp ngoài. Dừng để nhận văn bản.':'Chỉ bắt đầu sau khi bạn đồng ý và nhấn Bắt đầu. Trình duyệt có thể gửi âm thanh tới dịch vụ nhận dạng của hãng. Converge không tự ghi âm hay lưu tệp âm thanh.'}</p>
  {!Constructor&&!availableLocal&&<p role="alert">Chưa có dịch vụ nhận dạng khả dụng. Hãy dùng trình duyệt hỗ trợ hoặc cấu hình Whisper trên máy chủ.</p>}
  <div className="language-controls"><label>Ngôn ngữ giọng nói <select aria-label="Ngôn ngữ giọng nói" value={language} disabled={state!=='idle'} onChange={e=>setLanguage(e.target.value)}><option value="vi-VN">Tiếng Việt</option><option value="en-US">Tiếng Anh (Mỹ)</option></select></label></div>
  <label className="language-controls"><input type="checkbox" disabled={state!=='idle'} checked={consent} onChange={e=>setConsent(e.target.checked)}/> {mode==='local'?'Tôi đồng ý thu âm và gửi âm thanh tới máy chủ Converge để nhận dạng':'Tôi đồng ý sử dụng microphone và dịch vụ nhận dạng của trình duyệt'}</label>
  <p role="status">{state==='idle'?'Chưa nghe':state==='starting'?'Đang xin quyền microphone…':state==='listening'?'Đang nghe…':state==='processing'?'Đang nhận dạng…':'Đang dừng…'}</p>
  {interim&&<p aria-label="Kết quả tạm thời">{interim}</p>}{error&&<p role="alert">{error}</p>}
  <div className="language-controls"><button className="button primary small" disabled={(mode==='local'?!availableLocal:!Constructor)||!editable||!consent||state!=='idle'} onClick={start}>Bắt đầu</button><button className="button secondary small" disabled={state==='idle'||state==='stopping'} onClick={stop}>{state==='processing'||state==='starting'?'Hủy':'Dừng'}</button></div>
 </Modal>;
}
